import { useState } from "react";
import { useOutletContext, useSearchParams } from "react-router";
import { CountryBadge } from "../components/CountryBadge";
import { Glyph } from "../components/Glyph";
import type { PublicSnapshot } from "../gen/heron/v1/public_pb";
import { tagOptions, useFacetModes } from "../lib/facets";
import { nodeStatus } from "../lib/status";
import { sameTag, type TagMatch } from "../lib/tags";
import { orderNodes, spanText } from "./attention";
import { useSnapshotFeed } from "./feed";
import { filterPublicNodes, groupByRegion, NO_FILTERS, SEARCH_PARAM, statusCounts, type PublicFilters, type PublicSearch, type StatusFilter } from "./filters";
import { NodeCard } from "./NodeCard";
import { NodeTable } from "./NodeTable";
import { OverviewBand } from "./OverviewBand";
import { PUBLIC_FACET_MODE_KEYS, readPublicView, readTagMatch, writePublicView, writeTagMatch, type View } from "./prefs";
import { useRateHistory, type RateHistory } from "./rateHistory";
import { Toolbar } from "./Toolbar";

// 公开总览按快照的四种状态分支（feed.ts）：首次加载画骨架，首次失败给重试，有数据时画总览；之后的请求失败时数据照常显示，
// 上方加一条说明数据停在多久以前。
export function PublicOverview() {
  const { feed, retry } = useSnapshotFeed();
  const history = useRateHistory(feed.kind === "live" || feed.kind === "stale" ? feed.data : undefined);
  switch (feed.kind) {
    case "loading": return <Loading />;
    case "failed": return <Failed onRetry={retry} />;
    case "live": return <Ready snap={feed.data} history={history} />;
    case "stale": return <Ready snap={feed.data} history={history} staleFor={(feed.failedAt - feed.since) / 1000} />;
  }
}

function Loading() {
  return (
    <section className="public-overview" aria-busy="true">
      <p className="sr-only" role="status">加载中…</p>
      <div className="overview-band skeleton" aria-hidden="true" />
      <div className="cards" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="node-card skeleton" />)}</div>
    </section>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="public-overview">
      <div className="empty-state" role="alert">
        <span className="empty-icon"><Glyph name="wifi-off" size={28} /></span>
        <h1>无法读取节点状态。</h1>
        <p>服务暂时不可用，稍后会自动重试。</p>
        <button type="button" className="button" onClick={onRetry}><Glyph name="refresh-cw" />重试</button>
      </div>
    </section>
  );
}

