package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"strings"
	"time"
	"unicode/utf8"

	heronv1 "github.com/xjetry/heron/gen/heron/v1"
	"github.com/xjetry/heron/internal/hub/calendar"
	"github.com/xjetry/heron/internal/hub/sanitize"
	"github.com/xjetry/heron/internal/netaddr"
	"github.com/xjetry/heron/internal/probelimit"
)

var ErrBadOrder = errors.New("ids must list every item exactly once")

// ErrEmptyMove 是 MoveNodes 收到空 id 列表：至少要移动一个节点。
var ErrEmptyMove = errors.New("ids must list at least one node")

// BillingCycle 按 TEXT 落库，空串表示没有周期。与协议枚举的对应在 api 的 billingCycles 表，周期的月数在
// alert 的 cycleMonths；两处的测试都按 BillingCycles 核对一一对应。
type BillingCycle string

const (
	CycleNone         BillingCycle = ""
	CycleMonthly      BillingCycle = "monthly"
	CycleQuarterly    BillingCycle = "quarterly"
	CycleSemiannual   BillingCycle = "semiannual"
	CycleYearly       BillingCycle = "yearly"
	CycleBiennial     BillingCycle = "biennial"
	CycleTriennial    BillingCycle = "triennial"
	CycleQuinquennial BillingCycle = "quinquennial"
)

// BillingCycles 列出全部非空周期。
func BillingCycles() []BillingCycle {
	return []BillingCycle{CycleMonthly, CycleQuarterly, CycleSemiannual, CycleYearly, CycleBiennial, CycleTriennial, CycleQuinquennial}
}

// Billing 是节点的计费与到期，随 UpdateNode 整体替换，零值即"都没填"。写入口有四个：api 的 CreateNode 与 UpdateNode
// 校验整组取值（共用 billingOf），其中价格、币种与到期日/锚定日号的格式由 store 在 insertNode 与 UpdateNodeTasks 里
// 再按 CheckPriceCurrency 与 resolveAnchorDay 复查（规则与保证方见 billing.go）；RenewExpiry 与 RenewNodeBilling 只写
// alert 推后得到的到期日，不改锚定日号。
type Billing struct {
	Price     string
	Currency  string
	Cycle     BillingCycle
	ExpiresOn string // YYYY-MM-DD；空表示没有到期日
	// AnchorDay 是计费锚定日号（1–31）；0 对应库里的 NULL，只在 ExpiresOn 为空时合法。
	// 续期按它对齐目标月日号，短月钳到月末、后续月份回到原日号。写入口在写入新到期日时设为该日期的日号，
	// 到期日未变时保留原值，清空到期日时写 NULL；续期只推进 ExpiresOn，不改它。
	AnchorDay int
	AutoRenew bool
}

// NewNode 是建节点的完整输入：名字、计费与计费时区，以及已出租开关（规则见 Node 类型注释），在建的时候就能定，不再走
// "先建再改"两步。Billing 的合法组合由 api 的 billingOf 校验过；价格与币种的格式 insertNode 仍按 CheckPriceCurrency
// 复查，计费时区按 checkBillingTimezone 裁决，其余原样落库。
type NewNode struct {
	Name    string
	Billing Billing
	// BillingTimezone 是计费时区（见 Node.BillingTimezone），空串即沿用 hub 的 --timezone。
	BillingTimezone string
	Rented          bool
}

// NodeEdit 是 UpdateNode 整体替换的可编辑字段；调用方已做校验与清洗。
type NodeEdit struct {
	Name   string
	Public bool
	Note   string
	// PublicRemark 是站长写给访客的一行说明，与 Note 同随 UpdateNode 整体替换；空串即没有。
	PublicRemark    string
	TrafficResetDay int
	// TrafficResetMinute 与 BillingTimezone 的含义见 Node 的同名字段；取值由 UpdateNodeTasks 裁决。
	TrafficResetMinute int
	BillingTimezone    string
	TrafficQuotaBytes  uint64
	TrafficQuotaMode   string
	OfflineGraceS      int // 0 写 NULL，读侧取 TTL
	Billing            Billing
	CountryPin         string // 手动指定的国家，空串表示不指定（回落到查得值）
	Maintenance        bool   // 维护状态
	// Rented 是已出租开关（规则见 Node 类型注释），与 Maintenance 互斥；冲突在 UpdateNodeTasks 裁决。
	Rented bool
	// IPv4Pin 与 IPv6Pin 是手填的出口地址，空串即未填。存储层自己裁决取值（UpdateNodeTasks），调用方不必先校验。
	IPv4Pin, IPv6Pin string
	// ExtraAddresses 整体替换节点的附加地址，空即清空。取值由 UpdateNodeTasks 裁决（canonicalExtraAddresses）。
	ExtraAddresses []ExtraAddress
	// Tags 整体替换节点的标签集合，空即清空。调用方已校验每个名字、按 TagFold 去重并限定个数；
	// 重复的名字会撞 node_tag 的主键而让整次更新失败。
	Tags []string
}

// Node 保留站长的维护和出租声明；UpdateNodeTasks 的写事务与配置快照恢复都用 checkNodeFlags 拒绝两者同真，
// 因为维护表示机器仍运行但通知被抑制，出租表示机器不再上报，离线不该作为故障。
// 这两个开关不改变 live 的在线事实：告警候选集、更新准入和 web 的 nodeStatus
// 分别消费同一组字段，出租节点不进离线/到期告警与 agent 更新目标，界面仍可展示已有读数。
// 出租开关只更改状态和候选集消费：StartNodeUpdate 在写事务里拒绝出租节点，告警引擎在离线与到期
// 候选集中排除它，web 的 nodeStatus 将它排在维护、未上报和 live 在线状态之前。ingest 仍接受残留 agent
// 的上报，live 的在线事实不因出租声明改写；心跳的 rented 与 offline 分开计数。配置快照恢复按
// checkNodeFlags 拒绝出租与维护同真；新节点可以直接登记为出租，旧库迁移后的节点默认为未出租。
// UpdateNodeTasks 返回 RentedChanged，nodeops 以它触发到期重评估；告警引擎在下一次巡检撤销或恢复离线候选。
type Node struct {
	ID     int64
	Name   string
	Public bool
	Note   string
	// PublicRemark 是公开备注：站长写给访客的一行说明，公开节点随 PublicNode.public_remark 下发。
	PublicRemark string
	SortOrder    int32
	// Position 是节点在全部节点里按 (sort_order, id) 升序的名次，从 1 起，在 queryNodes 里随读算出：
	// where 条件（标签交集、无标签、公开、监控范围）只筛行，不改名次。
	Position        uint32
	CreatedAt       time.Time
	LastSeenAt      time.Time // 零值表示从未上报
	LastSource      string    // 最近一次上报的来源地址；空串表示 hub 没有记录到来源，含义见 node.last_source
	TrafficResetDay int       // 周期重置日 1–31，存配置的原值（短月的钳位只在 traffic 算边界时发生），列默认 1
	// TrafficResetMinute 是重置时刻：计费时区里当地零点起的分钟数 [0, 1439]，列默认 0（00:00）。
	TrafficResetMinute int
	// BillingTimezone 是计费时区（IANA 名）：流量周期边界与到期日的日界都按它算。空串是缺省——沿用 hub 的
	// --timezone，不是放宽；解析在 traffic.BillingZone。
	BillingTimezone   string
	TrafficQuotaBytes uint64
	TrafficQuotaMode  string
	OfflineGraceS     int // 0 表示列为 NULL，读侧取 TTL。
	// Facts 为 nil 表示该节点尚未上报过静态信息。
	Facts          *heronv1.Facts
	FactsUpdatedAt time.Time
	Billing        Billing
	// Country 是对 CountryIP 这个地址的查询答案，两者同空同非空；CountryPin 是手动指定的国家。见 node 表的列注释。
	Country    string
	CountryIP  string
	CountryPin string
	// Maintenance 为真时该节点按维护静默语义暂停告警投递；在线判定不变。
	Maintenance bool
	// Rented 为真时该节点已出租（规则见 Node 类型注释）：机器租出去了、不装 agent，离线是预期状态；与 Maintenance 互斥。
	Rented bool
	// IPv4Pin 与 IPv6Pin 是管理员手填的出口地址（规范形），空串即未填；显示值见 DisplayNetwork。
	IPv4Pin, IPv6Pin string
	// ExtraAddresses 是管理员录入的附加地址（规范形），按录入顺序；没有时为 nil。只是登记，不进 DisplayNetwork。
	ExtraAddresses []ExtraAddress
	// Tags 是节点的标签名（先建的写法），按 TagFold 排序；没有标签时为 nil。
	Tags []string
}

