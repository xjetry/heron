/*
 * Public overview prototype, round 2. Prototype-only; production must not import it.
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
  var STATE_COLOR = { online: "var(--ok)", offline: "var(--bad)", maintenance: "var(--maint)", never: "var(--never)", rented: "var(--rented)" };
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

  // Chart primitives -------------------------------------------------------------
  function ring(v, size, stroke, cls) {
    var r = (size - stroke) / 2, c = 2 * Math.PI * r;
    var lv = level(v);
    var arc = v === null || v === undefined ? "" : '<circle class="v ' + lv + '" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" stroke-width="' + stroke + '" stroke-dasharray="' + (Math.max(0.5, Math.min(100, v)) / 100 * c).toFixed(1) + " " + c.toFixed(1) + '"/>';
    return '<div class="ring' + (cls ? " " + cls : "") + '"><svg viewBox="0 0 ' + size + " " + size + '" aria-hidden="true"><circle class="t" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" stroke-width="' + stroke + '"/>' + arc + "</svg>" +
      '<b class="' + (v === null || v === undefined ? "na" : lv) + '">' + pct(v) + "</b></div>";
  }
  function gauge(label, ic, v, sub, size, stroke) {
    return '<div class="gauge" role="img" aria-label="' + label + " " + pct(v) + (sub ? "，" + sub : "") + '">' + ring(v, size || 64, stroke || 7) +
      '<span class="gauge__l">' + label + "</span>" + (sub ? '<span class="gauge__s">' + sub + "</span>" : "") + "</div>";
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
      '<path class="down-a" d="' + path(down, true) + '"/><path class="down-l" d="' + path(down) + '"/>' + (up ? '<path class="up-l" d="' + path(up) + '"/>' : "") + "</svg>";
  }
  function donut(parts, total, size) {
    var r = size / 2 - 9, c = 2 * Math.PI * r, off = 0;
    var arcs = parts.filter(function (p) { return p.n > 0; }).map(function (p) {
      var len = p.n / total * c;
      var s = '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + p.color + '" stroke-width="12" stroke-dasharray="' + Math.max(0, len - 1.5).toFixed(2) + " " + c.toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"/>';
      off += len;
      return s;
    }).join("");
    return '<svg viewBox="0 0 ' + size + " " + size + '" aria-hidden="true"><circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--track)" stroke-width="12"/>' + arcs + "</svg>";
  }
  function hist(values) {
    var bins = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    values.forEach(function (v) { bins[Math.min(9, Math.floor(v / 10))]++; });
    var max = Math.max.apply(null, bins.concat([1]));
    return '<svg viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">' + bins.map(function (b, i) {
      var h = b ? Math.max(2, b / max * 42) : 1.5;
      var cls = !b ? "empty" : i >= 9 ? "lv-bad" : i >= 7 ? "lv-warn" : "";
      return '<rect x="' + (i * 10 + 0.8) + '" y="' + (44 - h) + '" width="8.4" height="' + h + '" rx="1" class="' + cls + '"/>';
    }).join("") + "</svg>";
  }
  function bar(p, cls) { return '<span class="bar"><i class="' + (cls || "") + '" style="width:' + Math.max(0, Math.min(100, p)).toFixed(1) + '%"></i></span>'; }

  // Fleet network history (5 minutes at 5 s), seeded so reviews match ---------------------
  function seedFleet() {
    var rx = 0, tx = 0, s = 7;
    nodes.forEach(function (n) { rx += n.rx || 0; tx += n.tx || 0; });
    function r() { s = (s * 16807) % 2147483647; return s / 2147483647; }
    fleetNet.down = []; fleetNet.up = [];
    for (var i = 0; i < 60; i++) {
      fleetNet.down.push(rx * (0.78 + r() * 0.3 + (i > 38 && i < 44 ? 0.35 : 0)));
      fleetNet.up.push(tx * (0.8 + r() * 0.3));
    }
    fleetNet.down[59] = rx; fleetNet.up[59] = tx;
  }

  // Overview band (shared by every direction) ---------------------------------------
  function renderOverview() {
    var c = counts(nodes);
    var parts = [
      { k: "online", label: "在线", n: c.online, color: STATE_COLOR.online },
      { k: "offline", label: "离线", n: c.offline, color: STATE_COLOR.offline },
      { k: "maintenance", label: "维护中", n: c.maintenance, color: STATE_COLOR.maintenance },
      { k: "never", label: "从未上报", n: c.never, color: STATE_COLOR.never },
      { k: "rented", label: "已出租", n: c.rented, color: STATE_COLOR.rented }
    ];
    var off = nodes.filter(function (n) { return n.status === "offline"; });
    var others = nodes.filter(function (n) { return n.status !== "offline" && attention(n); }).length;
    var verdict;
    if (off.length) {
      var longest = Math.max.apply(null, off.map(function (n) { return n.seenAgo; }));
      var names = off.slice().sort(function (a, b) { return b.seenAgo - a.seenAgo; }).slice(0, 3).map(function (n) { return esc(n.name); }).join("、") + (off.length > 3 ? " 等" : "");
      verdict = '<div class="verdict">' + icon("triangle-alert") + '<div><button type="button" data-status-set="offline">' + off.length + " 台离线，最久 " + dur(longest) + "</button>" +
        '<p class="verdict__names">' + names + "</p>" +
        (others ? '<button type="button" class="verdict__more" data-status-set="attention">另有 ' + others + " 台需处理</button>" : "") + "</div></div>";
    } else if (others) {
      verdict = '<p class="verdict">' + icon("triangle-alert") + '<span><button type="button" data-status-set="attention">' + others + " 台需处理</button></span></p>";
    } else {
      verdict = '<p class="verdict ok">' + icon("circle-check") + "<span>全部节点运行正常</span></p>";
    }
    var p1 = '<section class="panel" aria-labelledby="ov-status"><h2 class="panel__h" id="ov-status">' + icon("server") + '节点状态<span class="aside">共 ' + nodes.length + " 台</span></h2>" +
      '<div class="donut-row"><div class="donut" role="img" aria-label="' + c.online + " 台在线，共 " + nodes.length + ' 台">' + donut(parts, nodes.length, 104) +
      '<div class="donut__c"><b class="big">' + c.online + "</b><span>在线</span></div></div>" +
      '<ul class="legend">' + parts.map(function (p) {
        return '<li class="' + (p.n ? "" : "zero") + '"><span class="sw" style="background:' + p.color + '"></span>' + p.label + "<b>" + p.n + "</b></li>";
      }).join("") + "</ul></div>" + verdict + "</section>";

    var p2 = '<section class="panel" aria-labelledby="ov-net" id="ov-net-panel">' + netPanelInner() + "</section>";

    var online = nodes.filter(function (n) { return n.status === "online"; });
    function trio(label, ic, get) {
      var vals = online.map(get).filter(function (v) { return v !== null; });
      var avg = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : null;
      var hot = vals.filter(function (v) { return v > 90; }).length;
      return '<div class="hist" role="img" aria-label="' + label + " 平均 " + pct(avg) + "，" + hot + ' 台超过 90%"><div class="hist__h"><span>' + label + "</span><b>" + pct(avg) + "</b></div>" + hist(vals) +
        '<div class="hist__f"><span>0</span><span>100%</span></div><p class="hist__n">' + (hot ? '<span class="lv-bad">' + hot + " 台 &gt; 90%</span>" : "无 &gt; 90%") + "</p></div>";
    }
    var p3 = '<section class="panel" aria-labelledby="ov-res"><h2 class="panel__h" id="ov-res">' + icon("gauge") + '资源分布<span class="aside">平均 · 节点数分布</span></h2>' +
      '<div class="hist-trio fill">' + trio("CPU", "cpu", function (n) { return n.cpu; }) + trio("内存", "memory-stick", memPct) + trio("磁盘", "hard-drive", function (n) { return n.disk; }) + "</div></section>";

    var total = 0;
    nodes.forEach(function (n) { total += n.period || 0; });
    var byRegion = regions(nodes).map(function (g) { var s = 0; g.nodes.forEach(function (n) { s += n.period || 0; }); return { name: g.name, v: s }; })
      .sort(function (a, b) { return b.v - a.v; }).slice(0, 5);
    var top = byRegion.length ? byRegion[0].v : 1;
    var p4 = '<section class="panel" aria-labelledby="ov-traffic"><h2 class="panel__h" id="ov-traffic">' + icon("arrow-down-up") + '本周期流量<span class="aside">按地区</span></h2>' +
      '<div><b class="big">' + bytes(total) + "</b></div>" +
      '<ul class="bars fill">' + byRegion.map(function (r) { return "<li><span>" + esc(r.name) + "</span>" + bar(r.v / top * 100) + "<b>" + bytes(r.v) + "</b></li>"; }).join("") + "</ul></section>";

    $("overview").innerHTML = p1 + p2 + p3 + p4;
  }
  function netPanelInner() {
    var d = fleetNet.down, u = fleetNet.up;
    var peak = Math.max.apply(null, d.concat(u));
    return '<h2 class="panel__h" id="ov-net">' + icon("activity") + '实时网络<span class="aside">峰值 ' + rate(peak) + "</span></h2>" +
      '<div class="rates"><span class="rate rate--down">' + icon("arrow-down") + "<b class=\"big\">" + rate(d[d.length - 1]) + "</b><span>下行</span></span>" +
      '<span class="rate rate--up">' + icon("arrow-up") + "<b class=\"big\">" + rate(u[u.length - 1]) + "</b><span>上行</span></span></div>" +
      '<div class="fill">' + area(d, u, 300, 92, true) + '</div><div class="axis-row"><span>5 分钟前</span><span>现在</span></div>';
  }

  // Shared bits --------------------------------------------------------------------
  function statusSeg() {
    var att = nodes.filter(attention).length, off = nodes.filter(function (n) { return n.status === "offline"; }).length;
    return [["all", "全部", nodes.length], ["attention", "需处理", att], ["offline", "离线", off]].map(function (o) {
      return '<button type="button" data-status-set="' + o[0] + '" aria-pressed="' + (ui.status === o[0]) + '">' + o[1] + ' <span class="n">' + o[2] + "</span></button>";
    }).join("");
  }
  function regionChips() {
    var list = nodes.filter(function (n) { return matches(n, true); });
    return '<button type="button" class="chip" data-region="" aria-pressed="' + (ui.region === "") + '">' + icon("earth") + '全部地区 <span class="n">' + list.length + "</span></button>" +
      regions(nodes).map(function (g) {
        var n = g.nodes.filter(function (x) { return matches(x, true); }).length;
        var off = g.nodes.filter(function (x) { return x.status === "offline" && matches(x, true); }).length;
        return '<button type="button" class="chip" data-region="' + g.code + '" aria-pressed="' + (ui.region === g.code) + '">' + esc(g.name) + ' <span class="n">' + n + "</span>" + (off && ui.status !== "offline" ? '<span class="bad">' + off + " 离线</span>" : "") + "</button>";
      }).join("");
  }
  function nodeLink(n) { return "#node-" + n.id; }

  // Direction A: cards ----------------------------------------------------------------
  function card(n, grouped) {
    var lv = cardLevel(n);
    var live = n.status === "online";
    var head = '<div class="card__id"><div class="card__h"><span class="dot" data-s="' + n.status + '" aria-hidden="true"></span><b title="' + esc(n.name) + '">' + esc(n.name) + "</b>" + (grouped ? "" : '<span class="cc">' + n.region + "</span>") +
      (live ? '<span class="end">已运行 ' + uptime(n.uptime).replace(/ \d+ 小时$/, "") + "</span>" : '<span class="end st" data-s="' + n.status + '">' + stateText(n) + "</span>") + "</div>";
    var meta = '<div class="card__meta"><span>' + (n.os ? esc(n.os.replace(/ GNU\/Linux/, "").replace(/ \(.*\)/, "")) + " · " + n.virt + " · " + n.arch : "未知系统") + "</span>" +
      (n.ipv4 ? '<span class="pill">IPv4</span>' : "") + (n.ipv6 ? '<span class="pill">IPv6</span>' : "") + "</div></div>";
    var body;
    if (live) {
      body = '<div class="gauges">' + gauge("CPU", "cpu", n.cpu, n.cores + " 核") + gauge("内存", "memory-stick", memPct(n), bytes(n.memTotal)) + gauge("磁盘", "hard-drive", n.disk, "") + "</div>" +
        '<div class="net"><div class="net__h"><span class="d">' + icon("arrow-down", "ic--sm") + rate(n.rx) + '</span><span class="u">' + icon("arrow-up", "ic--sm") + rate(n.tx) + '</span><span class="label">1 小时</span></div>' + area(n.spark, null, 280, 36) + "</div>";
    } else {
      var note = n.status === "offline" ? "没有实时数据" : n.status === "never" ? "安装后尚未上报" : STATE[n.status];
      body = '<div class="note" data-s="' + n.status + '">' + note + "</div>";
    }
    var q = quotaPct(n);
    var qcls = q === null ? "" : q >= 100 ? "lv-bad" : q >= 90 ? "lv-warn" : "";
    var foot = '<div class="card__f">' +
      (n.quota ? '<span class="quota">' + icon("arrow-down-up", "ic--sm") + bar(q, qcls) + '<span class="' + (qcls ? qcls + "-t" : "") + '">' + bytes(n.period) + " / " + bytes(n.quota) + "</span></span>"
        : "<span>" + icon("arrow-down-up", "ic--sm") + bytes(n.period) + '<span class="na">本周期</span></span>') +
      "<span" + (expLevel(n) ? ' class="' + expLevel(n) + '-t"' : "") + ">" + icon("calendar-clock", "ic--sm") + expText(n) + "</span>" +
      (n.cost ? "<span>" + icon("wallet", "ic--sm") + n.cost.currency + n.cost.amount + " / " + n.cost.cycle + "</span>" : "") + "</div>";
    return '<a class="card" href="' + nodeLink(n) + '" data-id="' + n.id + '"' + (lv ? ' data-lv="' + lv + '"' : "") + ' data-part="node-card">' + head + meta + body + foot + "</a>";
  }
  function listTable(list) {
    return '<div class="tbl-wrap"><table class="tbl" data-part="node-table"><thead><tr><th class="c-name">节点</th><th class="c-m">CPU</th><th class="c-m">内存</th><th class="c-m">磁盘</th><th class="c-net">网络 · 1 小时</th><th class="c-exp r">到期</th></tr></thead><tbody>' +
      list.map(function (n) {
        var live = n.status === "online";
        function m(v, l) { return live ? '<div class="mbar">' + bar(v === null ? 0 : v, level(v)) + '<span data-l="' + l + '" class="' + (level(v) ? level(v) + "-t" : "") + '">' + pct(v) + "</span></div>" : '<span class="na">–</span>'; }
        return '<tr data-id="' + n.id + '"><td class="c-name"><div class="nm"><span class="dot" data-s="' + n.status + '" aria-hidden="true"></span><a href="' + nodeLink(n) + '" title="' + esc(n.name) + '">' + esc(n.name) + '</a><span class="cc">' + n.region + "</span>" +
          (live ? "" : '<span class="st" data-s="' + n.status + '">' + stateText(n) + "</span>") + "</div></td>" +
          "<td>" + m(n.cpu, "CPU") + "</td><td>" + m(memPct(n), "内存") + "</td><td>" + m(n.disk, "磁盘") + "</td>" +
          '<td class="c-net">' + (live ? '<div class="netcell"><span class="inline">' + icon("arrow-down", "ic--sm rate--down") + rate(n.rx) + " " + icon("arrow-up", "ic--sm rate--up") + rate(n.tx) + "</span>" + area(n.spark, null, 84, 24) + "</div>" : '<span class="na">–</span>') + "</td>" +
          '<td class="c-exp r' + (expLevel(n) ? " " + expLevel(n) + "-t" : "") + '">' + (n.expires === null ? '<span class="na">–</span>' : expText(n)) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }
  function renderCards(list) {
    $("c-regions").innerHTML = regionChips();
    $("c-status").innerHTML = statusSeg();
    $("c-view").innerHTML = '<button type="button" data-view="grid" aria-pressed="' + (ui.view === "grid") + '" aria-label="卡片">' + icon("layout-grid") + '</button><button type="button" data-view="list" aria-pressed="' + (ui.view === "list") + '" aria-label="列表">' + icon("list") + "</button>";
    if (ui.view === "list") { $("c-body").innerHTML = list.length ? listTable(ordered(list)) : ""; return; }
    if (ui.region || ui.status !== "all" || ui.q) { $("c-body").innerHTML = '<div class="grid">' + ordered(list).map(function (n) { return card(n, false); }).join("") + "</div>"; return; }
    $("c-body").innerHTML = regions(list).map(function (g) {
      var on = g.nodes.filter(function (n) { return n.status === "online"; }).length;
      var off = g.nodes.filter(function (n) { return n.status === "offline"; }).length;
      return '<h2 class="region-h"><span class="cc">' + g.code + "</span>" + esc(g.name) +  ' <span class="n">' + on + " 在线 · 共 " + g.nodes.length + "</span>" + (off ? '<span class="bad">' + off + " 台离线</span>" : "") + "</h2>" +
        '<div class="grid">' + ordered(g.nodes).map(function (n) { return card(n, true); }).join("") + "</div>";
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

  // Live: the fleet network chart advances every 5 s; nothing animates. ------------------
  function tick() {
    var d = fleetNet.down, u = fleetNet.up;
    d.push(d[d.length - 1] * (0.85 + Math.random() * 0.3)); d.shift();
    u.push(u[u.length - 1] * (0.85 + Math.random() * 0.3)); u.shift();
    var p = $("ov-net-panel");
    if (p) p.innerHTML = netPanelInner();
  }

  // Events --------------------------------------------------------------------------------
  doc.addEventListener("click", function (e) {
    var t = e.target, b;
    if ((b = t.closest("[data-status-set]"))) { ui.status = b.getAttribute("data-status-set"); return render(); }
    if ((b = t.closest("[data-region]"))) { ui.region = b.getAttribute("data-region"); return render(); }
    if ((b = t.closest("[data-view]"))) { ui.view = b.getAttribute("data-view"); return render(); }
    if (t.closest("#clear-filters")) { ui.q = ""; ui.region = ""; ui.status = "all"; return render(); }
    if (t.closest("#theme-toggle")) {
      var cur = win.pfuiParams.get().theme;
      var next = cur === "system" ? "light" : cur === "light" ? "dark" : "system";
      win.pfuiParams.apply({ theme: next }, { updateUrl: true });
      t.closest("#theme-toggle").setAttribute("aria-label", "明暗切换：" + { system: "跟随系统", light: "浅色", dark: "深色" }[next]);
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
    if (d.state === "no-match") ui.q = "不存在的节点";
    if (tickTimer) { win.clearInterval(tickTimer); tickTimer = null; }
    if (ready.hidden) { ["overview", "c-body"].forEach(function (id) { $(id).innerHTML = ""; }); return; }
    render();
    if (!failing) tickTimer = win.setInterval(tick, 5000);
  });
  if (win.pfuiParams) win.pfuiParams.apply();
})(document, window);