function Ready({ snap, history, staleFor }: { snap: PublicSnapshot; history: RateHistory; staleFor?: number }) {
  // 搜索词归顶栏（PublicLayout 经 outlet context 给出）；单独挂载（没有顶栏）时从地址取初值、自己持有。
  const outlet = useOutletContext<PublicSearch | undefined>();
  const [params] = useSearchParams();
  const [ownSearch, setOwnSearch] = useState(() => params.get(SEARCH_PARAM) ?? "");
  const search = outlet?.search ?? ownSearch;
  const setSearch = outlet?.setSearch ?? setOwnSearch;
  const [filters, setFilters] = useState<Omit<PublicFilters, "search">>(() => ({ ...NO_FILTERS, tagMatch: readTagMatch() }));
  const chooseTagMatch = (match: TagMatch) => { setFilters((current) => ({ ...current, tagMatch: match })); writeTagMatch(match); };
  const [view, setView] = useState<View>(readPublicView);
  const chooseView = (next: View) => { setView(next); writePublicView(next); };
  const [modes, chooseMode] = useFacetModes(PUBLIC_FACET_MODE_KEYS);
  const all = snap.nodes;
  const now = Number(snap.now);
  // 过期说明在空状态下同样出现：没有节点也可能是旧数据，访客要知道它不是最新的。
  const staleBanner = staleFor !== undefined && (
    <div className="stale-banner" role="status" data-part="stale-banner">
      <Glyph name="triangle-alert" />
      <span>暂时无法更新，显示的是 <b>{spanText(staleFor)}前</b> 的数据。正在重试。</span>
    </div>
  );
  if (all.length === 0) {
    return (
      <section className="public-overview">
        {staleBanner}
        <div className="empty-state"><span className="empty-icon"><Glyph name="server" size={28} /></span><h1>没有公开的节点。</h1></div>
      </section>
    );
  }
  const tags = tagOptions(all, snap.tags);
  // 生效的选择集只取当前快照里仍存在的标签（按折叠比较，换成标签栏上的写法）：被选的标签在轮询后消失时从选择集里移除，
  // 而不是留下一个看不见的过滤条件。地区胶囊对已选地区常驻（Toolbar），不在这里收窄。
  const liveTags = snap.tags.filter((tag) => filters.tags.some((s) => sameTag(s, tag)));
  // 已出租这一档只在快照里有已出租节点时存在；选中它之后节点都不再出租，这一档消失，筛选退回全部。
  const rentedTier = all.some((n) => n.rented);
  const liveStatus = filters.status === "rented" && !rentedTier ? "all" : filters.status;
  if (liveTags.length !== filters.tags.length || liveStatus !== filters.status) setFilters({ ...filters, tags: liveTags, status: liveStatus });
  const effective: PublicFilters = { ...filters, tags: liveTags, status: liveStatus, search };
  const onFilters = (next: PublicFilters) => {
    const { search: nextSearch, ...rest } = next;
    setFilters(rest);
    if (nextSearch !== search) setSearch(nextSearch);
  };
  const nodes = filterPublicNodes(all, effective, now);
  const filtered = effective.search !== "" || effective.regions.length > 0 || effective.tags.length > 0 || effective.status !== "all";
  return (
    <section className="public-overview" aria-label="节点总览">
      {staleBanner}
      <h1 className="sr-only">节点总览</h1>
      <OverviewBand nodes={all} now={now} history={history} regions={effective.regions}
        onStatus={(status: StatusFilter) => onFilters({ ...effective, status })}
        onRegion={(code) => onFilters({ ...effective, regions: effective.regions.length === 1 && effective.regions[0] === code ? [] : [code] })} />
      <div data-part="cards">
        <Toolbar total={nodes.length} filters={effective} onFilters={onFilters} counts={statusCounts(all, effective, now)} rentedTier={rentedTier}
          regionScope={filterPublicNodes(all, { ...effective, regions: [] }, now)} tags={tags} modes={modes} onMode={chooseMode} onTagMatch={chooseTagMatch}
          view={view} onView={chooseView} />
        {nodes.length === 0 ? (
          <div className="no-match">
            <p>没有符合筛选条件的节点。</p>
            <button type="button" className="button" onClick={() => onFilters({ ...NO_FILTERS, tagMatch: effective.tagMatch })}>清除筛选</button>
          </div>
        ) : view === "list" ? (
          <NodeTable nodes={orderNodes(nodes, now)} now={now} history={history} />
        ) : filtered ? (
          <div className="cards">{orderNodes(nodes, now).map((n) => <NodeCard key={String(n.id)} node={n} now={now} rates={history.nodes.get(n.id)} grouped={false} />)}</div>
        ) : (
          groupByRegion(nodes).map((g) => {
            const online = g.nodes.filter((n) => nodeStatus(n) === "online").length;
            const offline = g.nodes.filter((n) => nodeStatus(n) === "offline").length;
            return (
              <section key={g.key} className="region" aria-labelledby={`region-${g.key || "unknown"}`}>
                <h2 className="region-head" id={`region-${g.key || "unknown"}`}>
                  <CountryBadge code={g.key} />{g.name}
                  <span className="n">{online} / {g.nodes.length} 在线</span>
                  {offline > 0 && <span className="region-offline">{offline} 台离线</span>}
                </h2>
                <div className="cards">{orderNodes(g.nodes, now).map((n) => <NodeCard key={String(n.id)} node={n} now={now} rates={history.nodes.get(n.id)} grouped />)}</div>
              </section>
            );
          })
        )}
      </div>
    </section>
  );
}