// CountrySource 是显示值的来源。
type CountrySource int

const (
	CountryNone CountrySource = iota
	CountryManual
	CountryLookup
)

// IsCountryCode 报告 s 是否恰为两个 ASCII 大写字母：node 表两处国家（查得的 country 与手动的 country_pin）的取值域，
// 查询应答（geo）、手动指定（api 的 UpdateNode）与 SetLookupCountry 共用这一个判定。只接受这一种形状：应答来自
// 第三方，收窄到 [A-Z]{2} 之后它不可能携带标记、文字或别的国家写法（小写、三字母、名称），应答体也就不进入任何
// 解释路径；页面按这两个字母算区域指示符旗帜，计算只对 A–Z 有定义。不核对是否是已分配的 ISO 3166-1 代码。
func IsCountryCode(s string) bool {
	return len(s) == 2 && isUpper(s[0]) && isUpper(s[1])
}

func isUpper(c byte) bool { return c >= 'A' && c <= 'Z' }

// DisplayCountry 是面板与公开页显示的国家：手动值非空取手动值，否则取查得值。这是显示值唯一的判定，管理端与公开端
// 都经它取值。
func (n Node) DisplayCountry() (string, CountrySource) {
	switch {
	case n.CountryPin != "":
		return n.CountryPin, CountryManual
	case n.Country != "":
		return n.Country, CountryLookup
	}
	return "", CountryNone
}

// AddressSource 是出口地址显示值的来源。
type AddressSource int

const (
	AddressNone AddressSource = iota
	AddressDetected
	AddressManual
	AddressHubSeen
)

// DisplayAddress 是一个地址族的出口地址显示值。Address 只在 State 为 AVAILABLE 时非空。
type DisplayAddress struct {
	Address string
	Source  AddressSource
	State   heronv1.AddressDetectionState
}

// DisplayNetwork 是面板与公开页显示的逐族出口地址，下标 0 为 IPv4、1 为 IPv6，每族按序取第一条成立的规则：
//  1. 手填非空 → AddressManual / AVAILABLE，地址 = 手填。
//  2. agent 原报该族状态为 AVAILABLE、UNSUPPORTED 或 DISABLED → AddressDetected / 原状态。
//  3. 原报缺该族 / UNSPECIFIED，或 FAILED，且 LastSource 经 netaddr.ParsePublicFamily 判定为该族公网单播地址 →
//     AddressHubSeen / AVAILABLE，地址 = LastSource。
//  4. 否则沿用原报：FAILED → AddressDetected / FAILED；缺失 → 零值。
//
// 这是显示值唯一的判定，管理端（Node.network）与公开端（PublicNetworkInfo 的投影输入）都经它取值，Facts.Network
// 本身不被改写。FAILED 回退到规则 3：失败的典型原因是出站 443 被封，而这样的节点仍连得上 hub，hub
// 看到的来源是面板缺的那个事实。
//
// 规则 2 不回退的两个状态：UNSUPPORTED 保留 agent 明确给出的不可用状态——agent 的 UNSUPPORTED 既包括本机没有
// 该族地址，也包括连接探测服务时系统报网络不可达（internal/agent/netinfo/detector.go 的 ENETUNREACH /
// EAFNOSUPPORT 分支），两种情形下 hub 在该族看到的来源都可能来自 NAT64 / WARP 一类转换器或代理，不足以推翻
// agent 的判断，这是保守的优先级选择，不宣称唯一原因。DISABLED 表示 agent 已按手填停用、正等待收到恢复探测的
// 应答并重新上报，时长没有保证（节点离线时可长期停留），显示"等待探测"保留这个等待语义，它不是该族无出口的证据。
//
// 不变式"AVAILABLE 的地址是该族公网单播地址"在三个来源各由一处显式检查承载，用的是同一个谓词
// netaddr.ParsePublicFamily：手填由写入口 UpdateNodeTasks 与快照恢复（validateSnapshotAddressPins）裁决，原报由
// agentwire.ValidateNetwork 在上报准入、落库与读库时裁决，第三来源由规则 3 对 LastSource 的调用裁决——
// last_source 可以是私网地址（hub 与节点同内网；反代未列进 --trusted-proxies 时是反代的内网地址），这些不回退。
//
// LastSource 只有一个族：另一族没有 hub 观测，不回退。取已落盘的 LastSource，与该列同一刷新路径（随分钟行刷出），
// 不是本次请求的实时观测，没有自己的 checked_at。
//
// 观测局限：HUB_SEEN 依赖 hub 的来源解析正确。hub 前有未列进 --trusted-proxies 的公网反代时，所有节点的来源都是
// 反代地址，出口格与公开页族标记会随之显示它（节点列表现有来源列本就显示这个值）；修正手段是把反代列进可信代理，
// 不按"多数节点同源"之类的启发式停用回退（合法的共享出口本就同源，节点增删会让别的节点的标记跳变）。
func (n Node) DisplayNetwork() [2]DisplayAddress {
	pins := [2]string{n.IPv4Pin, n.IPv6Pin}
	network := n.Facts.GetNetwork()
	detected := [2]*heronv1.AddressDetection{network.GetIpv4(), network.GetIpv6()}
	available := heronv1.AddressDetectionState_ADDRESS_DETECTION_STATE_AVAILABLE
	failed := heronv1.AddressDetectionState_ADDRESS_DETECTION_STATE_FAILED
	var out [2]DisplayAddress
	for i := range out {
		state := detected[i].GetState()
		switch {
		case pins[i] != "":
			out[i] = DisplayAddress{Address: pins[i], Source: AddressManual, State: available}
		case state == available || state == heronv1.AddressDetectionState_ADDRESS_DETECTION_STATE_UNSUPPORTED || state == heronv1.AddressDetectionState_ADDRESS_DETECTION_STATE_DISABLED:
			out[i] = DisplayAddress{Address: detected[i].GetAddress(), Source: AddressDetected, State: state}
		default:
			// 原报缺该族 / UNSPECIFIED，或 FAILED：来源是该族公网单播地址时取规则 3，否则 FAILED 沿用原报、缺失即零值。
			if source, ok := netaddr.ParsePublicFamily(n.LastSource, i == 0); ok {
				out[i] = DisplayAddress{Address: source.String(), Source: AddressHubSeen, State: available}
			} else if state == failed {
				out[i] = DisplayAddress{Source: AddressDetected, State: failed}
			}
		}
	}
	return out
}

// NetworkDetection 是 hub 让节点的 agent 采用的逐族探测开关：手填非空的族停用探测，空串的族照常探测（出口
// 地址手填）。手填到开关只有这一个推导，ingest 的启动加载（NetworkDetections）与 UpdateNode 提交后的发布都经它。
func NetworkDetection(ipv4Pin, ipv6Pin string) *heronv1.NetworkDetection {
	return &heronv1.NetworkDetection{SkipIpv4: ipv4Pin != "", SkipIpv6: ipv6Pin != ""}
}

