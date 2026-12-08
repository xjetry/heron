// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
const token = (name: string): string | undefined => new RegExp(`${name}:\\s*([^;]+);`).exec(root)?.[1].trim();

// 运行时 token 由 styles.css 定义；这张表独立核对设计规范，避免色值漂移。
it.each([
  ["--bg", "light-dark(#f4f3ef, #141413)"],
  ["--card", "light-dark(#fbfaf8, #1b1b19)"],
  ["--surface", "var(--card)"],
  ["--surface-2", "light-dark(#efede8, #252522)"],
  ["--fg", "light-dark(#1f1e1c, #ecebe6)"],
  ["--ink", "var(--fg)"],
  ["--muted", "light-dark(#55524c, #b3afa6)"],
  ["--ink-3", "light-dark(#6d6962, #928e86)"],
  ["--line", "light-dark(rgba(31, 30, 28, 0.085), rgba(255, 252, 245, 0.075))"],
  ["--line-2", "light-dark(rgba(31, 30, 28, 0.15), rgba(255, 252, 245, 0.14))"],
  ["--track", "light-dark(rgba(31, 30, 28, 0.075), rgba(255, 252, 245, 0.085))"],
  ["--bar", "light-dark(#2b2a27, #e6e4dd)"],
  ["--accent", "light-dark(#386ca0, #8ab4e0)"],
  ["--flow-down", "light-dark(#386ca0, #8ab4e0)"],
  ["--flow-up", "light-dark(#ae4a1e, #ee9566)"],
  ["--rx", "var(--flow-down)"],
  ["--tx", "var(--flow-up)"],
  ["--status-online", "light-dark(#3d763a, #7dba76)"],
  ["--status-attention", "light-dark(#945d10, #e0ac52)"],
  ["--status-offline", "light-dark(#be4129, #ec7a62)"],
  ["--status-never", "light-dark(#6d6962, #928e86)"],
  ["--status-maintenance", "light-dark(#6b52a8, #b39be8)"],
  ["--status-rented", "light-dark(#6d6962, #928e86)"],
  ["--ok", "var(--status-online)"],
  ["--bad", "var(--status-offline)"],
  ["--warn", "var(--status-attention)"],
  ["--ease", "cubic-bezier(0.3, 0.7, 0.2, 1)"],
])("%s = %s", (name, value) => {
  expect(token(name)).toBe(value);
});

// 圆角按部件分档；改档位要同步这张表。
it.each([
  ["--radius-kbd", "4px"],
  ["--radius-tag", "5px"],
  ["--radius-option", "6px"],
  ["--radius-sm", "7px"],
  ["--radius-control", "8px"],
  ["--radius-segmented", "9px"],
  ["--radius-popup", "10px"],
  ["--radius-card", "14px"],
  ["--radius-pill", "999px"],
])("%s = %s", (name, value) => {
  expect(token(name)).toBe(value);
});

// 阴影四档都在 :root 定义；旧名 --elev-1 / --elev-2 / --shadow-float 指向新档位，站点自定义 CSS 里的引用继续生效。
it("阴影四档齐全，旧阴影名指向新档位", () => {
  for (const name of ["--shadow-thumb", "--shadow-knob", "--shadow-card", "--shadow-pop"]) expect(token(name), name).toBeDefined();
  expect(token("--elev-1")).toBe("var(--shadow-card)");
  expect(token("--elev-2")).toBe("var(--shadow-pop)");
  expect(token("--shadow-float")).toBe("var(--shadow-pop)");
});

// 样式表里的圆角一律取 token；只有状态点的方点、勾选框的半选横杠这类图形细节例外。
it("styles.css 不写死控件与表面的圆角", () => {
  const literal = [...css.matchAll(/border-radius:\s*([^;}]+)/g)].map((m) => m[1].trim()).filter((v) => /\d+px/.test(v));
  expect(literal.every((v) => v === "1px" || v === "2px"), literal.join("、")).toBe(true);
});

// 已废弃的顶栏 .nav 不再有样式；面板导航用 .panel-nav。
it("不再有旧顶栏 .nav 的样式", () => {
  expect(css).not.toMatch(/(^|[\s,}])\.nav[\s.{,:]/m);
});

// 浏览器默认外观：勾选 / 单选自绘、搜索框清除钮与密码框显示钮隐藏、自动填充不铺系统底色、减少动态效果时关掉过渡。
it("共享样式清掉浏览器默认外观", () => {
  expect(css).toMatch(/input:is\(\[type="checkbox"\], \[type="radio"\]\):not\(\.switch, \.switch-field input\) \{[^}]*appearance: none/);
  expect(css).toMatch(/::-webkit-search-cancel-button/);
  expect(css).toMatch(/input::-ms-reveal, input::-ms-clear \{ display: none; \}/);
  expect(css).toMatch(/:-webkit-autofill/);
  expect(css).toMatch(/::-webkit-scrollbar-thumb/);
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{[^}]*transition-duration/);
});

// vite.config.ts 用同一个正则读内置浅色主色；测试约束构建所依赖的声明格式。
it("--accent 保持 vite.config 能读出的写法", () => {
  expect(/--accent:\s*light-dark\(\s*(#[0-9a-fA-F]{6})\s*,/.exec(css)?.[1]).toBe("#386ca0");
});

// 流量方向色与主色同值也不能引用主色：站点改主色时下行方向色不跟着变。
it("流量方向色不引用 --accent", () => {
  expect(token("--flow-down")).not.toMatch(/--accent/);
  expect(token("--flow-up")).not.toMatch(/--accent/);
});

// site.ts 可替换主色；状态色与流量方向色不引用主色，避免站点设置改变状态含义。
it("状态色与流量方向色都是字面量", () => {
  for (const name of ["status-online", "status-attention", "status-offline", "status-never", "status-maintenance", "status-rented", "flow-down", "flow-up"]) {
    expect(token(`--${name}`)).toMatch(/^light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\)$/);
  }
});

// 徽章与状态点只经 --status 取色；漏了映射时已出租会落到状态点的从未上报兜底色。
it("已出租徽章与状态点映射到 --status-rented", () => {
  expect(css).toMatch(/\.status-badge\.is-rented, \.status-dot\[data-status="rented"\] \{ --status: var\(--status-rented\); \}/);
});

it("公开总览的状态构成条与状态计数的已出租取 --status-rented", () => {
  const publicCss = readFileSync(new URL("./public/public.css", import.meta.url), "utf8");
  expect(publicCss).toMatch(/\.stack > i\[data-status="rented"\] \{ background: var\(--status-rented\); \}/);
});

it("字体栈以内嵌的 Inter / JetBrains Mono 开头，样式表本身不声明或引用远程字体", () => {
  expect(token("--font-ui")).toMatch(/^"Inter Variable",/);
  expect(token("--font-mono")).toMatch(/^"JetBrains Mono Variable",/);
  expect(css).not.toMatch(/@font-face|@import|fonts\.googleapis/);
  expect(css).toMatch(/\.num\s*\{[^}]*font-family:\s*var\(--font-mono\)[^}]*font-variant-numeric:\s*tabular-nums/);
});
