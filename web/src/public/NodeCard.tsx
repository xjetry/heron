import { Link } from "react-router";
import { AddressFamilies } from "../components/AddressFamilies";
import { usage } from "../components/Bar";
import { CountryBadge } from "../components/CountryBadge";
import { Glyph, type GlyphName } from "../components/Glyph";
import { OsIcon } from "../components/OsIcon";
import type { PublicNode } from "../gen/heron/v1/public_pb";
import { priceText, remainingText } from "../lib/billing";
import { bytes } from "../lib/format";
import { expiryLevel, nodeStatus, STATUS_LABEL, type NodeStatus } from "../lib/status";
import { offlineFor, quotaPct, reasons, spanText } from "./attention";
import { AreaChart, Flow, Meter, MeterRow } from "./charts";
import { hasHostFacts } from "./facts";
import { HISTORY_WINDOW_S, padSeries, type Rates } from "./rateHistory";

// 一台节点一张卡：标题行（地区码、名称、状态）、系统行（系统、双栈、运行时长）、三行用量（CPU 附负载、内存附已用 / 总量、
// 磁盘）与网络速率图、页脚（流量配额、到期、费用）。
// 只有在线节点画读数：离线节点保留的是最后一次读数，画出来会被当成现值；离线、从未上报、维护中、已出租在读数上方写一句
// 说明，用量行置灰写破折号。名称是去节点页的链接，CSS 把它的点击区扩到整张卡；可访问名称仍只是节点名，卡内读数照常朗读。
// grouped 时外层已按地区分组，不再重复地区码。
export function NodeCard({ node, now, rates, grouped }: { node: PublicNode; now: number; rates: readonly Rates[] | undefined; grouped: boolean }) {
  const status = nodeStatus(node);
  const live = status === "online";
  const m = node.metrics;
  const f = node.facts;
  const level = reasons(node, now)[0]?.level;
  const system = hasHostFacts(f) ? [f.os, f.virtualization, f.arch, f.cpuCores ? `${f.cpuCores} 核` : ""].filter(Boolean).join(" · ") : "";
  const mem = usage(m?.memUsed, m?.memTotal);
  return (
    <article className="node-card" aria-label={node.name} data-status={status} data-level={level} data-part="node-card">
      <div className="node-card-id">
        <div className="node-card-head">
          {!grouped && <CountryBadge code={node.country} />}
          <h3 className="node-name"><Link to={`/nodes/${node.id}`} title={node.name}>{node.name}</Link></h3>
          <span className="node-state" data-status={status}><span className="status-dot" data-status={status} aria-hidden="true" />{STATUS_LABEL[status]}</span>
        </div>
        {(system !== "" || f?.network || (live && m?.uptimeS !== undefined)) && (
          <div className="node-card-meta">
            {system !== "" && <span className="node-system">{hasHostFacts(f) && <OsIcon os={f.os} />}{system}</span>}
            <AddressFamilies network={f?.network} />
            {live && m?.uptimeS !== undefined && <span className="node-uptime">已运行 {spanText(Number(m.uptimeS))}</span>}
          </div>
        )}
        {node.publicRemark && <p className="node-remark">{node.publicRemark}</p>}
      </div>
      {!live && <Note status={status} offlineFor={offlineFor(node, now)} />}
      <div className="node-meters">
        <MeterRow label="CPU" live={live} value={m?.cpuPct} detail={live ? (m?.load1 !== undefined ? `负载 ${m.load1.toFixed(2)}` : undefined) : (f?.cpuCores ? `${f.cpuCores} 核` : undefined)} />
        <MeterRow label="内存" live={live} value={mem?.pct} detail={live ? (m?.memUsed !== undefined && m.memTotal ? `${bytes(m.memUsed)} / ${bytes(m.memTotal)}` : undefined) : (m?.memTotal ? bytes(m.memTotal) : undefined)} />
        <MeterRow label="磁盘" live={live} value={m?.diskMaxUsedPct} />
      </div>
      {live && (
        <div className="node-net">
          <div className="node-net-head">
            <Flow dir="down" bps={m?.netRxBps} />
            <Flow dir="up" bps={m?.netTxBps} />
            <span className="node-net-window">{spanText(HISTORY_WINDOW_S)}</span>
          </div>
          <AreaChart down={padSeries((rates ?? []).map((r) => r.rx))} up={padSeries((rates ?? []).map((r) => r.tx))} height={36} />
        </div>
      )}
      <Footer node={node} />
    </article>
  );
}

const NOTE_ICON: Record<Exclude<NodeStatus, "online">, GlyphName> = { offline: "wifi-off", never: "circle-dashed", maintenance: "wrench", rented: "key-round" };

function Note({ status, offlineFor: seconds }: { status: Exclude<NodeStatus, "online">; offlineFor: number }) {
  return (
    <p className="notice node-note" data-status={status}>
      <Glyph name={NOTE_ICON[status]} />
      {status === "offline" ? <span>已离线 <b>{spanText(seconds)}</b>，没有实时数据</span>
        : status === "never" ? <span>安装后尚未上报</span>
        : <span>{STATUS_LABEL[status]}</span>}
    </p>
  );
}

// 页脚：有配额时是配额条与「已用 / 配额」，没有配额时是本周期实际收发量；到期写剩余天数（已出租不上色）；有价格时写费用。
function Footer({ node }: { node: PublicNode }) {
  const t = node.traffic;
  const q = quotaPct(node);
  const qLevel = q === undefined ? undefined : q >= 100 ? "critical" : q >= 90 ? "attention" : undefined;
  const b = node.billing;
  const price = priceText(b);
  const expiry = expiryLevel(b?.daysLeft, node.rented);
  return (
    <div className="node-card-foot">
      {t && q !== undefined ? (
        <span className="quota" title="本周期流量配额">
          <Glyph name="arrow-down-up" size={14} /><Meter value={q} level={qLevel} />
          <span data-level={qLevel}>{bytes(t.quotaUsedBytes)} / {bytes(t.quotaBytes)}</span>
        </span>
      ) : t ? (
        <span title="本周期流量"><Glyph name="arrow-down-up" size={14} />{bytes(t.periodRx + t.periodTx)}<span className="faint">本周期</span></span>
      ) : null}
      {b?.expiresOn ? (
        <span data-level={expiry === "neutral" ? undefined : expiry} title={`到期 ${b.expiresOn}`}>
          <Glyph name="calendar-clock" size={14} />{b.daysLeft !== undefined ? remainingText(b.daysLeft) : b.expiresOn}
        </span>
      ) : (
        <span><Glyph name="calendar-clock" size={14} />无到期日</span>
      )}
      {price && <span title="费用"><Glyph name="wallet" size={14} />{price}</span>}
    </div>
  );
}