// node.traffic_reset_day 的取值范围与默认值，是这一列唯一的定义（traffic 的周期计算引用它们）。上界取 31：traffic 的
// boundary 把超出当月天数的日号钳到月末，任何日号每月都恰好有一个边界；钳位只在算边界时发生，库里存原值。
// 范围由 checkTrafficResetDay 在写入口（UpdateNodeTasks，UpdateNode 与 ExecuteChange 都经它）与快照恢复预检
// （validateSnapshotNodes）裁决，库里不设 CHECK；建节点不写这一列，取 DDL 的列默认值，它必须等于 DefaultTrafficResetDay
// （TestTrafficResetDayAdmission 从新建的节点读回核对）。0 没有"未设置"的含义：协议层的 UpdateNodeRequest 把缺省的 0
// 当作越界拒绝，而不是沿用旧值。
const (
	MinTrafficResetDay     = 1
	MaxTrafficResetDay     = 31
	DefaultTrafficResetDay = 1
)

// TrafficResetDayError 是重置日越界，Got 是原值；文案点名协议字段，协议层原样作为 InvalidArgument 返回。
type TrafficResetDayError struct{ Got int }

func (e TrafficResetDayError) Error() string {
	return fmt.Sprintf("traffic_reset_day must be between %d and %d; got %d", MinTrafficResetDay, MaxTrafficResetDay, e.Got)
}

func checkTrafficResetDay(day int) error {
	if day < MinTrafficResetDay || day > MaxTrafficResetDay {
		return TrafficResetDayError{Got: day}
	}
	return nil
}

// node.traffic_reset_minute 的取值范围：计费时区里当地零点起的分钟数，00:00–23:59。列默认 0（00:00），建节点不写这一列。
// 范围由 checkTrafficResetMinute 在写入口（UpdateNodeTasks）与快照恢复预检（validateSnapshotNodes）裁决，库里不设
// CHECK。0 是合法的 00:00，所以协议层缺省的 0 就是缺省的重置时刻，不像重置日那样被拒绝。
const MaxTrafficResetMinute = calendar.MinutesPerDay - 1

// TrafficResetMinuteError 是重置时刻越界，Got 是原值；文案点名协议字段与期望取值，协议层原样作为 InvalidArgument 返回。
type TrafficResetMinuteError struct{ Got int }

func (e TrafficResetMinuteError) Error() string {
	return fmt.Sprintf("traffic_reset_minute must be between 0 and %d (minutes after local midnight in billing_timezone, 00:00–23:59, e.g. 510 for 08:30); got %d", MaxTrafficResetMinute, e.Got)
}

func checkTrafficResetMinute(minute int) error {
	if minute < 0 || minute > MaxTrafficResetMinute {
		return TrafficResetMinuteError{Got: minute}
	}
	return nil
}

// LoadBillingZone 加载一个非空的计费时区名，是"合法的计费时区"唯一的判定：写入口（insertNode、UpdateNodeTasks）、快照
// 恢复预检与读侧的解析（traffic.BillingZone）都经它，库里存下的名字读侧一定加载得出同一个时区。
//
// 接受 time.LoadLocation 能加载、且有区域含义能交给浏览器 Intl 的 IANA 名。time.LoadLocation 另外接受的三类拒绝：
// 空串（它当作 UTC；对计费时区而言空串是"沿用 hub 时区"，由调用方先行处理）、Local（宿主机的时区，换一台机器含义就
// 变）、tzdata 的编码目录前缀 posix/ 与 right/（Linux 的系统 tzdata 里能加载，Intl 不认）。
//
// 名字按 hub 运行平台的 tzdata 加载（系统 tzdata，缺席时用嵌入的 time/tzdata）。macOS 的文件系统不区分大小写，
// asia/shanghai 这样的写法在那里也能加载、在 Linux 上不能；面板只提供浏览器给出的规范名，这一差异只影响手写的 API 调用。
func LoadBillingZone(name string) (*time.Location, error) {
	if name == "" || name == "Local" || strings.HasPrefix(name, "posix/") || strings.HasPrefix(name, "right/") {
		return nil, BillingTimezoneError{Got: name}
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, BillingTimezoneError{Got: name}
	}
	return loc, nil
}

// BillingTimezoneError 是计费时区不是可加载的 IANA 名，Got 是原值；文案点名协议字段与期望取值，协议层原样作为
// InvalidArgument 返回。
type BillingTimezoneError struct{ Got string }

func (e BillingTimezoneError) Error() string {
	return fmt.Sprintf("billing_timezone must be empty (use the hub's --timezone) or an IANA time zone name such as Asia/Shanghai or UTC; got %q", e.Got)
}

// checkBillingTimezone 是写入口与快照恢复预检对 node.billing_timezone 的裁决。空串放行，但它是缺省（沿用 hub 的
// --timezone）而不是放宽：读侧 traffic.BillingZone 把空串解析成 hub 时区，不会把它当成"不限时区"或 UTC。
func checkBillingTimezone(name string) error {
	if name == "" {
		return nil
	}
	_, err := LoadBillingZone(name)
	return err
}

// TrafficSchedule 是节点的周期配置原值：重置日、重置时刻与计费时区名（空串即 hub 时区）。账本按它算边界
// （traffic.ScheduleOf），告警引擎与流量报告从 Node.TrafficSchedule 取同一组值。
type TrafficSchedule struct {
	Day      int
	Minute   int
	Timezone string
}

// DefaultTrafficSchedule 是三列的列默认值：建节点不写重置日与重置时刻，计费时区默认空串。账本对尚未登记周期规则的
// 节点取它，与直接读库得到的相同。
var DefaultTrafficSchedule = TrafficSchedule{Day: DefaultTrafficResetDay, Minute: 0, Timezone: ""}

// TrafficSchedule 是节点的周期配置原值。
func (n Node) TrafficSchedule() TrafficSchedule {
	return TrafficSchedule{Day: n.TrafficResetDay, Minute: n.TrafficResetMinute, Timezone: n.BillingTimezone}
}

// AddressPinError 是手填的出口地址不是该族的公网单播地址。IPv4 指出是哪一族，Got 是原文；字段路径与文案由协议层给出。
type AddressPinError struct {
	IPv4 bool
	Got  string
}

func (e AddressPinError) Error() string {
	family := "IPv6"
	if e.IPv4 {
		family = "IPv4"
	}
	return fmt.Sprintf("address pin %q is not a public %s address", e.Got, family)
}

// RentedConflictError 是 rented 与 maintenance 同时为真的互斥冲突（规则见 Node 类型注释）。Maintenance 指出是哪一面已在开；
// 字段路径与文案由协议层给出。
type RentedConflictError struct {
	Maintenance bool
}

func (e RentedConflictError) Error() string {
	if e.Maintenance {
		return "rented and maintenance cannot both be set"
	}
	return "maintenance and rented cannot both be set"
}

// checkNodeFlags 裁决 rented 与 maintenance 的互斥：节点两个布尔列没有 CHECK 约束，写入口（UpdateNodeTasks）
// 与快照恢复预检（validateSnapshotNodes）共用这一判定，绕开 API 的写入也撞同一拒绝。
func checkNodeFlags(maintenance, rented bool) error {
	if maintenance && rented {
		return RentedConflictError{Maintenance: true}
	}
	return nil
}

// canonicalAddressPin 裁决一个手填出口地址：空串是未填，原样返回；否则必须是该族的公网单播地址（不带 zone、不是 IPv4
// 映射写法），与 agent 自报出口同一个谓词 netaddr.ParsePublicFamily，返回规范形。写入口与快照恢复共用它。
func canonicalAddressPin(text string, ipv4 bool) (string, error) {
	if text == "" {
		return "", nil
	}
	address, ok := netaddr.ParsePublicFamily(text, ipv4)
	if !ok {
		return "", AddressPinError{IPv4: ipv4, Got: text}
	}
	return address.String(), nil
}

// ExtraAddress 是一条附加地址：管理员手动录入的、这台机器的其它地址（如各线路的入口），带一行备注。它只是登记：
// 不参与出口探测与出口地址的显示值（DisplayNetwork）、不参与国家查询，也不出现在公开页。
type ExtraAddress struct {
	Address string `json:"address"`
	Note    string `json:"note"`
}

