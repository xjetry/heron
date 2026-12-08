import { Glyph } from "../components/Glyph";
import { bytes, percent } from "../lib/format";
import { usageLevel } from "../lib/status";

// 公开总览的几种图形：用量条、带读数的用量行、速率、面积图。都是静态 SVG / 元素，不做动画；颜色只经 data-level、data-dir
// 与 CSS token，不在这里写颜色值（站点自定义 CSS 也按这些属性覆盖）。可访问名称由调用方或这里的 sr-only 文字给出。

// 「3.5 MiB」拆成数值与单位：单位小一号、次级颜色。没有空格的（「–」）整串当数值。
function split(text: string): [string, string] {
  const i = text.lastIndexOf(" ");
  return i < 0 ? [text, ""] : [text.slice(0, i), text.slice(i + 1)];
}

export function Quantity({ text, className }: { text: string; className?: string }) {
  const [value, unit] = split(text);
  return <span className={className}>{value}{unit && <small>{unit}</small>}</span>;
}

// 速率：方向箭头（下行蓝、上行橙，不随主色）加数值。读屏读出「下行 3.5 MiB/s」。
// 数值与单位各占一个定宽盒（.flow-n 右对齐、.flow-unit 左对齐），读数变化时两侧内容不跟着左右移动。
export function Flow({ dir, bps, large = false }: { dir: "down" | "up"; bps: number | bigint | undefined; large?: boolean }) {
  const [value, unit] = bps === undefined ? ["–", ""] : split(bytes(bps));
  return (
    <span className="flow" data-dir={dir} data-size={large ? "large" : undefined}>
      <span className="flow-icon"><Glyph name={dir === "down" ? "arrow-down" : "arrow-up"} size={12} /></span>
      <span className="sr-only">{dir === "down" ? "下行" : "上行"} </span>
      <span className="flow-value"><span className="flow-n">{value}</span>{unit && <span className="flow-unit">{unit}/s</span>}</span>
    </span>
  );
}

// 水平条：value 是 0–100；level 缺省时用主色。value 缺失时只画轨道。
export function Meter({ value, level }: { value: number | undefined; level?: string }) {
  return (
    <span className="meter" aria-hidden="true">
      {value !== undefined && <i data-level={level} style={{ width: `${Math.max(0, Math.min(100, value)).toFixed(1)}%` }} />}
    </span>
  );
}

// 用量行：标签、可选的补充读数（负载、已用 / 总量）、百分比，下面一条用量条。live 为 false 时（离线等）百分比写破折号、
// 条只剩轨道，补充读数照常写（核数、内存总量这类不随在线变化的事实）。整行一个可访问名称。
export function MeterRow({ label, value, detail, live = true }: { label: string; value: number | undefined; detail?: string; live?: boolean }) {
  const shown = live ? value : undefined;
  const level = shown === undefined ? undefined : usageLevel(shown);
  const tone = level === "neutral" ? undefined : level;
  return (
    <div className="meter-row" role="img" aria-label={`${label} ${shown === undefined ? "无读数" : percent(shown)}${detail ? `，${detail}` : ""}`}>
      <div className="meter-row-head" aria-hidden="true">
        <span className="meter-row-label">{label}</span>
        {detail && <span className="meter-row-detail">{detail}</span>}
        <span className="meter-row-value" data-level={tone} data-empty={shown === undefined || undefined}>{shown === undefined ? "–" : percent(shown)}</span>
      </div>
      <Meter value={shown} level={tone} />
    </div>
  );
}

// 面积图：down 画成填充面积加实线，up（可选）画成实线；两条线按流量方向着色。null 是无读数，线在这里断开；纵轴按两组的
// 最大值归一，没有刻度，读数由调用方写在图外。viewBox 固定宽度、按容器拉伸，线宽不随拉伸变粗。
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

function isNum(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
