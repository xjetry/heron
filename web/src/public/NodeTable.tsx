import { Link } from "react-router";
import { usage } from "../components/Bar";
import { CountryBadge } from "../components/CountryBadge";
import { Glyph } from "../components/Glyph";
import type { PublicNode } from "../gen/heron/v1/public_pb";
import { remainingText } from "../lib/billing";
import { bytes, percent } from "../lib/format";
import { expiryLevel, nodeStatus, STATUS_LABEL, usageLevel } from "../lib/status";
import { offlineFor, spanText } from "./attention";
import { AreaChart, Meter } from "./charts";
import { HISTORY_WINDOW_S, padSeries, type RateHistory, type Rates } from "./rateHistory";

// 列表视图：每台一行，三列用量条、网络速率与速率图、到期。顺序由调用方给出（attention.ts 的 orderNodes）。
// 只有在线节点画读数，其余写破折号，名称后写状态（与卡片同一规则：离线节点的读数是旧值）。
export function NodeTable({ nodes, now, history }: { nodes: readonly PublicNode[]; now: number; history: RateHistory }) {
  return (
    <div className="table-wrap">
      <table className="node-table" data-part="node-table" aria-label="节点列表">
        <thead>
          <tr>
            <th className="c-name">节点</th><th className="c-m">CPU</th><th className="c-m">内存</th><th className="c-m">磁盘</th>
            <th className="c-net">网络 · {spanText(HISTORY_WINDOW_S)}</th><th className="c-exp">到期</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((n) => <Row key={String(n.id)} node={n} now={now} rates={history.nodes.get(n.id)} />)}
        </tbody>
      </table>
    </div>
  );
}

function Row({ node, now, rates }: { node: PublicNode; now: number; rates: readonly Rates[] | undefined }) {
  const status = nodeStatus(node);
  const live = status === "online";
  const m = node.metrics;
  const b = node.billing;
  const expiry = expiryLevel(b?.daysLeft, node.rented);
  return (
    <tr data-status={status}>
      <td className="c-name">
        <div className="nm">
          <span className="status-dot" data-status={status} aria-hidden="true" />
          <Link to={`/nodes/${node.id}`} title={node.name}>{node.name}</Link>
          <CountryBadge code={node.country} />
          {!live && <span className="node-state" data-status={status}>{status === "offline" ? `离线 ${spanText(offlineFor(node, now))}` : STATUS_LABEL[status]}</span>}
        </div>
      </td>
      <td><Usage live={live} label="CPU" value={m?.cpuPct} /></td>
      <td><Usage live={live} label="内存" value={usage(m?.memUsed, m?.memTotal)?.pct} /></td>
      <td><Usage live={live} label="磁盘" value={m?.diskMaxUsedPct} /></td>
      <td className="c-net">
        {live ? (
          <div className="netcell">
            <span>
              <span data-dir="down"><Glyph name="arrow-down" size={14} />{m?.netRxBps !== undefined ? `${bytes(m.netRxBps)}/s` : "–"}</span>
              <span data-dir="up"><Glyph name="arrow-up" size={14} />{m?.netTxBps !== undefined ? `${bytes(m.netTxBps)}/s` : "–"}</span>
            </span>
            <AreaChart down={padSeries((rates ?? []).map((r) => r.rx))} height={24} />
          </div>
        ) : <span className="faint">–</span>}
      </td>
      <td className="c-exp" data-level={expiry === "neutral" ? undefined : expiry} title={b?.expiresOn ? `到期 ${b.expiresOn}` : undefined}>
        {b?.expiresOn ? (b.daysLeft !== undefined ? remainingText(b.daysLeft) : b.expiresOn) : <span className="faint">–</span>}
      </td>
    </tr>
  );
}

// 用量格：条加百分比。窄屏上表格折成每台三格，百分比前补列名（CSS 读 data-label）。
function Usage({ live, label, value }: { live: boolean; label: string; value: number | undefined }) {
  if (!live) return <span className="faint">–</span>;
  const level = value === undefined ? undefined : usageLevel(value);
  const tone = level === "neutral" ? undefined : level;
  return (
    <div className="mbar">
      <Meter value={value ?? 0} level={tone} />
      <span data-label={label} data-level={tone}>{value === undefined ? "–" : percent(value)}</span>
    </div>
  );
}
