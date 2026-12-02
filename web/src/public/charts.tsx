import { usageLevel } from "../lib/status";
import { percent } from "../lib/format";

// 公开总览的几种图：环形仪表、状态环图、面积图、直方图、条。都是静态 SVG，不做动画；颜色只经 data-level 与 CSS token，
// 不在这里写颜色值（站点自定义 CSS 也按 data-level 覆盖）。可访问名称由调用方给出，图形本身对读屏隐藏。

// 环形仪表：value 缺失时只画轨道，中间写破折号。弧长按 0–100 截断；极小但非零的值至少画半个单位，免得看起来像缺失。
export function Ring({ value, size = 64, stroke = 7 }: { value: number | undefined; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const level = value === undefined ? undefined : usageLevel(value);
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        {value !== undefined && (
          <circle className="ring-value" data-level={level} cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke}
            strokeDasharray={`${((Math.max(0.5, Math.min(100, value)) / 100) * c).toFixed(1)} ${c.toFixed(1)}`} />
        )}
      </svg>
      <b className="ring-text" data-level={level}>{value === undefined ? "–" : percent(value)}</b>
    </div>
  );
}

export type DonutPart = { key: string; count: number };

// 状态环图：分段按 parts 的顺序首尾相接，段间留 1.5 单位缝；颜色由 data-status 取状态色。total 为 0 时只有轨道。
export function Donut({ parts, size = 96 }: { parts: readonly DonutPart[]; size?: number }) {
  const total = parts.reduce((sum, p) => sum + p.count, 0);
  const r = size / 2 - 8;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg className="donut-chart" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={12} />
      {total > 0 && parts.filter((p) => p.count > 0).map((p) => {
        const len = (p.count / total) * c;
        const seg = <circle key={p.key} className="donut-seg" data-status={p.key} cx={size / 2} cy={size / 2} r={r} strokeWidth={12}
          strokeDasharray={`${Math.max(0, len - (parts.filter((x) => x.count > 0).length > 1 ? 1.5 : 0)).toFixed(2)} ${c.toFixed(2)}`} strokeDashoffset={(-offset).toFixed(2)} />;
        offset += len;
        return seg;
      })}
    </svg>
  );
}

// 面积图：down 画成填充面积加实线，up（可选）画成虚线。null 是无读数，线在这里断开；纵轴按两组的最大值归一，没有刻度，
// 读数由调用方写在图外。viewBox 固定宽度、按容器拉伸，线宽不随拉伸变粗。
export function AreaChart({ down, up, height, grid = false }: { down: readonly (number | null)[]; up?: readonly (number | null)[]; height: number; grid?: boolean }) {
  const w = 300;
  const max = Math.max(1, ...down.filter(isNum), ...(up ?? []).filter(isNum));
  const step = down.length > 1 ? w / (down.length - 1) : 0;
  const runs = (series: readonly (number | null)[]) => {
    const out: [number, number][][] = [];
    let run: [number, number][] = [];
    series.forEach((v, i) => {
      if (!isNum(v)) { if (run.length) out.push(run); run = []; return; }
      run.push([i * step, height - 1 - (v / max) * (height - 4)]);
    });
    if (run.length) out.push(run);
    return out.filter((r) => r.length > 1);
  };
  const line = (r: [number, number][]) => r.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const area = (r: [number, number][]) => `${line(r)}L${r[r.length - 1][0].toFixed(1)} ${height}L${r[0][0].toFixed(1)} ${height}Z`;
  const downRuns = runs(down);
  return (
    <svg className="area-chart" viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {grid && [0.25, 0.5, 0.75].map((f) => <line key={f} className="chart-grid" x1="0" x2={w} y1={height * f} y2={height * f} />)}
      {downRuns.map((r, i) => <path key={`a${i}`} className="chart-down-area" d={area(r)} />)}
      {downRuns.map((r, i) => <path key={`l${i}`} className="chart-down" d={line(r)} />)}
      {up && runs(up).map((r, i) => <path key={`u${i}`} className="chart-up" d={line(r)} />)}
    </svg>
  );
}

// 直方图：0–100% 分 10 档，按节点数画柱；70% 起的两档与 90% 起的一档按用量档位上色，与仪表的阈值相同（usageLevel）。
export function Histogram({ values }: { values: readonly number[] }) {
  const bins = Array<number>(10).fill(0);
  for (const v of values) bins[Math.max(0, Math.min(9, Math.floor(v / 10)))]++;
  const max = Math.max(1, ...bins);
  return (
    <svg className="histogram" viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">
      {bins.map((b, i) => {
        const h = b ? Math.max(2, (b / max) * 42) : 1.5;
        return <rect key={i} x={i * 10 + 0.8} y={44 - h} width="8.4" height={h} rx="1" data-empty={b === 0 || undefined} data-level={b ? usageLevel(i * 10 + 5) : undefined} />;
      })}
    </svg>
  );
}

// 水平条：value 是 0–100；level 缺省时用主色。
export function Meter({ value, level }: { value: number; level?: string }) {
  return <span className="meter" aria-hidden="true"><i data-level={level} style={{ width: `${Math.max(0, Math.min(100, value)).toFixed(1)}%` }} /></span>;
}

function isNum(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
