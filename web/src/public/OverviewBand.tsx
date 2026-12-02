import { usage } from "../components/Bar";
import { Glyph } from "../components/Glyph";
import type { PublicNode } from "../gen/heron/v1/public_pb";
import { bytes, percent } from "../lib/format";
import { nodeStatus, STATUS_LABEL, type NodeStatus } from "../lib/status";
import { needsAttention, offlineFor, spanText } from "./attention";
import { AreaChart, Donut, Histogram, Meter } from "./charts";
import { groupByRegion, summarize, type StatusFilter } from "./filters";
import { HISTORY_WINDOW_S, padSeries, type RateHistory } from "./rateHistory";

// 总览带：节点状态、实时网络、资源分布、本周期流量四块。统计的是全部公开节点，不随下方筛选变化——它回答「全站怎样」，
// 下方的卡片回答「我筛出来的这些怎样」。点状态块里的提示等于在下方选对应的状态档。
export function OverviewBand({ nodes, now, history, onStatus }: { nodes: readonly PublicNode[]; now: number; history: RateHistory; onStatus: (status: StatusFilter) => void }) {
  return (
    <div className="overview-band" data-part="overview">
      <StatusPanel nodes={nodes} now={now} onStatus={onStatus} />
      <NetworkPanel history={history} />
      <ResourcePanel nodes={nodes} />
      <TrafficPanel nodes={nodes} />
    </div>
  );
}

const DONUT_ORDER: readonly NodeStatus[] = ["online", "offline", "maintenance", "never", "rented"];

function StatusPanel({ nodes, now, onStatus }: { nodes: readonly PublicNode[]; now: number; onStatus: (status: StatusFilter) => void }) {
  const s = summarize(nodes);
  const offline = nodes.filter((n) => nodeStatus(n) === "offline").sort((a, b) => offlineFor(b, now) - offlineFor(a, now));
  const others = nodes.filter((n) => nodeStatus(n) !== "offline" && needsAttention(n, now)).length;
  return (
    <section className="panel" aria-labelledby="ov-status">
      <h2 className="panel-head" id="ov-status"><Glyph name="server" />节点状态<span className="panel-aside">共 {s.total} 台</span></h2>
      <div className="donut-row">
        <div className="donut" role="img" aria-label={`${s.counts.online} 台在线，共 ${s.total} 台`}>
          <Donut parts={DONUT_ORDER.map((key) => ({ key, count: s.counts[key] }))} />
          <div className="donut-center"><b className="figure">{s.counts.online}</b><span>在线</span></div>
        </div>
        <ul className="legend">
          {DONUT_ORDER.map((key) => (
            <li key={key} data-zero={s.counts[key] === 0 || undefined}><span className="swatch" data-status={key} />{STATUS_LABEL[key]}<b>{s.counts[key]}</b></li>
          ))}
        </ul>
      </div>
      {offline.length > 0 ? (
        <div className="verdict" data-level="critical">
          <Glyph name="triangle-alert" />
          <div>
            <button type="button" onClick={() => onStatus("offline")}>{offline.length} 台离线，最久 {spanText(offlineFor(offline[0], now))}</button>
            <p className="verdict-names">{offline.slice(0, 3).map((n) => n.name).join("、")}{offline.length > 3 && " 等"}</p>
            {others > 0 && <button type="button" className="verdict-more" onClick={() => onStatus("attention")}>另有 {others} 台需处理</button>}
          </div>
        </div>
      ) : others > 0 ? (
        <div className="verdict" data-level="attention">
          <Glyph name="triangle-alert" />
          <div><button type="button" onClick={() => onStatus("attention")}>{others} 台需处理</button></div>
        </div>
      ) : (
        <p className="verdict" data-level="ok"><Glyph name="circle-check" /><span>全部节点运行正常</span></p>
      )}
    </section>
  );
}

