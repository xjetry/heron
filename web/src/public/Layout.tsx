import { create } from "@bufbuild/protobuf";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Outlet, useMatch, useSearchParams } from "react-router";
import { errorBanner } from "../api/queryGate";
import { PublicSiteSchema } from "../gen/heron/v1/public_pb";
import { applySite, DEFAULT_TITLE, useSite } from "./site";
import { HeronMark } from "../components/HeronMark";
import { PUBLIC_SCHEME_KEY, readSchemeChoice, writeSchemeChoice } from "../lib/scheme";
import { POLL_MS } from "../lib/poll";
import { GitHubLink } from "../components/GitHubLink";
import { ThemeToggle } from "../components/ThemeToggle";
import { Glyph } from "../components/Glyph";
import { SEARCH_KEYSHORTCUTS, useSearchShortcut } from "../lib/useSearchShortcut";
import { useLiveState, type LiveState } from "./feed";
import { SEARCH_PARAM, type PublicSearch } from "./filters";

// 外观只在页面加载时取（取法见 useSite）。GetSite 没有轮询，queryDefaults 的聚焦策略对它返回 false；只有轮询查询
// 才在回前台时立即补取。
//
// 没取到站点设置（加载中、失败或被限流）与设置全部为空是同一个状态：文档标题与页头都按内置外观，从同一份值得出。
// PublicLayout 只装配站点外观与导航：顶栏是站点标识、实时指示、搜索（只在总览）、明暗切换、仓库链接和登录入口，
// 没有告警铃铛或手动刷新。实时节点数据由子路由按公开快照读取，移动端只改变排布，不增加管理端字段来源。
export function PublicLayout() {
  const site = useSite();
  // 访客选择由 forcedTheme 优先于站点设置合成；存储不可用时仍由组件状态驱动当前页面。
  const [choice, setChoice] = useState(() => readSchemeChoice(PUBLIC_SCHEME_KEY));
  useEffect(() => applySite(site.data ?? create(PublicSiteSchema), choice), [site.data, choice]);
  const overview = useMatch({ path: "/", end: true }) !== null;
  const live = useLiveState();
  // 搜索词由这里持有、经 outlet context 交给总览：输入框的值不能直接取地址，地址的更新晚于按键，快速输入会丢字。
  // 地址的 ?q= 只是它在总览上的副本（刷新与分享链接保留），从节点页回到总览时重新写上。
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(() => params.get(SEARCH_PARAM) ?? "");
  useEffect(() => {
    if (!overview) return;
    setParams((current) => {
      if ((current.get(SEARCH_PARAM) ?? "") === search) return current;
      const next = new URLSearchParams(current);
      if (search === "") next.delete(SEARCH_PARAM);
      else next.set(SEARCH_PARAM, search);
      return next;
    }, { replace: true });
  }, [overview, search, setParams]);
  const outlet: PublicSearch = { search, setSearch };
  return (
    <div className="layout public-layout">
      <header className="public-header" data-part="header">
        <Link to="/" className="brand" data-part="brand">
          {site.data?.logo ? <img src={site.data.logo} alt="" className="logo" /> : <HeronMark />}
          <span>{site.data?.title || DEFAULT_TITLE}</span>
        </Link>
        <Live state={live} />
        <div className="public-tools">
          {overview && <SearchBox value={search} onChange={setSearch} />}
          <ThemeToggle choice={choice} onChange={(next) => { writeSchemeChoice(PUBLIC_SCHEME_KEY, next); setChoice(next); }} />
          <GitHubLink />
          {/* 面板是另一个前端入口，用普通链接整页跳转；只接受 hub 给出的面板路径。窄屏只留图标，文字仍是可访问名称。 */}
          {site.data?.adminPath && <a href={site.data.adminPath} className="public-login"><Glyph name="log-in" /><span>登录</span></a>}
        </div>
      </header>
      <main className="main">
        {errorBanner(site.error)}
        <Outlet context={outlet} />
      </main>
    </div>
  );
}

// 实时指示只观察快照查询（feed.ts 的 useLiveState）：正常时写轮询间隔，首次加载写正在连接，请求失败写正在重试。
const LIVE_TEXT: Record<LiveState, string> = { live: `实时 · 每 ${POLL_MS / 1000} 秒`, connecting: "正在连接", failing: "更新失败 · 正在重试" };

function Live({ state }: { state: LiveState }) {
  return <span className="live" data-part="live" data-state={state}><i aria-hidden="true" />{LIVE_TEXT[state]}</span>;
}

// / 与 ⌘K 聚焦并选中已有内容。
function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  useSearchShortcut(useCallback(() => { input.current?.focus(); input.current?.select(); }, []));
  return (
    <label className="search" data-part="search">
      <Glyph name="search" />
      <input ref={input} type="search" aria-label="搜索节点" aria-keyshortcuts={SEARCH_KEYSHORTCUTS} placeholder="搜索名称、标签" autoComplete="off" value={value}
        onChange={(event) => onChange(event.target.value)} />
      <kbd aria-hidden="true">/</kbd>
    </label>
  );
}

export function NotFound() {
  return <p className="muted">页面不存在。<Link to="/">返回总览</Link></p>;
}
