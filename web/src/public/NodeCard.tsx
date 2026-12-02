import { Link } from "react-router";
import { AddressFamilies } from "../components/AddressFamilies";
import { usage } from "../components/Bar";
import { CountryBadge } from "../components/CountryBadge";
import { Glyph } from "../components/Glyph";
import { OsIcon } from "../components/OsIcon";
import type { PublicNode } from "../gen/heron/v1/public_pb";
import { priceText, remainingText } from "../lib/billing";
import { bytes, percent } from "../lib/format";
import { expiryLevel, nodeStatus, STATUS_LABEL } from "../lib/status";
import { offlineFor, quotaPct, reasons, spanText } from "./attention";
import { AreaChart, Meter, Ring } from "./charts";
import { hasHostFacts } from "./facts";
import { HISTORY_WINDOW_S, padSeries, type Rates } from "./rateHistory";

// 一台节点一张卡：标题行（状态点、名称、地区码、运行时长或状态）、系统行、三只用量仪表与网络速率图、页脚（流量配额、到期、费用）。
// 只有在线节点画读数：离线节点保留的是最后一次读数，画出来会被当成现值；离线、从未上报、维护中、已出租在读数的位置写一句说明。
// 名称是去节点页的链接，CSS 把它的点击区扩到整张卡；可访问名称仍只是节点名，卡内读数照常朗读。grouped 时外层已按地区分组，
// 不再重复地区码。
export function NodeCard({ node, now, rates, grouped }: { node: PublicNode; now: number; rates: readonly Rates[] | undefined; grouped: boolean }) {
  const status = nodeStatus(node);
  const live = status === "online";
  const m = node.metrics;
  const f = node.facts;
  const level = reasons(node, now)[0]?.level;
  const system = hasHostFacts(f) ? [f.os, f.virtualization, f.arch].filter(Boolean).join(" · ") : "";
  return (
    <article className="node-card" aria-label={node.name} data-status={status} data-level={level} data-part="node-card">
      <div className="node-card-id">
        <div className="node-card-head">
          <span className="status-dot" data-status={status} aria-hidden="true" />
          <h3 className="node-name"><Link to={`/nodes/${node.id}`} title={node.name}>{node.name}</Link></h3>
          {!grouped && <CountryBadge code={node.country} />}
          {live
            ? m?.uptimeS !== undefined && <span className="node-card-end">已运行 {spanText(Number(m.uptimeS))}</span>
            : <span className="node-card-end node-state" data-status={status}>{status === "offline" ? `离线 ${spanText(offlineFor(node, now))}` : STATUS_LABEL[status]}</span>}
        </div>
        {(system !== "" || f?.network) && (
          <div className="node-card-meta">
            {system !== "" && <span className="node-system">{hasHostFacts(f) && <OsIcon os={f.os} />}{system}</span>}
            <AddressFamilies network={f?.network} />
          </div>
        )}
        {node.publicRemark && <p className="node-remark">{node.publicRemark}</p>}
      </div>
      {live ? (
        <>
          <div className="gauges">
            <Gauge label="CPU" value={m?.cpuPct} detail={f?.cpuCores ? `${f.cpuCores} 核` : undefined} />
            <Gauge label="内存" value={usage(m?.memUsed, m?.memTotal)?.pct} detail={m?.memTotal ? bytes(m.memTotal) : undefined} />
            <Gauge label="磁盘" value={m?.diskMaxUsedPct} />
          </div>
          <div className="node-net">
            <div className="node-net-head">
              <span data-dir="down"><Glyph name="arrow-down" size={14} />{m?.netRxBps !== undefined ? `${bytes(m.netRxBps)}/s` : "–"}</span>
              <span data-dir="up"><Glyph name="arrow-up" size={14} />{m?.netTxBps !== undefined ? `${bytes(m.netTxBps)}/s` : "–"}</span>
              <span className="node-net-window">{spanText(HISTORY_WINDOW_S)}</span>
            </div>
            <AreaChart down={padSeries((rates ?? []).map((r) => r.rx))} height={36} />
          </div>
        </>
      ) : (
        <p className="node-note" data-status={status}>{status === "never" ? "安装后尚未上报" : status === "offline" ? "没有实时数据" : STATUS_LABEL[status]}</p>
      )}
      <Footer node={node} />
    </article>
  );
}

function Gauge({ label, value, detail }: { label: string; value: number | undefined; detail?: string }) {
  return (
    <div className="gauge" role="img" aria-label={`${label} ${value === undefined ? "无读数" : percent(value)}${detail ? `，${detail}` : ""}`}>
      <Ring value={value} />
      <span className="gauge-label">{label}</span>
      {detail && <span className="gauge-detail">{detail}</span>}
    </div>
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
