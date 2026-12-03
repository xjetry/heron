import { FacetFilters } from "../components/Facet";
import { Glyph } from "../components/Glyph";
import type { PublicNode } from "../gen/heron/v1/public_pb";
import { regionName, type Facet, type FacetMode, type FacetOption } from "../lib/facets";
import { nodeStatus } from "../lib/status";
import type { TagMatch } from "../lib/tags";
import { STATUS_FILTERS, toggleRegion, type PublicFilters, type StatusFilter } from "./filters";
import type { View } from "./prefs";

// 工具栏：第一行是标题与筛选后的台数、节点状态（全部、需处理、离线，有已出租节点时多一档已出租）、标签筛选（有标签时）与视图切换，
// 第二行是地区胶囊。各档状态的计数按搜索、地区与标签之后的范围算（filters.ts 的 statusCounts）；地区胶囊的计数按
// 搜索、标签与状态之后的范围算，不看地区本身，访客先看到每个地区有多少台再选。
export function Toolbar({ total, filters, onFilters, counts, rentedTier, regionScope, tags, modes, onMode, onTagMatch, view, onView }: {
  total: number; filters: PublicFilters; onFilters: (next: PublicFilters) => void;
  counts: Readonly<Record<StatusFilter, number>>; rentedTier: boolean;
  regionScope: readonly PublicNode[]; tags: readonly FacetOption[];
  modes: Readonly<Record<Facet, FacetMode>>; onMode: (facet: Facet, mode: FacetMode) => void; onTagMatch: (match: TagMatch) => void;
  view: View; onView: (view: View) => void;
}) {
  return (
    <div className="toolbar" data-part="toolbar">
      <h2 className="toolbar-title">全部节点<span className="count">{total}</span></h2>
      {/* 计数写进可访问名称：读屏读到的是「离线 3」而不是拆开的两段。 */}
      <div className="seg" role="group" aria-label="节点状态">
        {STATUS_FILTERS.filter(({ value }) => value !== "rented" || rentedTier).map(({ value, label }) => (
          <button key={value} type="button" aria-pressed={filters.status === value} aria-label={`${label} ${counts[value]}`} onClick={() => onFilters({ ...filters, status: value })}>
            {label}<span className="n">{counts[value]}</span>
          </button>
        ))}
      </div>
      {tags.length > 0 && (
        <div className="toolbar-facets">
          <FacetFilters modes={modes} onMode={onMode}
            tags={{ options: tags, selected: filters.tags, onChange: (next) => onFilters({ ...filters, tags: next }), match: filters.tagMatch, onMatch: onTagMatch }} />
        </div>
      )}
      <div className="seg seg-icon" role="group" aria-label="视图">
        <button type="button" aria-pressed={view === "cards"} title="卡片" onClick={() => onView("cards")}><Glyph name="layout-grid" /><span className="seg-label">卡片</span></button>
        <button type="button" aria-pressed={view === "list"} title="列表" onClick={() => onView("list")}><Glyph name="list" /><span className="seg-label">列表</span></button>
      </div>
      <RegionChips filters={filters} onFilters={onFilters} scope={regionScope} />
    </div>
  );
}

// 地区胶囊逐个翻转，多选取并集；「全部地区」清空选择。没选「离线」时，地区里有离线节点就在胶囊上写出离线台数。
function RegionChips({ filters, onFilters, scope }: { filters: PublicFilters; onFilters: (next: PublicFilters) => void; scope: readonly PublicNode[] }) {
  const regions = new Map<string, { total: number; offline: number }>();
  for (const n of scope) {
    const r = regions.get(n.country) ?? { total: 0, offline: 0 };
    r.total++;
    if (nodeStatus(n) === "offline") r.offline++;
    regions.set(n.country, r);
  }
  // 已选但当前范围里没有节点的地区仍要出现，否则选中的条件看不见、也取消不了。
  for (const code of filters.regions) if (!regions.has(code)) regions.set(code, { total: 0, offline: 0 });
  const order = [...regions.entries()].sort(([a, x], [b, y]) => (a === "") !== (b === "") ? (a === "" ? 1 : -1) : y.total - x.total || a.localeCompare(b));
  return (
    <div className="chips" role="group" aria-label="地区">
      <button type="button" className="chip" aria-pressed={filters.regions.length === 0} aria-label={`全部地区 ${scope.length}`} onClick={() => onFilters({ ...filters, regions: [] })}>
        <Glyph name="earth" />全部地区<span className="n">{scope.length}</span>
      </button>
      {order.map(([code, r]) => {
        const offline = r.offline > 0 && filters.status !== "offline";
        return (
          <button key={code} type="button" className="chip" aria-pressed={filters.regions.includes(code)}
            aria-label={`${regionName(code)} ${r.total}${offline ? `，${r.offline} 离线` : ""}`} onClick={() => onFilters({ ...filters, regions: toggleRegion(filters.regions, code) })}>
            {regionName(code)}<span className="n">{r.total}</span>{offline && <span className="chip-offline">{r.offline} 离线</span>}
          </button>
        );
      })}
    </div>
  );
}
