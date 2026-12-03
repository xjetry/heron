/*
 * Public overview prototype, revision 3 (design language from designs/system).
 * Prototype-only; production must not import it.
 * ?data=demo|worst|calm
 * ?state=ready|loading|empty|error|stale|no-match
 */
(function (doc, win) {
  "use strict";

  var $ = function (id) { return doc.getElementById(id); };
  var ui = { q: "", region: "", status: "all", view: "grid" };
  var nodes = [];
  var fleetNet = { down: [], up: [] };
  var tickTimer = null;
  var NOW = Date.UTC(2026, 11, 2, 22, 0);

  // Formatting ---------------------------------------------------------------
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }
  function bytes(n) {
    if (n === null || n === undefined) return "–";
    var u = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 || n >= 100 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, "")) + " " + u[i];
  }
  function rate(n) { return n === null || n === undefined ? "–" : bytes(n) + "/s"; }
  function pct(v) { return v === null || v === undefined ? "–" : (v >= 10 ? Math.round(v) : v.toFixed(1)) + "%"; }
  function dur(sec) {
    if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + " 分钟";
    if (sec < 86400) return Math.round(sec / 3600) + " 小时";
    return Math.round(sec / 86400) + " 天";
  }
  function ago(sec) {
    if (sec >= 7 * 86400) { var d = new Date(NOW - sec * 1000); return (d.getUTCMonth() + 1) + " 月 " + d.getUTCDate() + " 日"; }
    return sec < 10 ? "刚刚" : sec < 60 ? sec + " 秒前" : dur(sec) + "前";
  }
  function uptime(sec) {
    if (!sec) return "–";
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600);
    return d ? d + " 天 " + h + " 小时" : h + " 小时";
  }
  function icon(name, cls) { return '<svg class="ic' + (cls ? " " + cls : "") + '" aria-hidden="true"><use href="icons/sprite.svg#' + name + '"/></svg>'; }
  function memPct(n) { return n.memUsed === null ? null : n.memUsed / n.memTotal * 100; }
  function quotaPct(n) { return n.quota ? n.period / n.quota * 100 : null; }
  function level(v) { return v === null || v === undefined ? "" : v > 90 ? "lv-bad" : v >= 70 ? "lv-warn" : ""; }
  function expLevel(n) { return n.status === "rented" || n.expires === null ? "" : n.expires < 0 ? "lv-bad" : n.expires <= 15 ? "lv-warn" : ""; }
  function expText(n) {
    if (n.expires === null) return "无到期日";
    if (n.expires < 0) return "已过期 " + (-n.expires) + " 天";
    if (n.expires === 0) return "今天到期";
    return "剩 " + n.expires + " 天";
  }
  var STATE = { online: "在线", offline: "离线", never: "从未上报", maintenance: "维护中", rented: "已出租" };
  function stateText(n) { return n.status === "offline" ? "离线 " + dur(n.seenAgo) : STATE[n.status]; }

  function reasons(n) {
    var out = [];
    if (n.status === "offline") out.push({ lv: "bad", rank: 0, key: -n.seenAgo, why: "离线 " + dur(n.seenAgo) });
    if (n.status === "online") {
      [["CPU", n.cpu], ["内存", memPct(n)], ["磁盘", n.disk]].forEach(function (m) {
        if (m[1] !== null && m[1] > 90) out.push({ lv: "bad", rank: 1, key: -m[1], why: m[0] + " " + pct(m[1]) });
      });
      var q = quotaPct(n);
      if (q !== null && q >= 90) out.push({ lv: q >= 100 ? "bad" : "warn", rank: 2, key: -q, why: "流量已用 " + pct(q) });
    }
    if (expLevel(n)) out.push({ lv: n.expires < 0 ? "bad" : "warn", rank: 2, key: n.expires, why: n.expires < 0 ? "已过期 " + (-n.expires) + " 天" : n.expires === 0 ? "今天到期" : n.expires + " 天后到期" });
    if (n.status === "never") out.push({ lv: "warn", rank: 3, key: 0, why: "从未上报" });
    return out.sort(function (a, b) { return a.rank - b.rank || a.key - b.key; });
  }
  function attention(n) { return reasons(n).length > 0; }
  function cardLevel(n) { var r = reasons(n)[0]; return r ? r.lv : ""; }

  // Filtering and ordering -----------------------------------------------------
  function matches(n, skipRegion) {
    if (ui.q) {
      var q = ui.q.toLowerCase();
      if (n.name.toLowerCase().indexOf(q) === -1 && !n.tags.some(function (t) { return t.toLowerCase().indexOf(q) !== -1; })) return false;
    }
    if (!skipRegion && ui.region && n.region !== ui.region) return false;
    if (ui.status === "attention" && !attention(n)) return false;
    if (ui.status === "offline" && n.status !== "offline") return false;
    return true;
  }
  // Online nodes first (those needing attention lead), then maintenance / never / rented, offline last.
  function tier(n) { return n.status === "offline" ? 3 : n.status !== "online" ? 2 : attention(n) ? 0 : 1; }
  function ordered(list) {
    return list.slice().sort(function (a, b) {
      var ta = tier(a), tb = tier(b);
      if (ta !== tb) return ta - tb;
      if (ta === 0) { var ra = reasons(a)[0], rb = reasons(b)[0]; return ra.rank - rb.rank || ra.key - rb.key || a.id - b.id; }
      if (ta === 3) return a.seenAgo - b.seenAgo || a.id - b.id;
      return a.id - b.id;
    });
  }
  function regions(list) {
    var map = {}, out = [];
    list.forEach(function (n) {
      if (!map[n.region]) { map[n.region] = { code: n.region, name: n.regionName, nodes: [] }; out.push(map[n.region]); }
      map[n.region].nodes.push(n);
    });
    return out.sort(function (a, b) { return b.nodes.length - a.nodes.length; });
  }
  function counts(list) {
    var c = { online: 0, offline: 0, maintenance: 0, never: 0, rented: 0 };
    list.forEach(function (n) { c[n.status]++; });
    return c;
  }

  var STATE_FILL = { online: "var(--ok)", offline: "var(--bad)", maintenance: "var(--maint)", never: "var(--idle)", rented: "var(--idle)" };
  function lvAttr(v) { var l = level(v); return l === "lv-bad" ? "bad" : l === "lv-warn" ? "warn" : ""; }
  function rateParts(n) {
    if (n === null || n === undefined) return ["–", ""];
    var s = bytes(n), i = s.lastIndexOf(" ");
    return [s.slice(0, i), s.slice(i + 1) + "/s"];
  }
  function flow(dir, n, cls) {
    var p = rateParts(n);
    return '<span class="flow flow--' + dir + (cls ? " " + cls : "") + '"><span class="flow__i">' + icon(dir === "down" ? "arrow-down" : "arrow-up", "ic--sm") + "</span>" +
      '<span class="visually-hidden">' + (dir === "down" ? "下行" : "上行") + " </span>" +
      '<span class="flow__v">' + p[0] + '<span class="flow__u">' + p[1] + "</span></span></span>";
  }

  // Chart primitives -------------------------------------------------------------
  function meter(v, na) {
    if (na || v === null || v === undefined) return '<span class="meter meter--na"><i></i></span>';
    var l = lvAttr(v);
    return '<span class="meter"><i' + (l ? ' data-lv="' + l + '"' : "") + ' style="width:' + Math.max(0, Math.min(100, v)).toFixed(1) + '%"></i></span>';
  }
  function meterRow(label, v, detail, na) {
    var l = level(v);
    return '<div class="meter-row" role="img" aria-label="' + label + " " + pct(v) + (detail ? "，" + detail : "") + '"><div class="meter-row__h" aria-hidden="true"><span class="l">' + label + "</span>" +
      (detail ? '<span class="d">' + detail + "</span>" : "") + '<span class="v' + (v === null || v === undefined ? " na" : l ? " " + l : "") + '">' + pct(v) + "</span></div>" + meter(v, na) + "</div>";
  }
  function area(down, up, w, h, grid) {
    var max = 1;
    down.concat(up || []).forEach(function (v) { if (v !== null && v > max) max = v; });
    var step = w / (down.length - 1);
    function path(series, closed) {
      var d = "", seg = [], segs = [];
      series.forEach(function (v, i) {
        if (v === null) { if (seg.length) segs.push(seg); seg = []; return; }
        seg.push([i * step, h - 1 - (v / max) * (h - 4)]);
      });
      if (seg.length) segs.push(seg);
      segs.forEach(function (s) {
        if (s.length < 2) return;
        d += s.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("");
        if (closed) d += "L" + s[s.length - 1][0].toFixed(1) + " " + h + "L" + s[0][0].toFixed(1) + " " + h + "Z";
      });
      return d;
    }
    var lines = grid ? [0.25, 0.5, 0.75].map(function (f) { return '<line class="grid-l" x1="0" x2="' + w + '" y1="' + (h * f).toFixed(1) + '" y2="' + (h * f).toFixed(1) + '"/>'; }).join("") : "";
    return '<svg class="chart" viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none" aria-hidden="true" style="height:' + h + 'px">' + lines +
      '<path class="down-a" d="' + path(down, true) + '"/>' +       '<path class="down-l" d="' + path(down) + '"/>' + (up ? '<path class="up-l" d="' + path(up) + '"/>' : "") + "</svg>";
  }

  // Seeded data the fixtures do not carry: the fleet's 5-minute history and each node's upload series.
  function seeded(seed) { var s = seed % 2147483647 || 7; return function () { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
  function seedFleet() {
    var rx = 0, tx = 0, r = seeded(7);
    nodes.forEach(function (n) {
      rx += n.rx || 0; tx += n.tx || 0;
      if (!n.sparkUp) {
        var q = seeded(n.id * 31 + 3), ratio = n.rx ? n.tx / n.rx : 0.6;
        n.sparkUp = n.spark.map(function (v) { return v === null ? null : Math.round(v * ratio * (0.7 + q() * 0.5)); });
      }
    });
    fleetNet.down = []; fleetNet.up = [];
    for (var i = 0; i < 60; i++) {
      fleetNet.down.push(rx * (0.78 + r() * 0.3 + (i > 38 && i < 44 ? 0.35 : 0)));
      fleetNet.up.push(tx * (0.8 + r() * 0.3));
    }
    fleetNet.down[59] = rx; fleetNet.up[59] = tx;
  }

  // Hero ------------------------------------------------------------------------------
  function heroStatus() {
    var c = counts(nodes);
    var parts = [["online", "在线"], ["offline", "离线"], ["maintenance", "维护中"], ["never", "从未上报"], ["rented", "已出租"]];
    var off = nodes.filter(function (n) { return n.status === "offline"; });
    var others = nodes.filter(function (n) { return n.status !== "offline" && attention(n); }).length;
    var verdict;
    if (off.length) {
      var longest = Math.max.apply(null, off.map(function (n) { return n.seenAgo; }));
      var names = off.slice().sort(function (a, b) { return b.seenAgo - a.seenAgo; }).slice(0, 3).map(function (n) { return esc(n.name); }).join("、") + (off.length > 3 ? " 等" : "");
      verdict = '<div class="notice notice--bad">' + icon("triangle-alert") + '<div class="verdict__body"><button type="button" data-status-set="offline">' + off.length + " 台离线，最久 " + dur(longest) + "</button>" +
        '<p class="verdict__names">' + names + "</p>" +
        (others ? '<button type="button" class="more" data-status-set="attention">另有 ' + others + " 台需处理</button>" : "") + "</div></div>";
    } else if (others) {
      verdict = '<div class="notice notice--warn">' + icon("triangle-alert") + '<div class="verdict__body"><button type="button" data-status-set="attention">' + others + " 台需处理</button></div></div>";
    } else {
      verdict = '<p class="notice notice--ok">' + icon("circle-check") + "<span>全部节点运行正常</span></p>";
    }
    return '<section class="hero__col" aria-labelledby="ov-status"><h2 class="section-h" id="ov-status">节点状态<span class="aside">共 ' + nodes.length + " 台</span></h2>" +
      '<p class="headline"><b>' + c.online + "</b><span>/ " + nodes.length + " 台在线</span></p>" +
      '<div class="stack" role="img" aria-label="' + parts.map(function (p) { return p[1] + " " + c[p[0]]; }).join("，") + '">' +
      parts.filter(function (p) { return c[p[0]]; }).map(function (p) { return '<i style="flex:' + c[p[0]] + ";background:" + STATE_FILL[p[0]] + '"></i>'; }).join("") + "</div>" +
      '<ul class="states">' + parts.map(function (p) {
        return '<li class="' + (c[p[0]] ? "" : "zero") + '"><span class="dot" data-s="' + p[0] + '" aria-hidden="true"></span>' + p[1] + "<b>" + c[p[0]] + "</b></li>";
      }).join("") + "</ul>" +
      '<div class="verdict">' + verdict + "</div></section>";
  }
  function heroNet() {
    var d = fleetNet.down, u = fleetNet.up, total = 0;
    nodes.forEach(function (n) { total += n.period || 0; });
    var t = bytes(total), ti = t.lastIndexOf(" ");
    return '<h2 class="section-h" id="ov-net">实时网络<span class="aside keys"><span class="legend-key legend-key--down">下行</span><span class="legend-key legend-key--up">上行</span></span></h2>' +
      '<div class="net-stats">' +
      '<div class="stat"><span class="l">下行速率</span>' + flow("down", d[d.length - 1], "flow--lg") + "</div>" +
      '<div class="stat"><span class="l">上行速率</span>' + flow("up", u[u.length - 1], "flow--lg") + "</div>" +
      '<div class="stat"><span class="l">本周期流量</span><span class="v">' + t.slice(0, ti) + "<small>" + t.slice(ti + 1) + "</small></span></div></div>" +
      '<div class="net-chart">' + area(d, u, 400, 120, true) + '<div class="axis"><span>5 分钟前</span><span>现在</span></div></div>';
  }
  function heroRegions() {
    var all = regions(nodes), shown = all.slice(0, 6);
    return '<section class="hero__col" aria-labelledby="ov-regions"><h2 class="section-h" id="ov-regions">地区<span class="aside">' + all.length + " 个</span></h2>" +
      '<div class="regions" role="group" aria-label="按地区筛选">' + shown.map(function (g) {
        var on = g.nodes.filter(function (n) { return n.status === "online"; }).length;
        var off = g.nodes.filter(function (n) { return n.status === "offline"; }).length;
        var rx = 0, tx = 0;
        g.nodes.forEach(function (n) { rx += n.rx || 0; tx += n.tx || 0; });
        return '<button type="button" data-region="' + g.code + '" aria-pressed="' + (ui.region === g.code) + '"><span class="dot" data-s="' + (off ? "offline" : "online") + '" aria-hidden="true"></span>' +
          '<span class="nm">' + esc(g.name) + '</span><span class="on">' + on + " / " + g.nodes.length + " 在线" + (off ? '<span class="lv-bad">' + off + " 离线</span>" : "") + "</span>" +
          '<span class="rates">' + flow("down", rx) + flow("up", tx) + "</span></button>";
      }).join("") + "</div>" +
      (all.length > shown.length ? '<p class="regions-more">另有 ' + (all.length - shown.length) + " 个地区</p>" : "") + "</section>";
  }
  function renderOverview() {
    $("overview").innerHTML = heroStatus() + '<section class="hero__col" aria-labelledby="ov-net" id="ov-net-panel">' + heroNet() + "</section>" + heroRegions();
  }

  // Toolbar ------------------------------------------------------------------------------
  function statusSeg() {
    var att = nodes.filter(attention).length, off = nodes.filter(function (n) { return n.status === "offline"; }).length;
    return [["all", "全部", nodes.length], ["attention", "需处理", att], ["offline", "离线", off]].map(function (o) {
      return '<button type="button" data-status-set="' + o[0] + '" aria-pressed="' + (ui.status === o[0]) + '">' + o[1] + ' <span class="n">' + o[2] + "</span></button>";
    }).join("");
  }
  function regionChips() {
    var list = nodes.filter(function (n) { return matches(n, true); });
    return '<button type="button" class="chip" data-region="" aria-pressed="' + (ui.region === "") + '">' + icon("earth", "ic--sm") + '全部地区 <span class="n">' + list.length + "</span></button>" +
      regions(nodes).map(function (g) {
        var n = g.nodes.filter(function (x) { return matches(x, true); }).length;
        var off = g.nodes.filter(function (x) { return x.status === "offline" && matches(x, true); }).length;
        return '<button type="button" class="chip" data-region="' + g.code + '" aria-pressed="' + (ui.region === g.code) + '">' + esc(g.name) + ' <span class="n">' + n + "</span>" +
          (off && ui.status !== "offline" ? '<span class="alert">' + off + " 离线</span>" : "") + "</button>";
      }).join("");
  }
  function nodeLink(n) { return "#node-" + n.id; }

  // Node card ----------------------------------------------------------------------------
  function osLine(n) { return n.os ? esc(n.os.replace(/ GNU\/Linux/, "").replace(/ \(.*\)/, "")) + " · " + n.virt + " · " + n.arch + " · " + n.cores + " 核" : "未知系统"; }
  function card(n, grouped) {
    var lv = cardLevel(n), live = n.status === "online";
    var head = '<div class="node-card__id"><div class="node-card__h">' + (grouped ? "" : '<span class="cc">' + n.region + "</span>") +
      '<b class="node-card__name" title="' + esc(n.name) + '">' + esc(n.name) + "</b>" +
      '<span class="state" data-s="' + n.status + '"><span class="dot" data-s="' + n.status + '" aria-hidden="true"></span>' + STATE[n.status] + "</span></div>" +
      '<div class="node-card__meta"><span class="os">' + osLine(n) + "</span>" + (live ? '<span class="up">已运行 ' + uptime(n.uptime).replace(/ \d+ 小时$/, "") + "</span>" : "") + "</div></div>";
    var body;
    var mem = memPct(n);
    if (live) {
      body = '<div class="node-card__meters">' +
        meterRow("CPU", n.cpu, n.load === null ? "" : "负载 " + n.load.toFixed(2)) +
        meterRow("内存", mem, n.memUsed === null ? "" : bytes(n.memUsed) + " / " + bytes(n.memTotal)) +
        meterRow("磁盘", n.disk, "") + "</div>" +
        '<div class="node-card__net"><div class="node-card__rates">' + flow("down", n.rx) + flow("up", n.tx) + '<span class="axis-l">1 小时</span></div>' + area(n.spark, n.sparkUp, 300, 36) + "</div>";
    } else {
      var note = n.status === "offline" ? '<div class="notice notice--bad">' + icon("wifi-off") + "<span>已离线 <b>" + dur(n.seenAgo) + "</b>，没有实时数据</span></div>"
        : n.status === "never" ? '<div class="notice notice--idle">' + icon("circle-dashed") + "<span>安装后尚未上报</span></div>"
        : n.status === "maintenance" ? '<div class="notice notice--maint">' + icon("wrench") + "<span>维护中</span></div>"
        : '<div class="notice notice--idle">' + icon("key-round") + "<span>已出租</span></div>";
      body = note + '<div class="node-card__meters">' + meterRow("CPU", null, n.cores ? n.cores + " 核" : "", true) + meterRow("内存", null, bytes(n.memTotal), true) + meterRow("磁盘", null, "", true) + "</div>";
    }
    var q = quotaPct(n);
    var ql = q === null ? "" : q >= 100 ? "bad" : q >= 90 ? "warn" : "";
    var foot = '<div class="node-card__f">' +
      (n.quota ? '<span class="quota">' + icon("arrow-down-up", "ic--sm") + '<span class="meter"><i' + (ql ? ' data-lv="' + ql + '"' : "") + ' style="width:' + Math.min(100, q).toFixed(1) + '%"></i></span><span class="' + (ql ? "lv-" + ql : "") + '">' + bytes(n.period) + " / " + bytes(n.quota) + "</span></span>"
        : "<span>" + icon("arrow-down-up", "ic--sm") + bytes(n.period) + ' <span class="na">本周期</span></span>') +
      "<span" + (expLevel(n) ? ' class="' + expLevel(n) + '"' : "") + ">" + icon("calendar-clock", "ic--sm") + expText(n) + "</span>" +
      (n.cost ? "<span>" + icon("wallet", "ic--sm") + n.cost.currency + n.cost.amount + " / " + n.cost.cycle + "</span>" : "") + "</div>";
    return '<a class="node-card surface" href="' + nodeLink(n) + '" data-id="' + n.id + '"' + (lv ? ' data-lv="' + lv + '"' : "") + ' data-part="node-card">' + head + body + foot + "</a>";
  }

  // List ----------------------------------------------------------------------------------
  function listTable(list) {
    return '<div class="list surface"><div class="table-wrap"><table class="table" data-part="node-table"><thead><tr><th class="c-name">节点</th><th class="c-m">CPU</th><th class="c-m">内存</th><th class="c-m">磁盘</th><th class="c-net">网络 · 1 小时</th><th class="c-exp r">到期</th></tr></thead><tbody>' +
      list.map(function (n) {
        var live = n.status === "online";
        function m(v, l) { return live ? '<div class="mcell">' + meter(v) + '<span data-l="' + l + '" class="' + level(v) + '">' + pct(v) + "</span></div>" : '<span class="na">–</span>'; }
        return '<tr data-id="' + n.id + '"><td class="c-name"><div class="nm"><span class="cc">' + n.region + '</span><a href="' + nodeLink(n) + '" title="' + esc(n.name) + '">' + esc(n.name) + "</a>" +
          (live ? "" : '<span class="state" data-s="' + n.status + '"><span class="dot" data-s="' + n.status + '" aria-hidden="true"></span>' + stateText(n) + "</span>") + "</div></td>" +
          "<td>" + m(n.cpu, "CPU") + "</td><td>" + m(memPct(n), "内存") + "</td><td>" + m(n.disk, "磁盘") + "</td>" +
          '<td class="c-net">' + (live ? '<div class="netcell"><span class="flows">' + flow("down", n.rx) + flow("up", n.tx) + "</span>" + area(n.spark, n.sparkUp, 96, 24) + "</div>" : '<span class="na">–</span>') + "</td>" +
          '<td class="c-exp r' + (expLevel(n) ? " " + expLevel(n) : "") + '">' + (n.expires === null ? '<span class="na">–</span>' : expText(n)) + "</td></tr>";
      }).join("") + "</tbody></table></div></div>";
  }
  function renderCards(list) {
    $("c-total").textContent = list.length;
    $("c-regions").innerHTML = regionChips();
    $("c-status").innerHTML = statusSeg();
    $("c-view").innerHTML = '<button type="button" data-view="grid" aria-pressed="' + (ui.view === "grid") + '">' + icon("layout-grid") + '<span>卡片</span></button><button type="button" data-view="list" aria-pressed="' + (ui.view === "list") + '">' + icon("list") + "<span>列表</span></button>";
    if (ui.view === "list") { $("c-body").innerHTML = list.length ? listTable(ordered(list)) : ""; return; }
    if (ui.region || ui.status !== "all" || ui.q) { $("c-body").innerHTML = '<div class="grid">' + ordered(list).map(function (n) { return card(n, false); }).join("") + "</div>"; return; }
    $("c-body").innerHTML = regions(list).map(function (g) {
      var on = g.nodes.filter(function (n) { return n.status === "online"; }).length;
      var off = g.nodes.filter(function (n) { return n.status === "offline"; }).length;
      return '<section class="group"><h3 class="group-h"><span class="cc">' + g.code + "</span>" + esc(g.name) + ' <span class="n">' + on + " / " + g.nodes.length + " 在线</span>" + (off ? '<span class="lv-bad">' + off + " 台离线</span>" : "") + "</h3>" +
        '<div class="grid">' + ordered(g.nodes).map(function (n) { return card(n, true); }).join("") + "</div></section>";
    }).join("");
  }

  // Render --------------------------------------------------------------------------------
  function focusKey(el) {
    if (!el || !el.closest) return null;
    var b = el.closest("[data-status-set], [data-region], [data-view]");
    if (!b) return null;
    var attr = ["data-status-set", "data-region", "data-view"].filter(function (a) { return b.hasAttribute(a); })[0];
    var scope = b.closest("#c-status, #c-regions, #c-view, #overview");
    return { scope: scope ? scope.id : "", sel: "[" + attr + '="' + b.getAttribute(attr) + '"]' };
  }
  function render() {
    var key = focusKey(doc.activeElement);
    var list = nodes.filter(function (n) { return matches(n); });
    renderOverview();
    $("nomatch").hidden = list.length > 0;
    renderCards(list);
    if (doc.activeElement !== $("q")) $("q").value = ui.q;
    if (key) {
      var again = (key.scope ? $(key.scope) : doc).querySelector(key.sel) || $("c-status").querySelector('[aria-pressed="true"]');
      if (again) again.focus();
    }
  }

  // Live: the fleet network panel advances every 5 s; nothing animates. ------------------
  function tick() {
    var d = fleetNet.down, u = fleetNet.up;
    d.push(d[d.length - 1] * (0.85 + Math.random() * 0.3)); d.shift();
    u.push(u[u.length - 1] * (0.85 + Math.random() * 0.3)); u.shift();
    var p = $("ov-net-panel");
    if (p) p.innerHTML = heroNet();
  }

  // Events --------------------------------------------------------------------------------
  doc.addEventListener("click", function (e) {
    var t = e.target, b;
    if ((b = t.closest("[data-status-set]"))) { ui.status = b.getAttribute("data-status-set"); return render(); }
    if ((b = t.closest("[data-region]"))) { var r = b.getAttribute("data-region"); ui.region = b.closest("#overview") && ui.region === r ? "" : r; return render(); }
    if ((b = t.closest("[data-view]"))) { ui.view = b.getAttribute("data-view"); return render(); }
    if (t.closest("#clear-filters")) { ui.q = ""; ui.region = ""; ui.status = "all"; return render(); }
    if (t.closest("#theme-toggle")) {
      var cur = win.pfuiParams.get().theme;
      var next = cur === "system" ? "light" : cur === "light" ? "dark" : "system";
      win.pfuiParams.apply({ theme: next }, { updateUrl: true });
      return;
    }
    if (t.closest("[data-retry]")) {
      win.pfuiParams.apply({ state: "loading" }, { updateUrl: true });
      win.setTimeout(function () { win.pfuiParams.apply({ state: "ready" }, { updateUrl: true }); }, 700);
      return;
    }
  });
  doc.addEventListener("input", function (e) { if (e.target.id === "q") { ui.q = e.target.value.trim(); render(); } });
  doc.addEventListener("keydown", function (e) {
    var editable = e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    if ((e.key === "/" && !editable) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); $("q").focus(); $("q").select(); }
  });

  doc.addEventListener("pfui:params", function (e) {
    var d = e.detail;
    var set = (win.FIXTURES || {})[d.data];
    if (set && set.nodes !== nodes) { nodes = set.nodes; seedFleet(); }
    var ready = doc.querySelector('[data-state-view="ready"]');
    if (d.state === "stale" || d.state === "no-match") ready.hidden = false;
    $("stale-banner").hidden = d.state !== "stale";
    var failing = d.state === "stale" || d.state === "error";
    $("live").toggleAttribute("data-stale", failing);
    $("live").toggleAttribute("data-wait", d.state === "loading");
    $("live").querySelector("span").textContent = failing ? "更新失败 · 正在重试" : d.state === "loading" ? "正在连接" : "实时 · 每 5 秒";
    $("theme-toggle").setAttribute("aria-label", "明暗切换：" + { system: "跟随系统", light: "浅色", dark: "深色" }[d.theme]);
    $("theme-icon").setAttribute("href", "icons/sprite.svg#" + { system: "monitor", light: "sun", dark: "moon" }[d.theme]);
    if (d.state === "no-match") ui.q = "不存在的节点";
    if (tickTimer) { win.clearInterval(tickTimer); tickTimer = null; }
    if (ready.hidden) { ["overview", "c-body"].forEach(function (id) { $(id).innerHTML = ""; }); return; }
    render();
    if (!failing) tickTimer = win.setInterval(tick, 5000);
  });
  if (win.pfuiParams) win.pfuiParams.apply();
})(document, window);
