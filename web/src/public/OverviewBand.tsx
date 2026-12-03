import { Glyph } from "../components/Glyph";
import type { PublicNode } from "../gen/heron/v1/public_pb";
import { bytes } from "../lib/format";
import { nodeStatus, STATUS_LABEL, type NodeStatus } from "../lib/status";
import { needsAttention, offlineFor, spanText } from "./attention";
import { AreaChart, Flow, Quantity } from "./charts";
import { groupByRegion, summarize, type StatusFilter } from "./filters";
import { HISTORY_WINDOW_S, padSeries, type RateHistory } from "./rateHistory";

// 总览带：一张表面分三栏——节点状态、实时网络、地区。统计的是全部公开节点，不随下方筛选变化：它回答「全站怎样」，
// 下方的卡片回答「我筛出来的这些怎样」。点状态栏里的提示等于在下方选对应的状态档，点地区等于只看这一个地区（再点取消）。
export function OverviewBand({ nodes, now, history, regions, onStatus, onRegion }: {
  nodes: readonly PublicNode[]; now: number; history: RateHistory;
  regions: readonly string[]; onStatus: (status: StatusFilter) => void; onRegion: (code: string) => void;
}) {
  return (
    <div className="overview-band" data-part="overview">
      <StatusPanel nodes={nodes} now={now} onStatus={onStatus} />
      <NetworkPanel nodes={nodes} history={history} />
      <RegionPanel nodes={nodes} regions={regions} onRegion={onRegion} />
    </div>
  );
}

const STATUS_ORDER: readonly NodeStatus[] = ["online", "offline", "maintenance", "never", "rented"];

function StatusPanel({ nodes, now, onStatus }: { nodes: readonly PublicNode[]; now: number; onStatus: (status: StatusFilter) => void }) {
  const s = summarize(nodes);
  const offline = nodes.filter((n) => nodeStatus(n) === "offline").sort((a, b) => offlineFor(b, now) - offlineFor(a, now));
  const others = nodes.filter((n) => nodeStatus(n) !== "offline" && needsAttention(n, now)).length;
  return (
    <section className="band-col" aria-labelledby="ov-status">
      <h2 className="band-head" id="ov-status">节点状态<span className="band-aside">共 {s.total} 台</span></h2>
      <p className="headline"><b>{s.counts.online}</b><span>/ {s.total} 台在线</span></p>
      <div className="stack" role="img" aria-label={STATUS_ORDER.map((key) => `${STATUS_LABEL[key]} ${s.counts[key]}`).join("，")}>
        {STATUS_ORDER.filter((key) => s.counts[key] > 0).map((key) => <i key={key} data-status={key} style={{ flex: s.counts[key] }} />)}
      </div>
      <ul className="state-counts">
        {STATUS_ORDER.map((key) => (
          <li key={key} data-zero={s.counts[key] === 0 || undefined}><span className="status-dot" data-status={key} aria-hidden="true" />{STATUS_LABEL[key]}<b>{s.counts[key]}</b></li>
        ))}
      </ul>
      <div className="verdict">
        {offline.length > 0 ? (
          <div className="notice" data-level="critical">
            <Glyph name="triangle-alert" />
            <div>
              <button type="button" onClick={() => onStatus("offline")}>{offline.length} 台离线，最久 {spanText(offlineFor(offline[0], now))}</button>
              <p className="verdict-names">{offline.slice(0, 3).map((n) => n.name).join("、")}{offline.length > 3 && " 等"}</p>
              {others > 0 && <button type="button" className="verdict-more" onClick={() => onStatus("attention")}>另有 {others} 台需处理</button>}
            </div>
          </div>
        ) : others > 0 ? (
          <div className="notice" data-level="attention">
            <Glyph name="triangle-alert" />
            <div><button type="button" onClick={() => onStatus("attention")}>{others} 台需处理</button></div>
          </div>
        ) : (
          <p className="notice" data-level="ok"><Glyph name="circle-check" /><span>全部节点运行正常</span></p>
        )}
      </div>
    </section>
  );
}

function NetworkPanel({ nodes, history }: { nodes: readonly PublicNode[]; history: RateHistory }) {
  const down = padSeries(history.fleet.map((r) => r.rx));
  const up = padSeries(history.fleet.map((r) => r.tx));
  const last = history.fleet.at(-1);
  return (
    <section className="band-col" aria-labelledby="ov-net">
      <h2 className="band-head" id="ov-net">实时网络<span className="band-aside legend-keys"><span className="legend-key" data-dir="down">下行</span><span className="legend-key" data-dir="up">上行</span></span></h2>
      <div className="net-stats">
        <div className="stat"><span className="stat-label">下行速率</span><Flow dir="down" bps={last?.rx ?? undefined} large /></div>
        <div className="stat"><span className="stat-label">上行速率</span><Flow dir="up" bps={last?.tx ?? undefined} large /></div>
        <div className="stat"><span className="stat-label">本周期流量</span><Quantity className="stat-value" text={bytes(summarize(nodes).periodBytes)} /></div>
      </div>
      <div className="net-chart">
        <AreaChart down={down} up={up} height={120} grid />
        <div className="axis-row"><span>{spanText(HISTORY_WINDOW_S)}前</span><span>现在</span></div>
      </div>
    </section>
  );
}

// 地区：前 6 个地区（groupByRegion 的顺序：在线数多的在前，未知地区最后），每个写在线 / 总数、离线数与在线节点的速率合计。
const REGION_ROWS = 6;

function RegionPanel({ nodes, regions, onRegion }: { nodes: readonly PublicNode[]; regions: readonly string[]; onRegion: (code: string) => void }) {
  const groups = groupByRegion(nodes);
  const shown = groups.slice(0, REGION_ROWS);
  return (
    <section className="band-col" aria-labelledby="ov-regions">
      <h2 className="band-head" id="ov-regions">地区<span className="band-aside">{groups.length} 个</span></h2>
      <div className="region-rows" role="group" aria-label="按地区筛选">
        {shown.map((g) => {
          const offline = g.nodes.filter((n) => nodeStatus(n) === "offline").length;
          let rx = 0n, tx = 0n;
          for (const n of g.nodes) {
            if (nodeStatus(n) !== "online") continue;
            rx += n.metrics?.netRxBps ?? 0n;
            tx += n.metrics?.netTxBps ?? 0n;
          }
          return (
            <button key={g.key} type="button" aria-pressed={regions.length === 1 && regions[0] === g.key} onClick={() => onRegion(g.key)}>
              <span className="status-dot" data-status={offline > 0 ? "offline" : "online"} aria-hidden="true" />
              <span className="region-name">{g.name}</span>
              <span className="region-online">{g.online} / {g.nodes.length} 在线{offline > 0 && <span className="level-text" data-level="critical">{offline} 离线</span>}</span>
              <span className="region-rates"><Flow dir="down" bps={Number(rx)} /><Flow dir="up" bps={Number(tx)} /></span>
            </button>
          );
        })}
      </div>
      {groups.length > shown.length && <p className="region-more">另有 {groups.length - shown.length} 个地区</p>}
    </section>
  );
}