function NetworkPanel({ history }: { history: RateHistory }) {
  const down = padSeries(history.fleet.map((r) => r.rx));
  const up = padSeries(history.fleet.map((r) => r.tx));
  const last = history.fleet.at(-1);
  const peak = Math.max(0, ...history.fleet.flatMap((r) => [r.rx ?? 0, r.tx ?? 0]));
  return (
    <section className="panel" aria-labelledby="ov-net">
      <h2 className="panel-head" id="ov-net"><Glyph name="activity" />实时网络<span className="panel-aside">峰值 {bytes(peak)}/s</span></h2>
      <div className="rates">
        <span className="rate" data-dir="down"><Glyph name="arrow-down" /><b className="figure">{last?.rx != null ? `${bytes(last.rx)}/s` : "–"}</b><span>下行</span></span>
        <span className="rate" data-dir="up"><Glyph name="arrow-up" /><b className="figure">{last?.tx != null ? `${bytes(last.tx)}/s` : "–"}</b><span>上行</span></span>
      </div>
      <div className="fill"><AreaChart down={down} up={up} height={92} grid /></div>
      <div className="axis-row"><span>{spanText(HISTORY_WINDOW_S)}前</span><span>现在</span></div>
    </section>
  );
}

// 只统计在线节点：离线节点的读数是旧值。磁盘取最满盘使用率（与卡片同一字段）。
function ResourcePanel({ nodes }: { nodes: readonly PublicNode[] }) {
  const online = nodes.filter((n) => nodeStatus(n) === "online");
  const series: [string, number[]][] = [
    ["CPU", online.flatMap((n) => n.metrics?.cpuPct ?? [])],
    ["内存", online.flatMap((n) => usage(n.metrics?.memUsed, n.metrics?.memTotal)?.pct ?? [])],
    ["磁盘", online.flatMap((n) => n.metrics?.diskMaxUsedPct ?? [])],
  ];
  return (
    <section className="panel" aria-labelledby="ov-res">
      <h2 className="panel-head" id="ov-res"><Glyph name="gauge" />资源分布<span className="panel-aside">平均 · 节点数分布</span></h2>
      <div className="hist-trio fill">
        {series.map(([label, values]) => {
          const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
          const hot = values.filter((v) => v > 90).length;
          return (
            <div key={label} className="hist" role="img" aria-label={`${label} 平均 ${avg === undefined ? "–" : percent(avg)}，${hot} 台超过 90%`}>
              <div className="hist-head"><span>{label}</span><b>{avg === undefined ? "–" : percent(avg)}</b></div>
              <Histogram values={values} />
              <div className="hist-axis"><span>0</span><span>100%</span></div>
              <p className="hist-note" data-level={hot ? "critical" : undefined}>{hot ? `${hot} 台 > 90%` : "无 > 90%"}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// 本周期流量：实际收发字节（下载 + 上传），与 summarize 同一口径；按地区取前五。
function TrafficPanel({ nodes }: { nodes: readonly PublicNode[] }) {
  const total = summarize(nodes).periodBytes;
  const byRegion = groupByRegion(nodes)
    .map((g) => ({ key: g.key, name: g.name, bytes: g.nodes.reduce((sum, n) => sum + (n.traffic ? n.traffic.periodRx + n.traffic.periodTx : 0n), 0n) }))
    .sort((a, b) => (a.bytes === b.bytes ? 0 : a.bytes < b.bytes ? 1 : -1))
    .slice(0, 5);
  const top = Number(byRegion[0]?.bytes ?? 0n) || 1;
  return (
    <section className="panel" aria-labelledby="ov-traffic">
      <h2 className="panel-head" id="ov-traffic"><Glyph name="arrow-down-up" />本周期流量<span className="panel-aside">按地区</span></h2>
      <b className="figure">{bytes(total)}</b>
      <ul className="bars fill">
        {byRegion.map((r) => <li key={r.key}><span>{r.name}</span><Meter value={(Number(r.bytes) / top) * 100} /><b>{bytes(r.bytes)}</b></li>)}
      </ul>
    </section>
  );
}
