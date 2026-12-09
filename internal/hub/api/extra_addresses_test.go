package api

import (
	"strings"
	"testing"

	"connectrpc.com/connect"
	heronv1 "github.com/xjetry/heron/gen/heron/v1"
	"google.golang.org/protobuf/proto"
)

func updateExtraAddresses(t *testing.T, h *harness, id int64, list ...*heronv1.ExtraAddress) (*heronv1.Node, error) {
	t.Helper()
	req := &heronv1.UpdateNodeRequest{Id: id, Name: "n", Public: true, TrafficResetDay: 1, OfflineGraceS: proto.Uint32(0), ExtraAddresses: list}
	resp, err := h.admin.UpdateNode(t.Context(), connect.NewRequest(req))
	if err != nil {
		return nil, err
	}
	return resp.Msg.GetNode(), nil
}

// 管理端：附加地址去掉首尾空白后回显规范形，保留顺序与备注；它只是登记，出口地址的显示值不受影响。
// 公开端：公开节点的快照原文里没有任何一条附加地址，也没有它的备注。
func TestNodeExtraAddressesAreAdminOnly(t *testing.T) {
	t.Parallel()
	h := newHarness(t, "")
	h.login(t)
	id, _ := h.createNode(t, "n")
	n, err := updateExtraAddresses(t, h, id,
		&heronv1.ExtraAddress{Address: " 203.0.113.7 ", Note: " 电信入口 "},
		&heronv1.ExtraAddress{Address: "2001:DB8:0:0:0:0:0:7"})
	if err != nil {
		t.Fatal(err)
	}
	want := []*heronv1.ExtraAddress{{Address: "203.0.113.7", Note: "电信入口"}, {Address: "2001:db8::7"}}
	check := func(where string, n *heronv1.Node) {
		t.Helper()
		got := n.GetExtraAddresses()
		if len(got) != len(want) {
			t.Fatalf("%s: extra_addresses = %v, want %v", where, got, want)
		}
		for i := range want {
			if !proto.Equal(got[i], want[i]) {
				t.Fatalf("%s: extra_addresses[%d] = %v, want %v", where, i, got[i], want[i])
			}
		}
	}
	check("UpdateNode", n)
	check("ListNodes", listedNode(t, h))
	if network := n.GetNetwork(); network.GetIpv4().GetAddress() != "" || network.GetIpv6().GetAddress() != "" {
		t.Fatalf("extra addresses leaked into the egress display value: %v", network)
	}
	h.clk.Advance(snapshotTTL)
	snap := pubGet(t, h, "GetSnapshot", jsonQuery("{}"), nil)
	for _, private := range []string{"203.0.113.7", "2001:db8::7", "电信入口", "extra"} {
		if strings.Contains(string(snap.body), private) {
			t.Fatalf("public snapshot carries %q: %s", private, snap.body)
		}
	}
	if n, err = updateExtraAddresses(t, h, id); err != nil || len(n.GetExtraAddresses()) != 0 {
		t.Fatalf("clearing: %v %v", n.GetExtraAddresses(), err)
	}
}

// 被拒的附加地址返回 InvalidArgument，点名下标、字段与期望取值；什么都不写。判定在 store，这里钉的是协议层的文案。
func TestUpdateNodeValidatesExtraAddresses(t *testing.T) {
	t.Parallel()
	h := newHarness(t, "")
	h.login(t)
	id, _ := h.createNode(t, "n")
	if _, err := updateExtraAddresses(t, h, id, &heronv1.ExtraAddress{Address: "203.0.113.7", Note: "kept"}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		list []*heronv1.ExtraAddress
		want string
	}{
		{[]*heronv1.ExtraAddress{{Address: "203.0.113.8"}, {Address: "example.com"}}, `extra_addresses[1].address: must be an IPv4 or IPv6 address without a zone, e.g. 203.0.113.7 or 2001:db8::7; got "example.com"`},
		{[]*heronv1.ExtraAddress{{Address: ""}}, `extra_addresses[0].address: must be an IPv4 or IPv6 address without a zone`},
		{[]*heronv1.ExtraAddress{{Address: "203.0.113.8"}, {Address: "203.0.113.8"}}, `extra_addresses[1].address: duplicates extra_addresses[0] (203.0.113.8)`},
		{[]*heronv1.ExtraAddress{{Address: "203.0.113.8", Note: "a\tb"}}, `extra_addresses[0].note: must be a single line without control characters`},
	} {
		_, err := updateExtraAddresses(t, h, id, tc.list...)
		if codeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("extra addresses %v: err = %v, want InvalidArgument containing %q", tc.list, err, tc.want)
		}
		if got := listedNode(t, h).GetExtraAddresses(); len(got) != 1 || got[0].GetAddress() != "203.0.113.7" || got[0].GetNote() != "kept" {
			t.Fatalf("rejected extra addresses %v changed the node to %v", tc.list, got)
		}
	}
}
