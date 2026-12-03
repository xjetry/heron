// System preview: renders the same sample in light and dark and measures contrast
// from the colours the browser actually resolves. Preview-only.
(function (doc) {
  "use strict";
  var PAIRS = [
    ["--text", "--surface", 4.5], ["--text-2", "--surface", 4.5], ["--text-3", "--surface", 4.5], ["--text-3", "--bg", 4.5], ["--text-3", "--surface-2", 4.5],
    ["--accent", "--surface", 4.5], ["--on-accent", "--accent", 4.5], ["--text", "--accent-soft", 4.5],
    ["--ok-ink", "--surface", 4.5], ["--warn-ink", "--surface", 4.5], ["--bad-ink", "--surface", 4.5], ["--maint-ink", "--surface", 4.5], ["--idle-ink", "--surface", 4.5],
    ["--bad-ink", "--bad-soft", 4.5], ["--warn-ink", "--warn-soft", 4.5], ["--ok-ink", "--ok-soft", 4.5], ["--maint-ink", "--maint-soft", 4.5], ["--warn-ink", "--bg", 4.5],
    ["--control-line", "--surface", 3], ["--accent", "--surface", 3], ["--ok", "--surface", 3], ["--bad", "--surface", 3], ["--warn", "--surface", 3], ["--idle", "--surface", 3],
    ["--flow-down", "--surface", 3], ["--flow-up", "--surface", 3], ["--maint", "--surface", 3], ["--accent", "--track", 3]
  ];
  function rgb(el, v) {
    el.style.color = "var(" + v + ")";
    var s = getComputedStyle(el).color, m;
    if ((m = s.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/))) return [+m[1] * 255, +m[2] * 255, +m[3] * 255];
    m = s.match(/[\d.]+/g);
    return [+m[0], +m[1], +m[2]];
  }
  function lum(c) {
    var a = c.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  }
  var tpl = doc.getElementById("col");
  ["light", "dark"].forEach(function (theme) {
    var node = tpl.content.cloneNode(true);
    var col = node.querySelector(".pv-col");
    col.setAttribute("data-theme", theme);
    col.querySelector(".pv-theme").textContent = theme === "light" ? "浅色" : "深色";
    col.querySelectorAll("[data-sw]").forEach(function (s) { s.style.setProperty("--c", "var(" + s.getAttribute("data-sw") + ")"); });
    tpl.parentNode.appendChild(node);
    var probe = doc.createElement("i");
    col.appendChild(probe);
    col.querySelector(".pv-contrast tbody").innerHTML = PAIRS.map(function (p) {
      var a = lum(rgb(probe, p[0])), b = lum(rgb(probe, p[1]));
      var r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      return "<tr><td>" + p[0] + "</td><td>" + p[1] + '</td><td class="' + (r < p[2] ? "fail" : "") + '">' + r.toFixed(2) + "</td><td>" + p[2] + "</td></tr>";
    }).join("");
    probe.remove();
  });
})(document);