// 每个节点的附加地址条数与备注长度（Unicode 码点）的上限。
const (
	MaxExtraAddresses        = 16
	MaxExtraAddressNoteRunes = 64
)

// ExtraAddressError 是附加地址不合法。文案点名协议字段（含下标）与期望取值，协议层原样作为 InvalidArgument 返回。
type ExtraAddressError struct{ Detail string }

func (e ExtraAddressError) Error() string { return e.Detail }

func extraAddressError(format string, args ...any) error {
	return ExtraAddressError{Detail: fmt.Sprintf(format, args...)}
}

// canonicalExtraAddresses 裁决一组附加地址并返回规范形，是 node.extra_addresses 取值唯一的判定，写入口
// （UpdateNodeTasks）与快照恢复预检（validateSnapshotExtraAddresses）共用：
//   - 至多 MaxExtraAddresses 条；
//   - 地址是 IP 字面量，不带 zone、不是 IPv4 映射写法、不是未指定地址，取 String() 的规范形；规范形相同即重复。
//     不要求公网：它不是出口地址的显示值，内网与回环地址同样是值得登记的事实；
//   - 备注单行、不含控制字符、首尾没有空白、至多 MaxExtraAddressNoteRunes 个码点，可以为空。
func canonicalExtraAddresses(list []ExtraAddress) ([]ExtraAddress, error) {
	if len(list) > MaxExtraAddresses {
		return nil, extraAddressError("extra_addresses: at most %d entries; got %d", MaxExtraAddresses, len(list))
	}
	if len(list) == 0 {
		return nil, nil
	}
	out := make([]ExtraAddress, len(list))
	seen := make(map[netip.Addr]int, len(list))
	for i, e := range list {
		address, err := netip.ParseAddr(e.Address)
		if err != nil || address.Zone() != "" || address.Is4In6() || address.IsUnspecified() {
			return nil, extraAddressError("extra_addresses[%d].address: must be an IPv4 or IPv6 address without a zone, e.g. 203.0.113.7 or 2001:db8::7; got %q", i, e.Address)
		}
		if first, dup := seen[address]; dup {
			return nil, extraAddressError("extra_addresses[%d].address: duplicates extra_addresses[%d] (%s)", i, first, address)
		}
		seen[address] = i
		if !utf8.ValidString(e.Note) || strings.ContainsFunc(e.Note, sanitize.IsControl) || strings.TrimSpace(e.Note) != e.Note {
			return nil, extraAddressError("extra_addresses[%d].note: must be a single line without control characters or surrounding whitespace; got %q", i, e.Note)
		}
		if n := utf8.RuneCountInString(e.Note); n > MaxExtraAddressNoteRunes {
			return nil, extraAddressError("extra_addresses[%d].note: must be at most %d characters; got %d", i, MaxExtraAddressNoteRunes, n)
		}
		out[i] = ExtraAddress{Address: address.String(), Note: e.Note}
	}
	return out, nil
}

// encodeExtraAddresses 是 node.extra_addresses 的落库形式：没有条目是空串，否则是 [{"address":…,"note":…}] 的 JSON。
// 入参须是 canonicalExtraAddresses 的结果。
func encodeExtraAddresses(list []ExtraAddress) (string, error) {
	if len(list) == 0 {
		return "", nil
	}
	text, err := json.Marshal(list)
	return string(text), err
}

// decodeExtraAddresses 读回 node.extra_addresses。库里的值都由 encodeExtraAddresses 写出或经快照恢复预检放行，
// 读不出来只可能是手工改库，按错误上报而不是当作没有。
func decodeExtraAddresses(text string) ([]ExtraAddress, error) {
	if text == "" {
		return nil, nil
	}
	var list []ExtraAddress
	dec := json.NewDecoder(strings.NewReader(text))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&list); err != nil {
		return nil, err
	}
	if dec.More() {
		return nil, errors.New("trailing data after the address list")
	}
	return list, nil
}

// NetworkDetections 读出每个节点的逐族探测开关（见 NetworkDetection），供 ingest 启动时建立内存态；之后的变化由
// UpdateNode 提交后发布。没有手填的节点不在结果里：缺失与两族都探测相同。
func (s *Store) NetworkDetections(ctx context.Context) (map[int64]*heronv1.NetworkDetection, error) {
	rows, err := s.r.QueryContext(ctx, "SELECT id, ipv4_pin, ipv6_pin FROM node WHERE ipv4_pin <> '' OR ipv6_pin <> ''")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]*heronv1.NetworkDetection{}
	for rows.Next() {
		var id int64
		var v4, v6 string
		if err := rows.Scan(&id, &v4, &v6); err != nil {
			return nil, err
		}
		out[id] = NetworkDetection(v4, v6)
	}
	return out, rows.Err()
}

// selectNodes 是节点行唯一的读取语句：node 先在内层 SELECT 上按 (sort_order, id) 算全序名次，再 LEFT JOIN
// node_facts。窗口函数在内层计算，先于外层 where 过滤——名次属于全部节点，where（标签交集、无标签、公开、
// 监控范围）只筛行，不重排名次。
const selectNodes = `SELECT n.id, n.name, n.public, n.note, n.sort_order, n.position, n.created_at, n.last_seen_at, n.traffic_reset_day, n.traffic_reset_minute, n.billing_timezone, n.offline_grace_s,
	n.price, n.currency, n.billing_cycle, n.expires_on, n.billing_anchor_day, n.auto_renew, n.last_source, n.country, n.country_ip, n.country_pin, n.maintenance, n.public_remark, n.traffic_quota_bytes, n.traffic_quota_mode, n.ipv4_pin, n.ipv6_pin, n.rented, n.extra_addresses,
	f.hostname, f.os, f.kernel, f.arch, f.virtualization, f.cpu_model, f.cpu_cores, f.agent_version, f.icmp_available, f.updated_at, f.network, f.diagnostics, f.execution
	FROM (SELECT id, name, public, note, sort_order, created_at, last_seen_at, traffic_reset_day, traffic_reset_minute, billing_timezone, offline_grace_s,
		price, currency, billing_cycle, expires_on, billing_anchor_day, auto_renew, last_source, country, country_ip, country_pin, maintenance, public_remark, traffic_quota_bytes, traffic_quota_mode, ipv4_pin, ipv6_pin, rented, extra_addresses,
		ROW_NUMBER() OVER (ORDER BY sort_order, id) AS position FROM node) n
	LEFT JOIN node_facts f ON f.node_id = n.id`

// nodeOrder 是节点列表唯一的排序：面板与公开页看到同一个顺序。
const nodeOrder = " ORDER BY n.sort_order, n.id"

