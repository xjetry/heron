/*
 * Admin prototype, revision 3 (design language from designs/system).
 * Prototype-only; production must not import it. Nothing is sent or saved: every
 * action changes in-memory fixture data and is lost on reload.
 *
 * Routes (hash):  #/  #/nodes  #/appearance  #/login
 * ?data=demo|worst|calm   ?state=ready|loading|empty|error|stale   ?theme=light|dark|system
 * ?open=editor|menu|nav|search|select   opens one overlay for review captures
 */
(function (doc, win) {
  "use strict";

  var $ = function (id) { return doc.getElementById(id); };
  var NOW = Date.UTC(2026, 11, 2, 22, 0);
  var BOUND_AGENT = "1.4.0";
  var nodes = [];
  var params = {};
  var ui = { q: "", status: "", region: "", tag: "", expiring: false, lagging: false, sortExpiry: false, selected: {}, menuFor: null, armed: false, saved: false };

  // Formatting -----------------------------------------------------------------
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }
  function bytes(n) {
    if (n === null || n === undefined) return "–";
    var u = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 || n >= 100 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, "")) + " " + u[i];
  }
  function pct(v) { return v === null || v === undefined ? "–" : (v >= 10 ? Math.round(v) : v.toFixed(1)) + "%"; }
  function dur(sec) {
    if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + " 分钟";
    if (sec < 86400) return Math.round(sec / 3600) + " 小时";
    return Math.round(sec / 86400) + " 天";
  }
  function ago(sec) { return sec < 10 ? "刚刚" : sec < 60 ? sec + " 秒前" : dur(sec) + "前"; }
  function uptime(sec) {
    if (!sec) return null;
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600);
    return d ? d + " 天" : h + " 小时";
  }
  function day(offsetDays) { var d = new Date(NOW + offsetDays * 86400000); return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0"); }
  function icon(name, cls) { return '<svg class="ic' + (cls ? " " + cls : "") + '" aria-hidden="true"><use href="icons/sprite.svg#' + name + '"/></svg>'; }
  function memPct(n) { return n.memUsed === null ? null : n.memUsed / n.memTotal * 100; }
  function lv(v) { return v === null || v === undefined ? "" : v > 90 ? "bad" : v >= 70 ? "warn" : ""; }
  function meter(v) {
    if (v === null || v === undefined) return '<span class="meter meter--na"><i></i></span>';
    return '<span class="meter"><i' + (lv(v) ? ' data-lv="' + lv(v) + '"' : "") + ' style="width:' + Math.min(100, v).toFixed(1) + '%"></i></span>';
  }
  function mcell(v, label) { return v === null || v === undefined ? '<span class="na">–</span>' : '<div class="mcell" role="img" aria-label="' + label + " " + pct(v) + '">' + meter(v) + '<span class="' + (lv(v) ? "lv-" + lv(v) : "") + '">' + pct(v) + "</span></div>"; }
  function flow(dir, n) {
    var s = bytes(n), i = s.lastIndexOf(" ");
    return '<span class="flow flow--' + dir + '"><span class="flow__i">' + icon(dir === "down" ? "arrow-down" : "arrow-up", "ic--sm") + '</span><span class="visually-hidden">' + (dir === "down" ? "下行" : "上行") + ' </span><span class="flow__v">' + s.slice(0, i) + '<span class="flow__u">' + s.slice(i + 1) + "/s</span></span></span>";
  }
  var STATE = { online: "在线", offline: "离线", never: "从未上报", maintenance: "维护中", rented: "已出租" };
  function state(n) { return '<span class="state" data-s="' + n.status + '"><span class="dot" data-s="' + n.status + '" aria-hidden="true"></span>' + STATE[n.status] + "</span>"; }
  function withId(n) { return n.name + " #" + n.id; }
  var CYCLES = ["月", "季", "半年", "年", "两年", "三年", "五年"];

  // Admin-only fields, derived from the public fixtures so every review sees the same values.
  // Addresses use the documentation ranges (RFC 5737, RFC 3849) only.
  function enrich(list) {
    return list.map(function (n) {
      if (n.admin) return n;
      var i = n.id;
      n.admin = {
        ipv4: n.ipv4 ? (i < 255 ? "192.0.2." + i : "198.51.100." + (i - 254)) : "",
        ipv6: n.ipv6 ? "2001:db8::" + i.toString(16) : "",
        agent: i % 23 === 0 ? "1.3.2" : BOUND_AGENT,
        public: i % 9 !== 0,
        note: i % 5 === 0 ? "测试机" : "",
        publicRemark: "",
        load5: n.load === null ? null : +(n.load * 0.9).toFixed(2),
        load15: n.load === null ? null : +(n.load * 0.8).toFixed(2)
      };
      return n;
    });
  }
  function lagging(n) { return n.admin.agent !== BOUND_AGENT && n.status !== "rented"; }
  function expiring(n) { return n.status !== "rented" && n.expires !== null && n.expires <= 15; }
  function regionsOf(list) {
    var seen = {}, out = [];
    list.forEach(function (n) { if (!seen[n.region]) { seen[n.region] = 1; out.push({ code: n.region, name: n.regionName }); } });
    return out;
  }
  function tagsOf(list) {
    var seen = {};
    list.forEach(function (n) { n.tags.forEach(function (t) { seen[t] = (seen[t] || 0) + 1; }); });
    return Object.keys(seen).sort();
  }

  // Navigation -------------------------------------------------------------------
  var NAV = [
    { label: "监控", items: [["#/", "总览", "layout-dashboard"], ["#/nodes", "节点", "server"], ["#/renewals", "续费日历", "calendar"], ["#/register", "批量添加节点", "circle-plus"], ["#/probes", "探测任务", "radar"]] },
    { label: "告警", items: [["#/alerts", "告警规则", "bell"], ["#/events", "告警事件", "history"], ["#/silences", "维护静默", "bell-off"], ["#/channels", "通知渠道", "send"]] },
    { label: "系统", items: [["#/appearance", "外观", "palette"], ["#/themes", "主题", "layers"], ["#/storage", "存储", "database"], ["#/updates", "在线更新", "download"], ["#/security", "安全", "shield"], ["#/tokens", "API token", "key"], ["#/operations", "操作记录", "scroll-text"]] }
  ];
  function route() { var h = win.location.hash || "#/"; return h.split("?")[0]; }
  function navHtml() {
    var r = route();
    return NAV.map(function (g) {
      return '<div class="sidenav__g"><p>' + g.label + "</p>" + g.items.map(function (it) {
        return '<a href="' + it[0] + '"' + (r === it[0] ? ' aria-current="page"' : "") + ">" + icon(it[2]) + "<span>" + it[1] + "</span></a>";
      }).join("") + "</div>";
    }).join("");
  }
  function title() {
    var r = route(), t = "工作台";
    NAV.forEach(function (g) { g.items.forEach(function (it) { if (it[0] === r) t = it[1]; }); });
    return t;
  }

  // Overview ----------------------------------------------------------------------
  function readingsTable(list) {
    return '<div class="tbl surface"><div class="table-wrap" role="region" aria-label="节点实时读数" tabindex="0"><table class="table"><thead><tr>' +
      '<th>节点</th><th style="width:120px">CPU</th><th style="width:120px">内存</th><th style="width:120px">磁盘</th><th style="width:140px">负载</th><th style="width:128px">网络</th><th style="width:150px">本周期</th><th style="width:88px">运行时长</th><th style="width:96px">最近上报</th></tr></thead><tbody>' +
      list.map(function (n) {
        var live = n.status === "online";
        var load = n.load === null || !live ? '<span class="na">–</span>' : n.load.toFixed(2) + " / " + n.admin.load5.toFixed(2) + " / " + n.admin.load15.toFixed(2);
        return '<tr data-id="' + n.id + '"><td class="c-name" data-l="节点"><div class="nm"><span class="cc">' + n.region + '</span><div class="nm-wrap"><a href="#/nodes" aria-label="' + esc(withId(n)) + '">' + esc(n.name) + "</a>" + (live ? "" : '<span class="sub">' + state(n) + "</span>") + "</div></div></td>" +
          '<td data-l="CPU">' + mcell(live ? n.cpu : null, "CPU") + '</td><td data-l="内存">' + mcell(live ? memPct(n) : null, "内存") + '</td><td data-l="磁盘">' + mcell(live ? n.disk : null, "磁盘") + "</td>" +
          '<td data-l="负载" class="c-hide-m">' + load + '</td><td data-l="网络" class="c-hide-m">' + (live ? '<div class="flows">' + flow("down", n.rx) + flow("up", n.tx) + "</div>" : '<span class="na">–</span>') + "</td>" +
          '<td data-l="本周期">' + bytes(n.period) + (n.quota ? ' <span class="na">/ ' + bytes(n.quota) + "</span>" : "") + '</td><td data-l="运行时长" class="c-hide-m">' + (live && uptime(n.uptime) ? uptime(n.uptime) : '<span class="na">–</span>') + "</td>" +
          '<td data-l="最近上报" class="na">' + (n.status === "never" ? "从未上报" : ago(n.seenAgo)) + "</td></tr>";
      }).join("") + "</tbody></table></div></div>";
  }
  function overview() {
    var online = nodes.filter(function (n) { return n.status === "online"; }).length;
    var off = nodes.filter(function (n) { return n.status === "offline"; }).length;
    var never = nodes.filter(function (n) { return n.status === "never"; }).length;
    var exp = nodes.filter(expiring), expired = exp.filter(function (n) { return n.expires < 0; }).length;
    var lag = nodes.filter(lagging).length;
    var firing = Math.min(3, off);
    function tile(key, n, label, note, ic, level, href) {
      return '<a class="tile surface" href="' + href + '" data-key="' + key + '"' + (n === 0 ? " data-zero" : level ? ' data-lv="' + level + '"' : "") + '><b class="tile__n">' + n + '</b><span class="tile__l">' + label + "</span>" + (note ? '<span class="tile__note">' + note + "</span>" : "") + '<span class="tile__i">' + icon(ic) + "</span></a>";
    }
    var q = ui.q.toLowerCase();
    var rows = nodes.filter(function (n) { return !q || (n.name + " " + n.admin.ipv4 + " " + n.regionName + " " + n.admin.note).toLowerCase().indexOf(q) !== -1; });
    var body = !nodes.length ? emptyNodes() : rows.length ? readingsTable(rows) : noMatch();
    return '<div class="page-h"><div class="page-h__t"><h1>总览</h1><p>' + nodes.length + " 个节点 · " + online + ' 个在线</p></div><div class="page-h__a"><a class="btn btn--primary" href="#/register">' + icon("plus") + "添加节点</a></div></div>" +
      '<h2 class="sub-h">需要处理</h2><div class="tiles" role="list" aria-label="需要处理">' +
      tile("offline", off, "离线", "从未上报 " + never, "server", "bad", "#/nodes?status=offline") +
      tile("expiring", exp.length, "15 天内到期", "已过期 " + expired, "calendar", "warn", "#/nodes?expiring=1") +
      tile("lagging", lag, "agent 版本落后", "低于 " + BOUND_AGENT, "activity", "warn", "#/nodes?lagging=1") +
      tile("firing", firing, "触发中告警", "", "bell", "bad", "#/alerts") + "</div>" +
      '<h2 class="sub-h">实时节点<span class="aside live-note"><i aria-hidden="true"></i>实时 · 每 5 秒</span></h2>' +
      '<div class="filters" role="group" aria-label="筛选"><label class="search">' + icon("search") + '<span class="visually-hidden">搜索节点</span><input type="search" data-q placeholder="名称、IP、地区、备注或主机名" value="' + esc(ui.q) + '"></label></div>' + body;
  }
  function emptyNodes() { return '<div class="empty"><div class="empty__icon">' + icon("server") + '</div><p class="empty__title">还没有节点。</p><p class="empty__body">添加节点后安装 agent 即可开始监控。</p><a class="btn btn--primary" href="#/register">' + icon("plus") + "添加节点</a></div>"; }
  function noMatch() { return '<div class="empty" role="status"><div class="empty__icon">' + icon("search") + '</div><p class="empty__title">没有匹配的节点。</p><button type="button" class="btn" data-clear>清除筛选</button></div>'; }

  // Nodes -------------------------------------------------------------------------
  function nodeFilter(n) {
    var q = ui.q.toLowerCase();
    if (q && (n.name + " " + n.admin.ipv4 + " " + n.admin.ipv6 + " " + n.regionName + " " + n.admin.note).toLowerCase().indexOf(q) === -1) return false;
    if (ui.status && n.status !== ui.status) return false;
    if (ui.region && n.region !== ui.region) return false;
    if (ui.tag === "-" && n.tags.length) return false;
    if (ui.tag && ui.tag !== "-" && n.tags.indexOf(ui.tag) === -1) return false;
    if (ui.expiring && !expiring(n)) return false;
    if (ui.lagging && !lagging(n)) return false;
    return true;
  }
  function select(id, label, value, options) {
    return '<label class="select-wrap filter-select"><span class="visually-hidden">' + label + '</span><select class="select" data-f="' + id + '">' + options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>" + icon("chevron-down", "ic--sm") + "</label>";
  }
  function nodesPage() {
    var list = nodes.filter(nodeFilter);
    if (ui.sortExpiry) list = list.slice().sort(function (a, b) { return (a.expires === null ? 1e9 : a.expires) - (b.expires === null ? 1e9 : b.expires); });
    var sel = list.filter(function (n) { return ui.selected[n.id]; });
    var filtered = ui.q || ui.status || ui.region || ui.tag || ui.expiring || ui.lagging;
    var head = '<div class="page-h"><div class="page-h__t"><h1>节点</h1><p>' + nodes.length + ' 个节点</p></div><div class="page-h__a"><button type="button" class="btn btn--primary">' + icon("plus") + "添加节点</button></div></div>";
    var filters = '<div class="filters" role="group" aria-label="筛选"><label class="search">' + icon("search") + '<span class="visually-hidden">搜索节点</span><input type="search" data-q placeholder="名称、IP、地区、备注或主机名" value="' + esc(ui.q) + '"></label>' +
      select("status", "状态", ui.status, [["", "状态：全部"]].concat(Object.keys(STATE).map(function (k) { return [k, STATE[k]]; }))) +
      select("region", "地区", ui.region, [["", "地区：全部"]].concat(regionsOf(nodes).map(function (r) { return [r.code, r.name]; }))) +
      select("tag", "标签", ui.tag, [["", "标签：全部"], ["-", "无标签"]].concat(tagsOf(nodes).map(function (t) { return [t, t]; }))) +
      '<div class="chips"><button type="button" class="chip" data-toggle="expiring" aria-pressed="' + ui.expiring + '">' + icon("calendar", "ic--sm") + '15 天内到期</button><button type="button" class="chip" data-toggle="lagging" aria-pressed="' + ui.lagging + '">' + icon("activity", "ic--sm") + "agent 版本落后</button></div>" +
      (filtered ? '<button type="button" class="btn btn--ghost" data-clear>清除筛选</button>' : "") + "</div>";
    var bulk = sel.length ? '<div class="bulkbar" role="toolbar" aria-label="批量操作"><b>已选择 ' + sel.length + ' 个节点</b><button type="button" class="btn">' + icon("tags", "ic--sm") + '批量编辑标签</button><button type="button" class="btn">移动到…</button><button type="button" class="btn btn--ghost" data-unselect>清除选择</button></div>' : "";
    if (!nodes.length) return head + emptyNodes();
    if (!list.length) return head + filters + noMatch();
    var all = sel.length === list.length;
    var table = '<div class="tbl surface"><div class="table-wrap" role="region" aria-label="节点" tabindex="0"><table class="table" aria-describedby="order-help"><thead><tr>' +
      '<th class="c-sel"><input type="checkbox" aria-label="选择当前结果全部节点" data-all' + (all ? " checked" : "") + "></th>" +
      '<th class="c-grip"><span class="visually-hidden">排序</span></th><th>节点</th><th style="width:168px">IPv4 / IPv6</th><th style="width:104px">状态</th><th style="width:96px">运行时长</th><th style="width:150px">本周期</th><th style="width:148px">费用</th>' +
      '<th style="width:120px"><button type="button" class="sort-btn" data-sort aria-pressed="' + ui.sortExpiry + '" aria-label="' + (ui.sortExpiry ? "取消按到期排序" : "按到期排序") + '">到期' + icon(ui.sortExpiry ? "arrow-up" : "arrow-up-down", "ic--sm") + '</button></th><th class="c-act"><span class="visually-hidden">操作</span></th></tr></thead><tbody>' +
      list.map(function (n) {
        var label = withId(n);
        var exp = n.expires === null ? '<span class="na">–</span>' : n.expires < 0 ? '<span class="lv-bad">已过期 ' + -n.expires + " 天</span>" : n.expires <= 15 ? '<span class="lv-warn">剩 ' + n.expires + " 天</span>" : "剩 " + n.expires + " 天";
        var q = n.quota ? n.period / n.quota * 100 : null;
        return '<tr data-id="' + n.id + '"' + (ui.selected[n.id] ? ' aria-selected="true"' : "") + ">" +
          '<td class="c-sel"><input type="checkbox" aria-label="选择 ' + esc(label) + '" data-sel="' + n.id + '"' + (ui.selected[n.id] ? " checked" : "") + "></td>" +
          '<td class="c-grip">' + (filtered || ui.sortExpiry ? "" : '<span role="button" tabindex="0" aria-label="排序 ' + esc(label) + '">' + icon("grip-vertical") + "</span>") + "</td>" +
          '<td class="c-name" data-l="节点"><div class="nm"><span class="cc">' + n.region + '</span><div class="nm-wrap"><a href="#/nodes" data-edit="' + n.id + '" aria-label="' + esc(label) + '">' + esc(n.name) + "</a>" +
          '<span class="sub">' + (n.admin.public ? "" : "不公开 · ") + (n.tags.length ? n.tags.map(esc).join("、") : "无标签") + (lagging(n) ? ' · <span class="lv-warn">agent ' + n.admin.agent + "</span>" : "") + "</span></div></div></td>" +
          '<td data-l="IPv4 / IPv6"><span class="addr"><span>' + (n.admin.ipv4 || "–") + "</span><span>" + (n.admin.ipv6 || "–") + "</span></span></td>" +
          '<td data-l="状态">' + state(n) + "</td>" +
          '<td data-l="运行时长" class="c-hide-m">' + (n.status === "online" && uptime(n.uptime) ? uptime(n.uptime) : '<span class="na">–</span>') + "</td>" +
          '<td data-l="本周期">' + (n.quota ? '<div class="mcell" style="grid-template-columns:minmax(0,1fr) auto">' + meter(q) + '<span class="' + (q >= 100 ? "lv-bad" : q >= 90 ? "lv-warn" : "") + '">' + bytes(n.period) + "</span></div>" : bytes(n.period)) + "</td>" +
          '<td data-l="费用" class="c-hide-m">' + (n.cost ? n.cost.currency + n.cost.amount + " / " + n.cost.cycle : '<span class="na">–</span>') + "</td>" +
          '<td data-l="到期">' + exp + "</td>" +
          '<td class="c-act"><button type="button" class="icon-btn icon-btn--ghost" data-menu="' + n.id + '" aria-label="更多操作 ' + esc(label) + '" aria-haspopup="menu" aria-expanded="' + (ui.menuFor === n.id) + '">' + icon("ellipsis") + "</button></td></tr>";
      }).join("") + "</tbody></table></div></div>" +
      '<p class="field__h" id="order-help" style="margin-top:var(--sp-5)">' + (filtered || ui.sortExpiry ? "筛选或按列排序时不能用拖动或上下移（它们保存完整排列）；可用行菜单的「移动到…」按全序名次移动，或清除筛选与排序后再调整。" : "拖动手柄调整顺序，松开后自动保存。也可用行菜单（⋯）上移、下移、置顶、置底或「移动到…」指定位置，或聚焦手柄后按方向键、Home / End；勾选多个节点后可批量「移动到…」。") + "</p>";
    return head + filters + bulk + table;
  }

  // Row menu -----------------------------------------------------------------------
  function openMenu(id, anchor) {
    var n = nodes.filter(function (x) { return x.id === id; })[0];
    var m = $("row-menu"), label = withId(n);
    ui.menuFor = id; ui.armed = false;
    function item(act, ic, text, extra) { return '<button type="button" role="menuitem" data-act="' + act + '"' + (extra || "") + ">" + icon(ic) + "<span>" + text + "</span></button>"; }
    m.innerHTML = item("edit", "pencil", "编辑") + item("detail", "eye", "查看详情") + "<hr>" +
      item("up", "arrow-up", "上移一位") + item("down", "arrow-down", "下移一位") + item("top", "chevron-right", "置顶") + item("bottom", "chevron-right", "置底") + item("move", "arrow-up-down", "移动到…") + "<hr>" +
      (n.status === "never" ? item("install", "copy", "复制安装命令（会换发新 token）") : "") +
      (n.status === "rented" ? "" : item("token", "key", "换 token")) +
      item("delete", "trash-2", "删除", ' data-danger aria-label="删除 ' + esc(label) + '"');
    m.hidden = false;
    var r = anchor.getBoundingClientRect();
    m.style.top = (win.scrollY + r.bottom + 4) + "px";
    m.style.left = Math.max(8, win.scrollX + r.right - m.offsetWidth) + "px";
    anchor.setAttribute("aria-expanded", "true");
    m.querySelector("button").focus();
  }
  function closeMenu(focusBack) {
    var m = $("row-menu");
    if (m.hidden) return;
    m.hidden = true;
    var b = doc.querySelector('[data-menu="' + ui.menuFor + '"]');
    if (b) { b.setAttribute("aria-expanded", "false"); if (focusBack) b.focus(); }
    ui.menuFor = null; ui.armed = false;
  }

  // Editor drawer --------------------------------------------------------------------
  function field(label, control, hint, id) { return '<label class="field"' + (id ? ' id="' + id + '"' : "") + '><span class="field__l">' + label + "</span>" + control + (hint ? '<span class="field__h">' + hint + "</span>" : "") + "</label>"; }
  function sw(label, hint, checked, attrs) { return '<label class="switch"><span><span class="field__l">' + label + '</span><span class="field__h">' + hint + '</span></span><input type="checkbox" role="switch"' + (checked ? " checked" : "") + (attrs || "") + "></label>"; }
  function openEditor(id, opener) {
    var n = nodes.filter(function (x) { return x.id === id; })[0], label = withId(n);
    var d = $("editor");
    d.innerHTML = '<form method="dialog" id="editor-form" novalidate><h2 class="dialog__h"><span id="editor-h">编辑节点 · ' + esc(label) + '</span><button type="button" class="icon-btn icon-btn--ghost" data-close aria-label="关闭">' + icon("x") + "</button></h2>" +
      '<div class="drawer__b">' +
      '<section class="form-sec" aria-label="基本"><h3>基本</h3>' +
      '<div class="field"><label class="field__l" for="ed-name">节点名称</label><input class="input" id="ed-name" value="' + esc(n.name) + '" aria-describedby="ed-name-e"><span class="field__e" id="ed-name-e" role="alert" hidden>请填写节点名称。</span></div>' +
      sw("公开显示", "关闭后仅在管理后台可见", n.admin.public) +
      field("公开备注", '<input class="input" placeholder="对访客可见的一行说明，如线路类型" value="' + esc(n.admin.publicRemark) + '">', "随公开页展示；至多 100 字、单行，留空不显示。") +
      field("备注", '<textarea class="textarea" placeholder="商家、用途或其他内部备注">' + esc(n.admin.note) + "</textarea>") +
      '<div class="field"><label class="field__l" for="ed-tag">节点标签</label><div class="tags" id="ed-tags">' + n.tags.map(function (t) { return '<span class="tag tag--rm">' + esc(t) + '<button type="button" aria-label="移除标签 ' + esc(t) + " " + esc(label) + '">' + icon("x", "ic--sm") + "</button></span>"; }).join("") + "</div>" +
      '<div class="input-group"><input class="input" id="ed-tag" placeholder="选择已有标签，或输入新标签"><button type="button" class="btn" aria-label="添加标签 ' + esc(label) + '">添加</button></div><span class="field__h">大小写不敏感，已有的标签沿用先建的写法；每个节点至多 16 个。</span>' + (n.admin.public ? '<span class="field__h">公开节点的标签在公开页对访客可见。</span>' : "") + "</div></section>" +
      '<section class="form-sec" aria-label="地区"><h3>地区</h3><div class="form-row">' +
      field("手填 IPv4 地址", '<input class="input mono-in" placeholder="例如 8.8.8.8" spellcheck="false">') +
      field("手填 IPv6 地址", '<input class="input mono-in" placeholder="例如 2606:4700::1111" spellcheck="false">') + "</div>" +
      '<p class="field__h">留空用 agent 探测；填入后该族停止探测，清空即恢复。须是该族的公网地址，用于探测不到（出站 HTTPS 受限）或入口与出口不同的主机；不影响国家 / 地区的查询。</p>' +
      field("手动指定国家 / 地区", '<input class="input" placeholder="例如 JP，留空自动查询">', "两个字母（ISO 3166-1），优先于查得值；留空用查得值：" + n.region + "。") + "</section>" +
      '<section class="form-sec" aria-label="费用"><h3>费用</h3><div class="form-row">' +
      field("价格", '<input class="input" inputmode="decimal" value="' + (n.cost ? n.cost.amount : "") + '">') +
      field("币种", '<input class="input" value="' + (n.cost ? esc(n.cost.currency) : "") + '">') +
      field("付款周期", '<span class="select-wrap"><select class="select"><option>无周期</option>' + CYCLES.map(function (c) { return "<option" + (n.cost && n.cost.cycle === c ? " selected" : "") + ">" + c + "</option>"; }).join("") + "</select>" + icon("chevron-down", "ic--sm") + "</span>") +
      field("到期日", '<input class="input" type="date" value="' + (n.expires === null ? "" : day(n.expires)) + '">') + "</div>" +
      sw("自动续期", "到期后自动按付款周期推后日期", false) +
      '<p class="field__h">只用于展示与到期提醒。开着自动续期时，到期日过了 hub 按周期推后；需要周期与到期日。</p></section>' +
      '<section class="form-sec" aria-label="运行"><h3>运行</h3><div class="form-row">' +
      field("周期流量配额", '<input class="input" inputmode="decimal" value="' + (n.quota ? Math.round(n.quota / 1073741824) : "") + '">') +
      field("配额单位", '<span class="select-wrap"><select class="select"><option>GiB</option><option>TiB</option></select>' + icon("chevron-down", "ic--sm") + "</span>") +
      field("流量口径", '<span class="select-wrap"><select class="select"><option>收+发</option><option>只收</option><option>只发</option><option>收发取大者</option></select>' + icon("chevron-down", "ic--sm") + "</span>") + "</div>" +
      '<p class="field__h">留空为未设配额；小数换算后四舍五入到整数字节，须在 1 至 2^62 字节（不含）之间。</p><div class="form-row">' +
      field("每月流量重置日", '<input class="input" type="number" min="1" max="31" value="1">') +
      field("重置时刻", '<input class="input" type="time" value="00:00">') +
      field("离线宽限期（秒）", '<input class="input" type="number" min="0" value="0">') + "</div>" +
      '<p class="field__h">0 表示取 hub 的 HERON_OFFLINE_AFTER；非 0 不能小于它。</p>' +
      sw("维护中", "告警事件照常记录但不投递，关闭后仍未恢复、且不在维护静默窗口内的告警补发通知；在线状态照实显示；到期的提醒不受影响；与已出租互斥", n.status === "maintenance", n.status === "rented" ? " disabled" : "") +
      sw("已出租", "机器租给了别人、不会有上报：离线与到期都不评估，不参与 agent 更新；与维护中互斥", n.status === "rented", n.status === "maintenance" ? " disabled" : "") + "</section>" +
      '</div><div class="dialog__f"><button type="button" class="btn" data-close>取消</button><button type="submit" class="btn btn--primary" id="ed-save">保存</button></div></form>';
    d._opener = opener || null;
    d.showModal();
    $("ed-name").focus();
  }

  // Appearance -------------------------------------------------------------------------
  function appearance() {
    return '<div class="page-h"><div class="page-h__t"><h1>外观</h1></div></div><div class="settings"><nav class="settings__toc" aria-label="本页">' +
      '<a href="#/appearance" aria-current="true">公开页</a><a href="#/appearance">国家 / 地区查询</a><a href="#/appearance">备份到 S3</a><a href="#/appearance">备份状态</a><a href="#/appearance">恢复记录</a><a href="#/appearance">心跳外推</a></nav><div>' +
      '<form class="settings__sec surface" aria-label="公开页外观" id="appearance-form"><h2>公开页</h2><p class="field__h">要改页面结构，可在「主题」页安装主题；--public-dir 仅用于部署者信任的静态目录。「启用公开页」统一控制内置页、可信目录、主题及其预览。</p><div class="form-sec">' +
      sw("启用公开页", "关闭后公开页与公开接口整体不可访问，节点的公开标记保留，重新打开即可恢复。", true) +
      field("标题", '<input class="input" placeholder="服务器状态">', "最多 64 个字符；留空用「服务器状态」。") +
      field("明暗", '<span class="select-wrap"><select class="select"><option>跟随访客的系统设置</option><option>浅色</option><option>深色</option></select>' + icon("chevron-down", "ic--sm") + "</span>") +
      '<div class="field"><span class="field__l">主色</span><div class="swatch-in"><input type="color" value="#0f6f78" aria-label="取色"><input class="input" placeholder="#rrggbb，留空用内置配色" aria-label="主色"><button type="button" class="btn btn--link" disabled>用内置配色</button></div></div>' +
      '<div class="field"><span class="field__l">logo</span><div class="file-in"><span class="logo"><img src="assets/heron.svg" alt="logo 预览" width="28" height="28"></span><button type="button" class="btn">选择文件</button><button type="button" class="btn btn--link">移除 logo</button></div></div>' +
      field("自定义 CSS", '<textarea class="textarea mono" spellcheck="false"></textarea>', "排在公开页内置样式之后。只接受 CSS，不能含 &lt;/。") +
      '</div><div class="form-f"><button type="submit" class="btn btn--primary">保存</button>' + (ui.saved ? '<p class="saved" role="status">' + icon("circle-check", "ic--sm") + "已保存。</p>" : "") + "</div></form></div></div>";
  }

  // Render --------------------------------------------------------------------------------
  function render() {
    var r = route();
    var login = r === "#/login";
    doc.body.classList.toggle("is-login", login);
    $("login").hidden = !login;
    if (login) return;
    $("nav").innerHTML = navHtml();
    $("nav-m").innerHTML = navHtml();
    $("crumb").textContent = title();
    var stale = params.state === "stale" ? '<p class="banner" role="alert">' + icon("triangle-alert") + "<span>Failed to fetch</span></p>" : "";
    var html = r === "#/" ? overview() : r === "#/nodes" ? nodesPage() : r === "#/appearance" ? appearance() : '<div class="page-h"><div class="page-h__t"><h1>' + title() + "</h1></div></div>";
    var focus = doc.activeElement && doc.activeElement.matches && doc.activeElement.matches("[data-q]") ? doc.activeElement.selectionStart : null;
    $("page").innerHTML = stale + html;
    if (focus !== null) { var q = $("page").querySelector("[data-q]"); if (q) { q.focus(); q.setSelectionRange(focus, focus); } }
  }
  function readQuery() {
    var qs = (win.location.hash.split("?")[1] || "");
    var p = new URLSearchParams(qs);
    ui.status = p.get("status") || ""; ui.expiring = p.get("expiring") === "1"; ui.lagging = p.get("lagging") === "1";
    ui.q = ""; ui.region = ""; ui.tag = ""; ui.selected = {}; ui.sortExpiry = false; ui.saved = false;
  }

  // Quick search ----------------------------------------------------------------------------
  var qsActive = 0;
  function qsRender() {
    var q = $("qs").value.trim().toLowerCase();
    var m = nodes.filter(function (n) { return (n.name + " " + n.admin.ipv4 + " " + n.regionName + " " + n.admin.note).toLowerCase().indexOf(q) !== -1; }).slice(0, 8);
    qsActive = Math.min(qsActive, Math.max(0, m.length - 1));
    $("qs-list").innerHTML = m.map(function (n, i) { return '<li role="option" aria-selected="' + (i === qsActive) + '"><a href="#/nodes"><span class="cc">' + n.region + '</span><span class="nm">' + esc(n.name) + "</span>" + state(n) + "</a></li>"; }).join("");
    $("qs-empty").hidden = m.length > 0;
  }
  function openSearch() { $("qs").value = ""; qsActive = 0; qsRender(); $("search-dialog").showModal(); $("qs").focus(); }

  // Events ------------------------------------------------------------------------------------
  doc.addEventListener("click", function (e) {
    var t = e.target, b;
    if (!t.closest("#row-menu") && !t.closest("[data-menu]")) closeMenu(false);
    if ((b = t.closest("[data-menu]"))) { var id = +b.getAttribute("data-menu"); if (ui.menuFor === id) closeMenu(true); else { closeMenu(false); openMenu(id, b); } return; }
    if ((b = t.closest("#row-menu [data-act]"))) {
      var act = b.getAttribute("data-act"), n = nodes.filter(function (x) { return x.id === ui.menuFor; })[0];
      if (act === "delete") {
        if (!ui.armed) { ui.armed = true; b.querySelector("span").textContent = "确认删除 " + withId(n); b.setAttribute("aria-label", "确认删除 " + withId(n)); return; }
        nodes.splice(nodes.indexOf(n), 1); delete ui.selected[n.id]; closeMenu(false); render(); return;
      }
      if (act === "edit") { var opener = doc.querySelector('[data-menu="' + n.id + '"]'); closeMenu(false); openEditor(n.id, opener); return; }
      closeMenu(true); return;
    }
    if ((b = t.closest("[data-edit]"))) { e.preventDefault(); openEditor(+b.getAttribute("data-edit"), b); return; }
    if ((b = t.closest("[data-toggle]"))) { var k = b.getAttribute("data-toggle"); ui[k] = !ui[k]; ui.selected = {}; return render(); }
    if (t.closest("[data-sort]")) { ui.sortExpiry = !ui.sortExpiry; return render(); }
    if (t.closest("[data-clear]")) { ui.q = ""; ui.status = ""; ui.region = ""; ui.tag = ""; ui.expiring = false; ui.lagging = false; ui.selected = {}; return render(); }
    if (t.closest("[data-unselect]")) { ui.selected = {}; return render(); }
    if ((b = t.closest("[data-close]"))) { b.closest("dialog").close(); return; }
    if (t.closest("#open-nav")) { $("nav-drawer").showModal(); $("open-nav").setAttribute("aria-expanded", "true"); return; }
    if (t.closest("#nav-drawer a")) { $("nav-drawer").close(); return; }
    if (t.closest("#open-search")) { openSearch(); return; }
    if (t.closest("#search-dialog a")) { $("search-dialog").close(); return; }
    if (t.closest("#theme-toggle")) {
      var cur = win.pfuiParams.get().theme;
      win.pfuiParams.apply({ theme: cur === "system" ? "light" : cur === "light" ? "dark" : "system" }, { updateUrl: true });
      return;
    }
    if (t.tagName === "DIALOG") t.close();
  });
  doc.addEventListener("change", function (e) {
    var t = e.target;
    if (t.matches("[data-f]")) { ui[t.getAttribute("data-f")] = t.value; ui.selected = {}; return render(); }
    if (t.matches("[data-sel]")) { var id = +t.getAttribute("data-sel"); if (t.checked) ui.selected[id] = true; else delete ui.selected[id]; return render(); }
    if (t.matches("[data-all]")) { var list = nodes.filter(nodeFilter); ui.selected = {}; if (t.checked) list.forEach(function (n) { ui.selected[n.id] = true; }); render(); var a = doc.querySelector("[data-all]"); if (a) a.focus(); return; }
  });
  doc.addEventListener("input", function (e) {
    var t = e.target;
    if (t.matches("[data-q]")) { ui.q = t.value.trim(); ui.selected = {}; return render(); }
    if (t.id === "qs") { qsActive = 0; return qsRender(); }
    if (t.id === "ed-name") { var bad = t.value.trim() === ""; t.setAttribute("aria-invalid", String(bad)); $("ed-name-e").hidden = !bad; $("ed-save").disabled = bad; }
    if (t.id === "login-password") $("login-submit").disabled = t.value === "";
  });
  doc.addEventListener("submit", function (e) {
    var f = e.target;
    if (f.id === "appearance-form") { e.preventDefault(); ui.saved = true; render(); return; }
    if (f.id === "login-form") { e.preventDefault(); win.location.hash = "#/"; return; }
  });
  $("editor").addEventListener("close", function () { var o = this._opener; if (o && doc.contains(o)) o.focus(); });
  $("nav-drawer").addEventListener("close", function () { $("open-nav").setAttribute("aria-expanded", "false"); });
  doc.addEventListener("keydown", function (e) {
    var editable = e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    if (route() !== "#/login" && ((e.key === "/" && !editable) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey)))) { e.preventDefault(); openSearch(); return; }
    if (e.target.id === "qs") {
      var items = $("qs-list").children;
      if (e.key === "ArrowDown") { e.preventDefault(); qsActive = Math.min(qsActive + 1, items.length - 1); qsRender(); }
      if (e.key === "ArrowUp") { e.preventDefault(); qsActive = Math.max(qsActive - 1, 0); qsRender(); }
      if (e.key === "Enter" && items[qsActive]) { e.preventDefault(); $("search-dialog").close(); win.location.hash = "#/nodes"; }
      return;
    }
    if (!$("row-menu").hidden) {
      var btns = Array.prototype.slice.call($("row-menu").querySelectorAll("button")), i = btns.indexOf(doc.activeElement);
      if (e.key === "Escape") { e.preventDefault(); closeMenu(true); }
      if (e.key === "ArrowDown") { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
      if (e.key === "ArrowUp") { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
      if (e.key === "Tab") closeMenu(false);
    }
  });
  win.addEventListener("hashchange", function () { closeMenu(false); readQuery(); render(); $("admin-main").focus({ preventScroll: true }); win.scrollTo(0, 0); });

  doc.addEventListener("pfui:params", function (e) {
    var d = e.detail;
    params = d;
    var set = (win.FIXTURES || {})[d.data];
    if (set && set.nodes !== nodes._src) { nodes = enrich(set.nodes.slice()); nodes._src = set.nodes; }
    if (d.state === "empty") { nodes = []; nodes._src = null; }
    var ready = $("page");
    if (d.state === "stale" || d.state === "empty") ready.hidden = false;
    $("theme-toggle").setAttribute("aria-label", "明暗切换：" + { system: "跟随系统", light: "浅色", dark: "深色" }[d.theme]);
    $("theme-icon").setAttribute("href", "icons/sprite.svg#" + { system: "monitor", light: "sun", dark: "moon" }[d.theme]);
    if (d.state === "error" || d.state === "loading") { $("page").innerHTML = ""; $("nav").innerHTML = navHtml(); $("crumb").textContent = title(); return; }
    render();
    var open = new URLSearchParams(win.location.search).get("open");
    if (open === "editor") { var first = nodes.filter(function (n) { return n.status === "online"; })[0]; if (first) openEditor(first.id); }
    if (open === "menu") { var mb = doc.querySelector("[data-menu]"); if (mb) openMenu(+mb.getAttribute("data-menu"), mb); }
    if (open === "nav") $("nav-drawer").showModal();
    if (open === "search") { openSearch(); $("qs").value = "osa"; qsRender(); }
    if (open === "select") { nodes.slice(0, 3).forEach(function (n) { ui.selected[n.id] = true; }); render(); }
  });
  readQuery();
  if (win.pfuiParams) win.pfuiParams.apply();
})(document, window);
