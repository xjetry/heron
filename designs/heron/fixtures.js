/*
 * Synthetic, sanitized fixtures for the public overview prototype.
 * Every name, tag, price and provider here is invented; nothing comes from a
 * real deployment. Generation is seeded so every review sees the same data.
 *
 * demo   167 nodes shaped like a mid-size fleet: 13 offline (3 minutes to
 *        2 days), 1 rented, a few high-usage and expiring nodes.
 * worst  260 nodes, 120 in one region, failures spread over the first rows:
 *        60-character mixed CJK/Latin names, a one-letter name, missing
 *        readings, never reported, maintenance, expired, no tags, a dozen tags,
 *        huge rates and traffic, no billing, no quota, over quota.
 * calm   24 nodes, all online: the "nothing to do" first view.
 */
(function (win) {
  "use strict";

  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var REGIONS = [
    { code: "JP", name: "日本", cities: ["tyo", "osa"] },
    { code: "US", name: "美国", cities: ["lax", "sjc", "nyc"] },
    { code: "SG", name: "新加坡", cities: ["sgp"] },
    { code: "HK", name: "中国香港", cities: ["hkg"] },
    { code: "TW", name: "中国台湾", cities: ["tpe"] },
    { code: "DE", name: "德国", cities: ["fra"] },
    { code: "KR", name: "韩国", cities: ["sel"] },
    { code: "GB", name: "英国", cities: ["lon"] },
    { code: "NL", name: "荷兰", cities: ["ams"] }
  ];
  var BRANDS = ["Alder", "北岸", "Kite", "青石", "Morrow", "Lumen", "远山", "Tern", "Quill", "白鹭"];
  var PLANS = ["mini", "lite", "pro", "edge", "flash", "tier1", "预购L", "26秋M", "大盘", "premium"];
  var TAGS = ["生产", "测试", "线路", "备份", "家人", "CN2", "IPLC", "大带宽"];
  var OS = ["Debian GNU/Linux 13 (trixie)", "Debian GNU/Linux 12 (bookworm)", "Ubuntu 24.04.3 LTS", "Alpine Linux v3.22", "Rocky Linux 9.6"];
  var CUR = [["US$", 1], ["€", 1], ["¥", 7], ["HK$", 8]];
  var GiB = 1073741824;

  function pick(r, list) { return list[Math.floor(r() * list.length)]; }

  function spark(r, base, spike) {
    var out = [];
    var v = base;
    for (var i = 0; i < 60; i++) {
      v = Math.max(0, v * (0.85 + r() * 0.3) + (r() < 0.04 ? base * spike * r() : 0));
      out.push(Math.round(v));
    }
    return out;
  }

  function makeNode(r, id, region, i) {
    var city = pick(r, region.cities);
    var cores = pick(r, [1, 1, 2, 2, 2, 4, 4, 8]);
    var memTotal = pick(r, [0.5, 1, 1, 2, 2, 4, 4, 8, 16]) * GiB * 0.95;
    var rx = Math.round(Math.pow(10, 2 + r() * 4));
    var cur = pick(r, CUR);
    var hasBill = r() < 0.85;
    var tagCount = Math.floor(r() * 3);
    var tags = [];
    for (var t = 0; t < tagCount; t++) {
      var tag = pick(r, TAGS);
      if (tags.indexOf(tag) === -1) tags.push(tag);
    }
    return {
      id: id,
      name: pick(r, BRANDS) + " " + city + "-" + pick(r, PLANS) + (r() < 0.3 ? " " + (i + 1) : ""),
      region: region.code,
      regionName: region.name,
      tags: tags,
      os: pick(r, OS),
      virt: pick(r, ["kvm", "kvm", "vm", "lxc"]),
      arch: r() < 0.85 ? "amd64" : "arm64",
      ipv4: r() < 0.95,
      ipv6: r() < 0.7,
      status: "online",
      seenAgo: Math.floor(r() * 8),
      cpu: +(r() < 0.9 ? r() * 12 : 20 + r() * 50).toFixed(1),
      cores: cores,
      memUsed: memTotal * (0.08 + r() * 0.45),
      memTotal: memTotal,
      disk: +(2 + r() * 40).toFixed(1),
      load: +(r() * cores * 0.3).toFixed(2),
      rx: rx,
      tx: Math.round(rx * (0.4 + r() * 0.9)),
      period: Math.round(Math.pow(10, 8 + r() * 4)),
      quota: r() < 0.35 ? pick(r, [500, 1000, 2000, 3000]) * GiB : null,
      cost: hasBill ? { amount: +(cur[1] * (3 + r() * 60)).toFixed(2), currency: cur[0], cycle: pick(r, ["月", "年", "年", "季"]) } : null,
      expires: hasBill ? Math.floor(20 + r() * 330) : null,
      uptime: Math.floor(3600 * (2 + r() * 2000)),
      spark: spark(r, rx, 6)
    };
  }

  function fleet(seed, counts) {
    var r = rng(seed);
    var nodes = [];
    var id = 1;
    REGIONS.forEach(function (region) {
      var n = counts[region.code] || 0;
      for (var i = 0; i < n; i++) nodes.push(makeNode(r, id++, region, i));
    });
    return nodes;
  }

  function offline(n, ago) {
    n.status = "offline";
    n.seenAgo = ago;
    n.cpu = null; n.memUsed = null; n.disk = null; n.load = null; n.rx = null; n.tx = null;
    n.spark = n.spark.map(function (v, i) { return i > 60 - Math.min(60, ago / 60) ? null : v; });
  }

  // demo -----------------------------------------------------------------
  var demo = fleet(20261202, { JP: 46, US: 30, SG: 22, HK: 18, TW: 14, KR: 9, DE: 12, GB: 8, NL: 8 });
  [[3, 172800], [9, 50400], [17, 7260], [31, 3900], [48, 2400], [52, 1800], [60, 1320], [77, 660], [88, 420], [101, 360], [120, 300], [140, 240], [161, 180]]
    .forEach(function (p) { offline(demo[p[0]], p[1]); });
  demo[25].status = "rented"; demo[25].cost = null; demo[25].expires = null;
  demo[6].cpu = 97.2; demo[70].memUsed = demo[70].memTotal * 0.93;
  demo[40].disk = 81.5; demo[110].cpu = 76.4;
  demo[12].expires = 4; demo[94].expires = 11; demo[133].expires = -2;
  demo[58].quota = 1000 * GiB; demo[58].period = 940 * GiB;

  // worst ----------------------------------------------------------------
  var worst = fleet(7, { JP: 120, US: 40, SG: 30, HK: 20, TW: 15, KR: 10, DE: 10, GB: 10, NL: 5 });
  worst[0].name = "北岸数据中心 東京第三機房 tyo-xtom-premium-dualstack-测试用超长名称-2026秋季";
  worst[0].tags = TAGS.concat(["临时", "迁移中", "不要删", "长期观察"]);
  worst[1].name = "K";
  worst[2].status = "never"; worst[2].cpu = null; worst[2].memUsed = null; worst[2].disk = null; worst[2].load = null; worst[2].rx = null; worst[2].tx = null; worst[2].uptime = null; worst[2].os = null; worst[2].spark = worst[2].spark.map(function () { return null; });
  worst[3].status = "maintenance";
  offline(worst[4], 86400 * 41);
  worst[5].cpu = 100; worst[5].memUsed = worst[5].memTotal; worst[5].disk = 99.9; worst[5].load = 31.88;
  worst[6].expires = -365; worst[7].expires = 0; worst[8].expires = 1;
  worst[9].rx = 10.4 * GiB; worst[9].tx = 9.8 * GiB; worst[9].period = 1.2 * 1024 * 1024 * GiB; worst[9].quota = 1024 * 1024 * GiB;
  worst[10].cost = null; worst[10].expires = null; worst[10].quota = null; worst[10].tags = [];
  worst[11].quota = 500 * GiB; worst[11].period = 731 * GiB;
  worst[12].cpu = null;
  worst[13].status = "rented"; worst[13].cost = null; worst[13].expires = null;
  worst[14].name = "pve-node-with-a-very-long-unbroken-hostname-like-name-0000001";
  for (var w = 20; w < 60; w += 3) offline(worst[w], 60 * (w * 7));

  // calm -----------------------------------------------------------------
  var calm = fleet(42, { JP: 8, SG: 6, US: 6, DE: 4 });

  win.FIXTURES = {
    demo: { nodes: demo },
    worst: { nodes: worst },
    calm: { nodes: calm }
  };
})(window);