func scanNodes(rows *sql.Rows) ([]Node, error) {
	var out []Node
	for rows.Next() {
		var n Node
		var created int64
		var seen, grace, anchorDay sql.NullInt64
		var hostname, os, kernel, arch, virt, cpuModel, agentVersion sql.NullString
		var network, diagnostics, execution sql.NullString
		var extra string
		var cores, icmp, factsUpdated sql.NullInt64
		b := &n.Billing
		if err := rows.Scan(&n.ID, &n.Name, &n.Public, &n.Note, &n.SortOrder, &n.Position, &created, &seen, &n.TrafficResetDay, &n.TrafficResetMinute, &n.BillingTimezone, &grace,
			&b.Price, &b.Currency, &b.Cycle, &b.ExpiresOn, &anchorDay, &b.AutoRenew, &n.LastSource, &n.Country, &n.CountryIP, &n.CountryPin, &n.Maintenance, &n.PublicRemark, &n.TrafficQuotaBytes, &n.TrafficQuotaMode, &n.IPv4Pin, &n.IPv6Pin, &n.Rented, &extra,
			&hostname, &os, &kernel, &arch, &virt, &cpuModel, &cores, &agentVersion, &icmp, &factsUpdated, &network, &diagnostics, &execution); err != nil {
			return nil, err
		}
		var err error
		if n.ExtraAddresses, err = decodeExtraAddresses(extra); err != nil {
			return nil, fmt.Errorf("node %d extra_addresses: %w", n.ID, err)
		}
		n.CreatedAt = time.Unix(created, 0).UTC()
		n.OfflineGraceS = int(grace.Int64)
		b.AnchorDay = int(anchorDay.Int64)
		if seen.Valid {
			n.LastSeenAt = time.Unix(seen.Int64, 0).UTC()
		}
		if factsUpdated.Valid {
			n.Facts = &heronv1.Facts{
				Hostname: hostname.String, Os: os.String, Kernel: kernel.String, Arch: arch.String,
				Virtualization: virt.String, CpuModel: cpuModel.String, CpuCores: uint32(cores.Int64),
				AgentVersion: agentVersion.String, IcmpAvailable: icmp.Int64 != 0,
			}
			n.FactsUpdatedAt = time.Unix(factsUpdated.Int64, 0).UTC()
			info, err := decodeNetwork(network.String)
			if err != nil {
				return nil, fmt.Errorf("node %d network: %w", n.ID, err)
			}
			n.Facts.Network = info
			n.Facts.Diagnostics, err = decodeDiagnostics(diagnostics.String)
			if err != nil {
				return nil, fmt.Errorf("node %d diagnostics: %w", n.ID, err)
			}
			n.Facts.Execution, err = decodeExecution(execution.String)
			if err != nil {
				return nil, fmt.Errorf("node %d execution: %w", n.ID, err)
			}
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// visibleWhere 给作用于 node n 的条件追加调用方的节点可见范围（nodeScopeSQL）；没有主体（浏览器会话、hub 内部调用）
// 时原样返回。
func visibleWhere(ctx context.Context, where string) string {
	if _, ok := Principal(ctx); !ok {
		return where
	}
	if where == "" {
		return " WHERE " + nodeScopeSQL(ctx, "n.id")
	}
	return where + " AND " + nodeScopeSQL(ctx, "n.id")
}

func (s *Store) queryVisibleNodes(ctx context.Context, where string, args ...any) ([]Node, error) {
	return s.queryNodes(ctx, visibleWhere(ctx, where), args...)
}

// queryNodes 在自己的只读事务里读节点（见 queryNodesTx）。
func (s *Store) queryNodes(ctx context.Context, where string, args ...any) ([]Node, error) {
	tx, err := s.r.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	return queryNodesTx(ctx, tx, where, args...)
}

// queryNodesTx 是 store.Node 值的唯一来源（selectNodes 与 scanNodes 只在这里用）：where 是作用于 node n 的条件（空串即
// 全部）。节点行与它们的标签在调用方的同一个只读事务里读出，两者与事务里先前读到的任何东西同属一个快照：两次独立查询
// 之间插进一次 UpdateNode，节点行与标签就会是不同时刻的样子（TestNodeRowAndTagsComeFromOneSnapshot）。
func queryNodesTx(ctx context.Context, tx *sql.Tx, where string, args ...any) ([]Node, error) {
	rows, err := tx.QueryContext(ctx, selectNodes+where+nodeOrder, args...)
	if err != nil {
		return nil, err
	}
	nodes, err := scanNodes(rows)
	rows.Close()
	if err != nil {
		return nil, err
	}
	if len(nodes) == 0 {
		return nil, nil
	}
	tags, err := nodeTags(ctx, tx, where, args)
	if err != nil {
		return nil, err
	}
	for i := range nodes {
		nodes[i].Tags = tags[nodes[i].ID]
	}
	return nodes, nil
}

func (s *Store) ListNodes(ctx context.Context) ([]Node, error) {
	return s.queryVisibleNodes(ctx, "")
}

// ListMonitoringNodes 供全局监控评估使用，不按触发请求的凭据裁剪节点；告警规则与状态
// 属于整个引擎，若仅枚举调用者可见的节点，状态裁剪会把范围外节点误当成已删除。
func (s *Store) ListMonitoringNodes(ctx context.Context) ([]Node, error) {
	return s.queryNodes(ctx, "")
}

// ListPublicNodes 只返回 public = 1 的节点。公开服务的节点可见范围由三个承载点维持，全部
// 基于同一谓词或同一列：这里的 PublicNodeWhere（ListPublicNodes 与对比候选 ListComparisonNodes
// 共用）、NodeIsPublic 读出的 public 列（不存在的 id 同样得到 false）。返回的 Node 带着标签：
// 公开快照据此公开公开节点的标签，私有节点不在结果里，它的标签无从带出。
func (s *Store) ListPublicNodes(ctx context.Context) ([]Node, error) {
	return s.queryNodes(ctx, " WHERE "+PublicNodeWhere)
}

// NodeIsPublic 对未公开的节点与不存在的节点同样返回 false：调用方无从、也不需要区分二者。
func (s *Store) NodeIsPublic(ctx context.Context, id int64) (bool, error) {
	var public bool
	err := s.r.QueryRowContext(ctx, "SELECT public FROM node WHERE id = ?", id).Scan(&public)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return public, err
}

func (s *Store) GetNode(ctx context.Context, id int64) (Node, error) {
	nodes, err := s.queryVisibleNodes(ctx, " WHERE n.id = ?", id)
	if err != nil {
		return Node{}, err
	}
	if len(nodes) == 0 {
		return Node{}, ErrNotFound
	}
	return nodes[0], nil
}

func (s *Store) NodeExists(ctx context.Context, id int64) (bool, error) {
	var one int
	err := s.r.QueryRowContext(ctx, "SELECT 1 FROM node WHERE id = ? AND "+nodeScopeSQL(ctx, "node.id"), id).Scan(&one)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

// UpdateNode 整体替换可编辑字段（含标签集合），不存在"不改"的取值。billingChanged 报告计费五项或计费时区与写入前的库内值是否不同，
// 调用方据它决定是否立即做一次到期扫描。库内值在同一个写事务里读出，RenewExpiry 也经单写协程，读与写之间插不进
// 一次推后，所以它就是这次写入实际覆盖掉的值。表单若带着推后之前的到期日提交，库内值已是推后的日期，两者不同，
// 调用方随即重新扫描、再推后一次。
func (s *Store) UpdateNode(ctx context.Context, id int64, e NodeEdit) (billingChanged bool, err error) {
	result, err := s.UpdateNodeTasks(ctx, id, e)
	return result.BillingChanged, err
}

type NodeUpdateResult struct {
	// BillingChanged 表示计费五项或计费时区变了：两者都改变到期日的评估（日期本身或"今天"）。
	BillingChanged bool
	// TrafficChanged 表示配额、配额口径或周期规则（重置日、重置时刻、计费时区）变了。
	TrafficChanged bool
	// RentedChanged 表示这次更新翻转了已出租开关（规则见 Node 类型注释）；nodeops 据它立刻重跑到期扫描，告警侧据它撤回或恢复离线告警。
	RentedChanged bool
	Tasks         map[int64][]uint64
	Version       uint64
	Rules         []AlertRule
	// Silences 是同一事务里重算后的全部静默（selector_tags 覆盖随标签变化展开），调用方据它发布内存快照。
	Silences []Silence
}

// UpdateNodeTasks 在标签替换的同一事务内裁决任务上限、推进版本并读取新覆盖；注册表只发布这份已提交结果。
// 手填出口地址在这里裁决（canonicalAddressPin）并以规范形写入，取值不合法返回 AddressPinError、什么都不写；附加地址同理
// （canonicalExtraAddresses，不合法返回 ExtraAddressError）：节点的写入口
// 只有这一个（UpdateNode 与 ExecuteChange 都经它），检查放在这里，任何调用方都绕不开。节点名同一处准入（checkShortName）：
// 不是自身 CleanName 结果的名字（超长、全空白、未清洗）返回 NameError 或 UncleanNameError、一行都不改。rented 与
// maintenance 的互斥同理（规则见 Node 类型注释，checkNodeFlags）：冲突返回 RentedConflictError，一行都不改。
func (s *Store) UpdateNodeTasks(ctx context.Context, id int64, e NodeEdit) (result NodeUpdateResult, err error) {
	if e.TrafficQuotaBytes == 0 {
		e.TrafficQuotaMode = "sum"
	}
	err = s.writeChange(ctx, ChangeTarget{Action: ActionUpdateNode, ResourceID: id}, func(tx *sql.Tx) error {
		// 节点名、周期规则（重置日、重置时刻、计费时区）与手填出口地址同一个准入口径：写入口只有这一个（UpdateNode 与
		// ExecuteChange 都经它），检查放在这里，任何调用方都绕不开。
		if err := checkShortName(e.Name); err != nil {
			return err
		}
		if err := checkTrafficResetDay(e.TrafficResetDay); err != nil {
			return err
		}
		if err := checkTrafficResetMinute(e.TrafficResetMinute); err != nil {
			return err
		}
		if err := checkBillingTimezone(e.BillingTimezone); err != nil {
			return err
		}
		if err := CheckPriceCurrency(e.Billing.Price, e.Billing.Currency); err != nil {
			return err
		}
		v4, err := canonicalAddressPin(e.IPv4Pin, true)
		if err != nil {
			return err
		}
		v6, err := canonicalAddressPin(e.IPv6Pin, false)
		if err != nil {
			return err
		}
		extraList, err := canonicalExtraAddresses(e.ExtraAddresses)
		if err != nil {
			return err
		}
		extra, err := encodeExtraAddresses(extraList)
		if err != nil {
			return err
		}
		var old Billing
		var oldAnchor sql.NullInt64
		var oldQuota uint64
		var oldMode string
		var oldSchedule TrafficSchedule
		var oldRented bool
		err = tx.QueryRow("SELECT price, currency, billing_cycle, expires_on, billing_anchor_day, auto_renew, traffic_quota_bytes, traffic_quota_mode, traffic_reset_day, traffic_reset_minute, billing_timezone, rented FROM node WHERE id = ?", id).
			Scan(&old.Price, &old.Currency, &old.Cycle, &old.ExpiresOn, &oldAnchor, &old.AutoRenew, &oldQuota, &oldMode, &oldSchedule.Day, &oldSchedule.Minute, &oldSchedule.Timezone, &oldRented)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		old.AnchorDay = int(oldAnchor.Int64)
		// 互斥裁决比的是本次写入后的结果对：NodeEdit 是整体替换（与 maintenance 同一语义），
		// maintenance 与 rented 都随 e 写，所以「关掉维护的同一次更新里标出租」合法；ExecuteChange
		// 的字段掩码合并在上游合并出同一形状后经同一处裁决。
		if err := checkNodeFlags(e.Maintenance, e.Rented); err != nil {
			return err
		}
		anchorDay, err := resolveAnchorDay(e.Billing.ExpiresOn, e.Billing.AnchorDay, old.ExpiresOn, old.AnchorDay)
		if err != nil {
			return err
		}
		b := e.Billing
		b.AnchorDay = anchorDay
		if _, err := tx.Exec(`UPDATE node SET name = ?, public = ?, note = ?, traffic_reset_day = ?, traffic_reset_minute = ?, billing_timezone = ?, offline_grace_s = NULLIF(?, 0),
			price = ?, currency = ?, billing_cycle = ?, expires_on = ?, billing_anchor_day = ?, auto_renew = ?, country_pin = ?, maintenance = ?, public_remark = ?, traffic_quota_bytes = ?, traffic_quota_mode = ?, ipv4_pin = ?, ipv6_pin = ?, rented = ?, extra_addresses = ? WHERE id = ?`,
			e.Name, e.Public, e.Note, e.TrafficResetDay, e.TrafficResetMinute, e.BillingTimezone, e.OfflineGraceS, b.Price, b.Currency, b.Cycle, b.ExpiresOn, nullAnchorDay(b.AnchorDay), b.AutoRenew, e.CountryPin, e.Maintenance, e.PublicRemark, e.TrafficQuotaBytes, e.TrafficQuotaMode, v4, v6, e.Rented, extra, id); err != nil {
			return err
		}
		if err := setNodeTags(tx, id, e.Tags); err != nil {
			return err
		}
		result, err = s.nodeScopesAfterUpdate(ctx, tx, []int64{id})
		schedule := TrafficSchedule{Day: e.TrafficResetDay, Minute: e.TrafficResetMinute, Timezone: e.BillingTimezone}
		// 计费时区同时决定到期日的日界：换了它，days_left 与到期告警的"今天"随之变，与计费五项变化同样要立刻重扫。
		result.BillingChanged = old != b || oldSchedule.Timezone != e.BillingTimezone
		result.TrafficChanged = oldQuota != e.TrafficQuotaBytes || oldMode != e.TrafficQuotaMode || oldSchedule != schedule
		result.RentedChanged = oldRented != e.Rented
		return err
	})
	if err != nil {
		return NodeUpdateResult{}, err
	}
	return result, nil
}

// 单节点编辑与批量标签修改都从提交事务取得完整覆盖；空任务集合也保留节点键，注册表据此撤回旧分配。
func (s *Store) nodeScopesAfterUpdate(ctx context.Context, tx *sql.Tx, ids []int64) (result NodeUpdateResult, err error) {
	if err = checkProbeCoverageLimit(tx); err != nil {
		return result, err
	}
	if err = pruneAlertScopes(tx); err != nil {
		return result, err
	}
	result.Tasks = make(map[int64][]uint64, len(ids))
	for _, id := range ids {
		tasks, err := scanIDs(tx.Query("SELECT task_id FROM ("+probeCoverage+") WHERE node_id = ? ORDER BY task_id", id))
		if err != nil {
			return result, err
		}
		result.Tasks[id] = make([]uint64, len(tasks))
		for i, task := range tasks {
			result.Tasks[id][i] = uint64(task)
		}
	}
	version, err := bumpProbeVersion(tx, s.clk.Now().Unix())
	if err != nil {
		return result, err
	}
	result.Version = uint64(version)
	result.Rules, err = listAlertRulesTx(ctx, tx)
	if err != nil {
		return result, err
	}
	// 静默的 selector_tags 覆盖与探测、告警作用域在同一事务里重算：标签变化对三种作用域同时生效。
	result.Silences, err = listSilencesTx(ctx, tx)
	return result, err
}

// renewExpiryTx 是推后到期日的条件写，自动续期（RenewExpiry）与手动续期（RenewNodeBilling）共用这一个谓词：推后的
// 日期由调用方从它读到的快照算出（alert.renewedExpiry / alert.RenewedExpiry），只有该行此刻仍是那组周期、旧到期日与
// 锚定日号时写回才对——快照之后 UpdateNode 若改了计费字段，按旧快照写回就会盖掉管理员刚保存的值。只写 expires_on 一列，
// 不改 billing_anchor_day，保证短月钳位后后续续期仍对齐原锚定日号。autoRenewOnly 另要求开着自动续期：那是到期扫描专用
// 的守卫（扫描只该推后开着它的节点，快照之后被关掉就不再推后）；手动续期的主要对象正是没开它的节点，不带这一项。
// 返回是否写入了一行；未写入时该行不存在或计费已变，由调用方区分。
func renewExpiryTx(tx *sql.Tx, id int64, cycle BillingCycle, from string, anchorDay int, to string, autoRenewOnly bool) (bool, error) {
	query := "UPDATE node SET expires_on = ? WHERE id = ? AND billing_cycle = ? AND expires_on = ? AND billing_anchor_day IS ?"
	if autoRenewOnly {
		query += " AND auto_renew = 1"
	}
	res, err := tx.Exec(query, to, id, cycle, from, nullAnchorDay(anchorDay))
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// RenewExpiry 把自动续期推后的到期日写回，前提见 renewExpiryTx（开着自动续期、周期、旧到期日与锚定日号都没变）。
// 条件不成立时不写、返回 false：计费被 UpdateNode 改过时，由那次 UpdateNode 触发的扫描按新值重算；节点已被删除时，
// 没有要重算的对象。
//
// 推后由 hub 自身发起，记一条系统主体的 auto_renew_node 记录（systemContext）：触发这次扫描的请求（改计费的
// UpdateNode）不是推后的主体，扫描也可能在维护循环里跑。条件不成立时连同记录一起回滚，不留"推后了"的假记录。
func (s *Store) RenewExpiry(ctx context.Context, id int64, cycle BillingCycle, from string, anchorDay int, to string) (bool, error) {
	err := s.writeChange(systemContext(ctx), ChangeTarget{Action: ActionAutoRenewNode, ResourceID: id}, func(tx *sql.Tx) error {
		renewed, err := renewExpiryTx(tx, id, cycle, from, anchorDay, to, true)
		if err == nil && !renewed {
			err = errNotRenewed
		}
		return err
	})
	if errors.Is(err, errNotRenewed) {
		return false, nil
	}
	return err == nil, err
}

// errNotRenewed 让条件不成立的自动续期整个事务回滚，只在 RenewExpiry 里出现，不出包。
var errNotRenewed = errors.New("auto-renewal condition no longer holds")

// RenewNodeBilling 把手动续期推后的到期日 to 写回，是"已续费"的类型化变更目标。cycle、from 与 anchorDay 是调用方算出
// to 所依据的周期、到期日与锚定日号，条件写见 renewExpiryTx（不要求开着自动续期）。节点不存在是 ErrNotFound，存在但
// 周期、到期日或锚定日号已变（读到之后、写入之前有别的写改了它们）是 ErrPrecondition 类的 PreconditionError；两者都不改库。
func (s *Store) RenewNodeBilling(ctx context.Context, id int64, cycle BillingCycle, from string, anchorDay int, to string) error {
	return s.writeChange(ctx, ChangeTarget{Action: ActionRenewNodeBilling, ResourceID: id}, func(tx *sql.Tx) error {
		renewed, err := renewExpiryTx(tx, id, cycle, from, anchorDay, to, false)
		if err != nil || renewed {
			return err
		}
		exists, err := nodeExistsTx(tx, id)
		if err != nil {
			return err
		}
		if !exists {
			return ErrNotFound
		}
		return PreconditionError{Detail: fmt.Sprintf("node %d: billing changed after it was read (billing_cycle %q, expires_on %q, billing_anchor_day %d); refresh and retry", id, cycle, from, anchorDay)}
	})
}

// SetLookupCountry 写入对 addr 查得的国家，前提是节点的 last_source 此刻仍是 addr：查询在写协程之外发出，应答
// 到达之前节点可能已换了出口（WriteMinuteBatch 随之清空了两列），按旧地址的答案写回就会把旧出口的国家挂到新地址上。
// 条件不成立时不写、返回 false，新地址由查询器下一轮重查；节点已被删除时返回 ErrNotFound。
//
// country 与 country_ip 同空同非空（见 node 表的列注释）由这里的检查承载，不依赖调用方：addr 为空时条件
// last_source = addr 对从未上报的节点成立，会写出有国家没地址的一对；country 为空则写出有地址没国家的一对。
// 两种都返回错误、什么都不写，不是国家码的 country 同样拒绝。
func (s *Store) SetLookupCountry(ctx context.Context, id int64, addr, country string) (bool, error) {
	if addr == "" {
		return false, fmt.Errorf("lookup country of node %d: empty address", id)
	}
	if !IsCountryCode(country) {
		return false, fmt.Errorf("lookup country of node %d for %s: %q is not two uppercase letters", id, addr, country)
	}
	var set bool
	err := s.write(ctx, func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE node SET country = ?, country_ip = ? WHERE id = ? AND last_source = ?", country, addr, id, addr)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if set = n == 1; set {
			return nil
		}
		var one int
		err = tx.QueryRow("SELECT 1 FROM node WHERE id = ?", id).Scan(&one)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	})
	return set, err
}

// ReorderNodes 在写事务中验证 ids 恰是全部节点的一个排列，再整体更新顺序。
// 部分列表可能让未列出的节点与列出的节点共用 sort_order，转而由 id 决定相对次序。
func (s *Store) ReorderNodes(ctx context.Context, ids []int64) error {
	return s.reorder(ctx, ActionReorderNodes, "node", ids)
}

// table 只来自本包固定调用点；完整集合校验和更新共用写事务，避免并发增删留下部分排列。action 是调用方的写目标：
// 两张表的重排是两种操作，各自的快照读各自的全序。
func (s *Store) reorder(ctx context.Context, action ChangeAction, table string, ids []int64) error {
	return s.writeChange(ctx, ChangeTarget{Action: action}, func(tx *sql.Tx) error {
		rows, err := tx.Query("SELECT id FROM " + table)
		if err != nil {
			return err
		}
		existing := map[int64]bool{}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			existing[id] = true
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if len(ids) != len(existing) {
			return ErrBadOrder
		}
		seen := map[int64]bool{}
		for _, id := range ids {
			if !existing[id] || seen[id] {
				return ErrBadOrder
			}
			seen[id] = true
		}
		return writeOrder(tx, table, ids)
	})
}

// writeOrder 把 ids 给出的全序写为 sort_order = 0..N-1；ids 必须恰是同一事务里读到的全部行，由调用方
// （ReorderNodes 的排列校验、MoveNodes 的全序重算）保证。两处改顺序共用这一段，不各写一份。
func writeOrder(tx *sql.Tx, table string, ids []int64) error {
	for i, id := range ids {
		if _, err := tx.Exec("UPDATE "+table+" SET sort_order = ? WHERE id = ?", i, id); err != nil {
			return err
		}
	}
	return nil
}

// MoveNodes 把 ids 选出的节点（去重后 k 个）按它们在当前全序里的先后整体移到第 position 位起的连续位置，
// 其余节点相对顺序不变，全部节点的 sort_order 在同一写事务里重写为 0..N-1。校验全部通过才写入：任一 id
// 不存在返回带该 id 的 NotFound，position 越界返回 MoveRangeError，两种拒绝都整批不改。请求里 id 的先后与
// 重复不影响结果：被选节点的先后取自库内全序，与请求顺序无关。position 按事务里读到的全序计算，并发的
// 增删与重排不会被一份过期的完整排列覆盖。
func (s *Store) MoveNodes(ctx context.Context, ids []int64, position uint32) error {
	if len(ids) == 0 {
		return ErrEmptyMove
	}
	return s.writeChange(ctx, ChangeTarget{Action: ActionMoveNodes, ResourceKey: idsKey(ids)}, func(tx *sql.Tx) error {
		ordered, err := scanIDs(tx.Query("SELECT id FROM node ORDER BY sort_order, id"))
		if err != nil {
			return err
		}
		selected := make(map[int64]bool, len(ids))
		for _, id := range ids {
			selected[id] = true // 重复 id 在集合里只算一个
		}
		existing := make(map[int64]bool, len(ordered))
		for _, id := range ordered {
			existing[id] = true
		}
		for id := range selected {
			if !existing[id] {
				return NotFoundError{Kind: ObjectNode, ID: id}
			}
		}
		k := len(selected)
		if position < 1 || int(position) > len(ordered)-k+1 {
			return MoveRangeError{Total: len(ordered), Moving: k, Position: position}
		}
		moving := make([]int64, 0, k)
		rest := make([]int64, 0, len(ordered)-k)
		for _, id := range ordered {
			if selected[id] {
				moving = append(moving, id)
			} else {
				rest = append(rest, id)
			}
		}
		at := int(position) - 1
		whole := make([]int64, 0, len(ordered))
		whole = append(whole, rest[:at]...)
		whole = append(whole, moving...)
		whole = append(whole, rest[at:]...)
		return writeOrder(tx, "node", whole)
	})
}

// DeleteNode 在同一写事务中删除节点行与配置层从属行（nodeConfigTables），并登记 kind=node 的清理作业；时序行
// （nodeHistoryTables）不在这个事务里删，由维护循环分块清理（cleanup.go），事务的大小因此与节点的历史长度无关。
// schema 未声明级联外键，清理必须由本函数显式完成，不依赖连接是否开启外键约束。
func (s *Store) DeleteNode(ctx context.Context, id int64) error {
	return s.writeChange(ctx, ChangeTarget{Action: ActionDeleteNode, ResourceID: id}, func(tx *sql.Tx) error {
		res, err := tx.Exec("DELETE FROM node WHERE id = ?", id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		for _, t := range nodeConfigTables {
			if _, err := tx.Exec("DELETE FROM "+t+" WHERE node_id = ?", id); err != nil {
				return err
			}
		}
		return enqueueCleanup(tx, cleanupKindNode, id, 0, s.clk.Now().Unix())
	})
}

// NewNodeTasks 是建节点事务提交时新节点的探测清单：Version 是该事务推进后的任务版本，TaskIDs 是同一事务里按
// probeCoverage 读出的新节点覆盖，升序。探测任务注册表的建节点增量只取这份结果，不另行推导覆盖。
type NewNodeTasks struct {
	Version uint64
	TaskIDs []uint64
}

// CreateNode 返回新节点的 id 与它在建节点事务提交时的探测清单（见 insertNode）。spec 随节点行一次写入，计费部分调用方已校验。
// 管理端新建即公开：面板的「添加节点」不再单独询问公开范围，节点创建后默认进公开页，
// 需要隐藏时在编辑里关闭。RegisterNode（注册窗口）不经过这里，保持不公开、不带计费、不租出。
func (s *Store) CreateNode(ctx context.Context, spec NewNode, tokenHash []byte) (int64, NewNodeTasks, error) {
	var id int64
	var tasks NewNodeTasks
	err := s.writeChange(ctx, ChangeTarget{Action: ActionCreateNode}, func(tx *sql.Tx) error {
		var err error
		id, tasks, err = insertNode(tx, spec, tokenHash, s.clk.Now().Unix(), true)
		if err != nil {
			return err
		}
		return grantNode(tx, OwnerID(ctx), id)
	})
	return id, tasks, err
}

// insertNode 是两个创建入口（CreateNode 与 RegisterNode）共用的建节点步骤，在调用方的写事务里完成：
//   - 分配末尾序号，重排后的相对顺序不被新节点打断；public 由调用方给出（管理端 CreateNode 为 true，
//     RegisterNode 为 false），显式写入而不依赖列默认值；计费五列与 rented 同样显式写入（RegisterNode 给零值）；
//   - 按 probeCoverage 读出新节点覆盖的任务 id：读在本事务写入节点行之后，事务从那次写入起持有库的写锁直到提交，
//     别的写入插不进来，所以返回的清单就是提交时库里新节点的覆盖；
//   - 检查每节点任务上限：新节点继承全部 all_nodes 任务，SaveProbeTask 的上限检查只覆盖保存那一刻已有的节点，
//     没有节点时保存的 all_nodes 任务可以超过上限，所以建节点这一侧必须再查；超限返回 InheritedLimitError，
//     事务回滚，节点不建；
//   - 推进任务版本：新节点的清单从空变为全部 all_nodes 任务，按 bumpProbeVersion 的不变式必须推进。
func insertNode(tx *sql.Tx, spec NewNode, tokenHash []byte, createdAt int64, public bool) (int64, NewNodeTasks, error) {
	// 节点名准入（checkShortName）：CreateNode 的调用方先过 CleanName，RegisterNode 的名字来自 AgentNodeName；
	// 谁漏了都由这里拒绝，库里每个节点名都等于自己的清洗结果这条不变式不靠调用方自觉。
	if err := checkShortName(spec.Name); err != nil {
		return 0, NewNodeTasks{}, err
	}
	if err := CheckPriceCurrency(spec.Billing.Price, spec.Billing.Currency); err != nil {
		return 0, NewNodeTasks{}, err
	}
	// 计费时区与 UpdateNodeTasks、快照恢复预检同一判定（checkBillingTimezone）。
	if err := checkBillingTimezone(spec.BillingTimezone); err != nil {
		return 0, NewNodeTasks{}, err
	}
	anchorDay, err := resolveAnchorDay(spec.Billing.ExpiresOn, spec.Billing.AnchorDay, "", 0)
	if err != nil {
		return 0, NewNodeTasks{}, err
	}
	res, err := tx.Exec(`INSERT INTO node (name, token_hash, created_at, sort_order, public, price, currency, billing_cycle, expires_on, billing_anchor_day, auto_renew, billing_timezone, rented)
		SELECT ?, ?, ?, COALESCE(MAX(sort_order), -1) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM node`, spec.Name, tokenHash, createdAt, public,
		spec.Billing.Price, spec.Billing.Currency, spec.Billing.Cycle, spec.Billing.ExpiresOn, nullAnchorDay(anchorDay), spec.Billing.AutoRenew, spec.BillingTimezone, spec.Rented)
	if err != nil {
		return 0, NewNodeTasks{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, NewNodeTasks{}, err
	}
	covered, err := scanIDs(tx.Query("SELECT task_id FROM ("+probeCoverage+") WHERE node_id = ? ORDER BY task_id", id))
	if err != nil {
		return 0, NewNodeTasks{}, err
	}
	if len(covered) > probelimit.MaxTasksPerNode {
		return 0, NewNodeTasks{}, InheritedLimitError{Tasks: len(covered), Max: probelimit.MaxTasksPerNode}
	}
	version, err := bumpProbeVersion(tx, createdAt)
	if err != nil {
		return 0, NewNodeTasks{}, err
	}
	tasks := NewNodeTasks{Version: uint64(version)}
	for _, task := range covered {
		tasks.TaskIDs = append(tasks.TaskIDs, uint64(task))
	}
	return id, tasks, nil
}

// ErrCredentialChanged 表示节点的凭据已不是调用方以为的那一个：调用方读到它之后，库里的 token_hash 已被换过（通常是
// 另一个进程——离线子命令——换发的，调用方的 token 映射还没重载）。语义是"资源已变，请重试"。
var ErrCredentialChanged = errors.New("node credential changed; retry")

// SetTokenHash 把节点凭据从 expected 换成 hash（比较并换发），是轮换 token 的类型化变更目标；安装凭据被认领时也经
// 这里，那条路径不带变更。expected 是调用方读到的当前凭据（auth 从它的映射里取）：token 映射可能落后于库（库外写者
// 换发之后、hub 重载之前），无条件覆盖会让已经作废的旧凭据把库外刚换发的新凭据顶掉。节点不存在是 ErrNotFound，
// 存在但凭据不是 expected 是 ErrCredentialChanged；两者都不改库。
func (s *Store) SetTokenHash(ctx context.Context, id int64, expected, hash []byte) error {
	return s.writeChange(ctx, ChangeTarget{Action: ActionRotateNodeToken, ResourceID: id}, func(tx *sql.Tx) error {
		exists, err := nodeExistsTx(tx, id)
		if err != nil {
			return err
		}
		if !exists {
			return ErrNotFound
		}
		res, err := tx.Exec("UPDATE node SET token_hash = ? WHERE id = ? AND token_hash = ?", hash, id, expected)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			return ErrCredentialChanged
		}
		return nil
	})
}

func (s *Store) TokenHashes(ctx context.Context) (map[[32]byte]int64, error) {
	rows, err := s.r.QueryContext(ctx, "SELECT id, token_hash FROM node")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[[32]byte]int64{}
	for rows.Next() {
		var id int64
		var h []byte
		if err := rows.Scan(&id, &h); err != nil {
			return nil, err
		}
		var k [32]byte
		copy(k[:], h)
		out[k] = id
	}
	return out, rows.Err()
}

// nodeExistsTx 与从属行写入共用事务，由单写协程保证删除后排队的写入不能重建孤儿行。
func nodeExistsTx(tx *sql.Tx, id int64) (bool, error) {
	var exists bool
	err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM node WHERE id = ?)", id).Scan(&exists)
	return exists, err
}
