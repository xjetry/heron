import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Icon } from "./Icon";
import { keepInViewport } from "./Select";

export type ColorSwatch = { value: string; label: string };

// 预设主色：每个色值在浅色表面（--card #fbfaf8）上与文字对比不低于 4.5:1，在深色表面（#1b1b19）上不低于 3:1，
// 用作链接、选中描边与焦点环时两种明暗都可读。色值是可选的数据，不是界面配色；界面只经 --accent 取用选中的那个。
// 不含红、琥珀、绿：这三种色相留给离线、注意、在线的状态含义。
export const ACCENT_SWATCHES: readonly ColorSwatch[] = [
  { value: "#386ca0", label: "蓝" },
  { value: "#2f7591", label: "海蓝" },
  { value: "#2e7d6b", label: "青绿" },
  { value: "#5464bd", label: "靛蓝" },
  { value: "#7a5cb5", label: "紫" },
  { value: "#94508a", label: "梅紫" },
  { value: "#ad4870", label: "玫红" },
  { value: "#6d6962", label: "石墨" },
];

const COLUMNS = 4;
const GRID_STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS };

// #rgb / #rrggbb（# 可省）→ 小写 #rrggbb；其它写法返回 null。
export function normalizeHex(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return `#${hex.toLowerCase()}`;
}

const swatchStyle = (color: string): CSSProperties => ({ "--swatch": color } as CSSProperties);

// 自绘取色：触发按钮沿用自绘下拉（Select）的外观，色块在值之前；展开的浮层是一组预设色块与一个十六进制输入框，
// 不用原生 input[type=color] 的系统取色器（外观随平台与浏览器变）。
// value 为空时显示 fallback（例如内置主色），但不把它当作已选：只有选中的颜色与显示的颜色不同时才调用 onChange，
// 打开又原样关上、或点了与显示值相同的色块，都不会把兜底色写成设置。
// 给出 caption 时是表单字段，分工与 Select 相同：caption 是可见标题，label 只作读屏名。
// 键盘：方向键在色块间按网格移动，Enter / 空格选中并收起；十六进制输入框里 Enter 应用（不提交外层表单）；
// Esc 收起这一层、焦点回到触发按钮，不连带关闭所在的抽屉或弹窗；Tab 移出浮层或点外面都只收起。
export function ColorPicker({ label, caption, value, fallback = "", onChange, swatches = ACCENT_SWATCHES, disabled = false }: {
  label: string;
  caption?: string;
  value: string;
  fallback?: string;
  onChange: (next: string) => void;
  swatches?: readonly ColorSwatch[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState("");
  const [hexInvalid, setHexInvalid] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const popupId = useId();
  const errorId = useId();
  const shown = normalizeHex(value) ?? normalizeHex(fallback) ?? "";
  // 展开中变为不可用：渲染时就收起（按 prop 调整 state），不等 effect 再渲染一遍。
  if (disabled && open) setOpen(false);
  useEffect(() => {
    if (!open) return;
    keepInViewport(popup.current);
    const buttons = grid.current;
    (buttons?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? buttons?.querySelector<HTMLElement>("button"))?.focus();
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const toggle = () => {
    if (!open) { setHex(shown); setHexInvalid(false); }
    setOpen(!open);
  };
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const choose = (next: string) => {
    close();
    if (next !== shown) onChange(next);
  };
  const applyHex = () => {
    const next = normalizeHex(hex);
    if (next === null) { setHexInvalid(true); return; }
    choose(next);
  };
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(grid.current?.querySelectorAll<HTMLElement>("button") ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const step: number | undefined = GRID_STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      items[Math.min(Math.max(at + step, 0), items.length - 1)]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    }
  };
  return (
    <div ref={root} className={caption === undefined ? "select color-picker" : "select select-field color-picker"}
      onKeyDown={(event) => { if (open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }}
      onBlur={(event) => { if (open && event.relatedTarget !== null && !root.current?.contains(event.relatedTarget)) setOpen(false); }}>
      {caption !== undefined && <span className="field-caption" aria-hidden="true">{caption}</span>}
      <button ref={trigger} type="button" className="select-trigger" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined}
        disabled={disabled} onClick={toggle}>
        <span className={caption === undefined ? "select-label" : "sr-only"}>{label}</span>{" "}
        <span className="color-chip" style={shown ? swatchStyle(shown) : undefined} aria-hidden="true" />
        <span className="select-value num">{shown}</span>
        <Icon name="chevronDown" className="select-caret" width={14} height={14} />
      </button>
      {open && (
        <div ref={popup} id={popupId} role="dialog" aria-label={label} className="color-popup">
          <div ref={grid} role="group" aria-label="预设颜色" className="color-swatches" onKeyDown={onGridKey}>
            {swatches.map((swatch) => {
              const color = normalizeHex(swatch.value) ?? swatch.value;
              return (
                <button key={color} type="button" className="color-swatch" style={swatchStyle(color)} aria-pressed={color === shown}
                  aria-label={`${swatch.label} ${color}`} title={`${swatch.label} ${color}`} onClick={() => choose(color)}>
                  <Icon name="check" width={14} height={14} />
                </button>
              );
            })}
          </div>
          <div className="color-hex">
            <input className="num" aria-label={`${label} 十六进制`} placeholder="#rrggbb" value={hex} spellCheck={false} autoComplete="off"
              maxLength={7} aria-invalid={hexInvalid || undefined} aria-describedby={hexInvalid ? errorId : undefined}
              onChange={(event) => { setHex(event.target.value); setHexInvalid(false); }}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyHex(); } }} />
            <button type="button" onClick={applyHex}>应用</button>
          </div>
          {hexInvalid && <small id={errorId} className="error">请输入 #rrggbb 形式的颜色</small>}
        </div>
      )}
    </div>
  );
}
