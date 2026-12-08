import { fireEvent, screen, within } from "@testing-library/react";

// 自绘下拉（components/Select）的测试辅助：触发按钮的可访问名是「label 当前值」，浮层 listbox 的名字就是 label。
type Scope = Pick<typeof screen, "getByRole" | "queryByRole" | "findByRole">;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// label 精确匹配触发按钮名的首段（后面跟空格与当前值，或没有当前值时到结尾）。
export const selectTrigger = (label: string, scope: Scope = screen): HTMLElement =>
  scope.getByRole("button", { name: new RegExp(`^${escape(label)}(?: |$)`) });

// 触发按钮上显示的当前值（不含 label）。
export const selectValue = (label: string, scope: Scope = screen): string =>
  (selectTrigger(label, scope).textContent ?? "").replace(label, "").trim();

// 展开下拉并点选名为 option 的项；option 是字符串时整名精确匹配。
export function chooseOption(label: string, option: string | RegExp, scope: Scope = screen) {
  fireEvent.click(selectTrigger(label, scope));
  fireEvent.click(within(screen.getByRole("listbox", { name: label })).getByRole("option", { name: option }));
}

// 展开下拉，返回当前的选项（读选项文本、选中与禁用状态时用）；用完需要自己收起（Esc）或点选。
export function openSelect(label: string, scope: Scope = screen): HTMLElement {
  fireEvent.click(selectTrigger(label, scope));
  return screen.getByRole("listbox", { name: label });
}
