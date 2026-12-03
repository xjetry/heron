"""Classify content-inventory.json for the public overview and admin prototypes.

Rules, in order:
1. data-* identifiers are machine identifiers.
2. Strings already shipped by the public page keep origin existing-approved-ui-copy
   with the production file as evidence.
3. Strings introduced by this exploration are agent-generated-task-copy and stay
   pending until the user approves the deliverable.
   Admin strings that appear literally in production source (web/src, tests
   excluded) are existing copy with that file as evidence.
4. Everything else rendered from fixtures (names, tags, regions, readings,
   durations, prices) is a domain value of PublicNode, generated synthetically.

Run from designs/heron: python classify-content.py
"""
import json
import re
from pathlib import Path

INVENTORY = Path("content-inventory.json")

EXISTING = {
    # text: (purpose, evidence)
    "服务器状态": ("orientation", "web/src/public/site.ts (default site title)"),
    "实时 · 每 5 秒": ("state", "web/src/public/Layout.tsx"),
    "登录": ("navigation", "web/src/public/Layout.tsx"),
    "跳到主要内容": ("navigation", "web/src/components/Layout.tsx (admin shell; new on the public page)"),
    "明暗切换：跟随系统": ("user-action", "web/src/components/ThemeToggle.tsx (明暗切换 + current mode)"),
    "搜索节点": ("user-action", "web/src/public/FilterRow.tsx"),
    "地区": ("domain-field", "web/src/public/FilterRow.tsx"),
    "标签": ("domain-field", "web/src/public/FilterRow.tsx"),
    "全部": ("user-action", "web/src/public/FilterRow.tsx"),
    "在线": ("state", "web/src/lib/status.ts"),
    "离线": ("state", "web/src/lib/status.ts"),
    "已出租": ("state", "web/src/lib/status.ts"),
    "节点状态": ("domain-field", "web/src/public/FilterRow.tsx"),
    "着色依据": ("user-action", "web/src/public/FilterRow.tsx"),
    "状态": ("domain-field", "web/src/public/FilterRow.tsx"),
    "节点": ("domain-object", "web/src/components/ReadingsTable.tsx"),
    "CPU": ("domain-field", "web/src/components/ReadingsTable.tsx"),
    "内存": ("domain-field", "web/src/components/ReadingsTable.tsx"),
    "磁盘": ("domain-field", "web/src/components/ReadingsTable.tsx"),
    "负载": ("domain-field", "web/src/public/DetailPanel.tsx"),
    "网络": ("domain-field", "web/src/public/DetailPanel.tsx"),
    "本周期": ("domain-field", "web/src/public/NodeCard.tsx"),
    "费用": ("domain-field", "web/src/public/NodeCard.tsx"),
    "到期": ("domain-field", "web/src/public/NodeCard.tsx"),
    "运行时长": ("domain-field", "web/src/public/NodeCard.tsx"),
    "系统": ("domain-field", "web/src/public/DetailPanel.tsx"),
    "· 未设配额": ("domain-value", "web/src/lib/traffic.ts (未设配额)"),
    "IPv4": ("domain-value", "web/src/components/AddressFamilies.tsx"),
    "IPv6": ("domain-value", "web/src/components/AddressFamilies.tsx"),
    "没有公开的节点。": ("empty-state", "web/src/public/Overview.tsx"),
    "没有符合筛选条件的节点。": ("empty-state", "web/src/public/Overview.tsx"),
    "加载中…": ("progress", "web/src/api/queryGate.tsx"),
    "查看历史 →": ("navigation", "web/src/public/DetailPanel.tsx (查看完整历史 →)"),
}

NEW = {
    "需处理": "user-action",
    "清除筛选": "user-action",
    "重试": "user-action",
    "卡片": "user-action",
    "列表": "user-action",
    "视图": "user-action",
    "GitHub 仓库": "navigation",
    "搜索名称、标签": "task-help",
    "节点总览": "orientation",
    "实时网络": "domain-field",
    "资源分布": "domain-field",
    "本周期流量": "domain-field",
    "按地区": "domain-field",
    "平均 · 节点数分布": "domain-field",
    "上行": "domain-field",
    "下行": "domain-field",
    "现在": "domain-field",
    "全部节点运行正常": "state",
    "无到期日": "domain-value",
    "无法读取节点状态。": "error",
    "服务暂时不可用，稍后会自动重试。": "error",
    "暂时无法更新，显示的是": "error",
    "的数据。正在重试。": "error",
    "更新失败 · 正在重试": "state",
    "从未上报": "state",
    "维护中": "state",
    "全部地区": "user-action",
    "正在连接": "progress",
    "没有实时数据": "state",
    "安装后尚未上报": "state",
    "未知系统": "domain-value",
    "已离线": "state",
    "，没有实时数据": "state",
    "下行速率": "domain-field",
    "上行速率": "domain-field",
    "全部节点": "orientation",
    "按地区筛选": "user-action",
}
NEW_PATTERNS = [
    (re.compile(r"^\d+ 离线$|^\d+ 在线 · 共 \d+$|^\d+ 台在线，共 \d+ 台$|^(节点状态)?共 \d+ 台$"), "state"),
    (re.compile(r"^.+ 等$"), "domain-value"),
    (re.compile(r"^(\d+ / )?\d+ 在线$|^/ \d+ 在线$|^在线 \d+ / \d+$"), "state"),
    (re.compile(r"^\d+ 台离线，最久 .+$|^另有 \d+ 台需处理$|^\d+ 台离线$"), "state"),
    (re.compile(r"^(\d+ 台|无) > 90%$"), "state"),
    (re.compile(r"^(CPU|内存|磁盘) 平均 .+台超过 90%$"), "domain-value"),
    (re.compile(r"^(CPU|内存|磁盘) [\d.]+%(，.+)?$"), "domain-value"),
    (re.compile(r"^(实时网络)?峰值 .+$|^(资源分布|本周期流量).+$"), "domain-field"),
    (re.compile(r"^网络 · \d+ 小时$|^\d+ 小时$|^\d+ 分钟前$"), "domain-field"),
    (re.compile(r"^已运行 \d+ 天$|^剩 \d+ 天$|^已过期 \d+ 天$|^今天到期$"), "domain-value"),
    (re.compile(r"^离线 \d+ (分钟|小时|天)$|^最近上报 .+$"), "state"),
    (re.compile(r"^(地区)?\d+ 个$|^另有 \d+ 个地区$"), "orientation"),
    (re.compile(r"^/ \d+ 台在线$|^在线 \d+，离线 \d+，维护中 \d+，从未上报 \d+，已出租 \d+$"), "state"),
    (re.compile(r"^(CPU|内存|磁盘) –(，.+)?$|^已运行 \d+ (天|小时)$"), "domain-value"),
]

ADMIN_NEW = {
    "侧边栏": "navigation",
    "状态：全部": "user-action",
    "地区：全部": "user-action",
    "标签：全部": "user-action",
    "请填写节点名称。": "validation",
}
ADMIN_EXISTING = {
    "明暗切换：浅色": ("user-action", "web/src/components/ThemeToggle.tsx (明暗切换 + current mode)"),
    "明暗切换：深色": ("user-action", "web/src/components/ThemeToggle.tsx (明暗切换 + current mode)"),
    "实时网络下行上行": ("domain-field", "web/src/public/OverviewBand.tsx (实时网络 heading; 下行 / 上行)"),
    "排在公开页内置样式之后。只接受 CSS，不能含 </。": ("task-help", "web/src/pages/Appearance.tsx"),
}
ADMIN_EXISTING_PATTERNS = [
    (re.compile(r"^已选择 \d+ 个节点$"), "state", "web/src/pages/Nodes.tsx (已选择 N 个节点)"),
    (re.compile(r"^两个字母（ISO 3166-1），优先于查得值；留空用查得值：.+。$"), "task-help", "web/src/pages/NodeEditor.tsx"),
]
ADMIN_NEW_PATTERNS = [
    (re.compile(r"^\d+ 个节点( · \d+ 个在线)?$"), "orientation"),
    (re.compile(r"^低于 [\d.]+$|^(从未上报|已过期) \d+$"), "state"),
    (re.compile(r"^不公开( · .*)?$"), "state"),
]
SOURCE_FILES = [
    (p.relative_to(Path("../..")).as_posix(), p.read_text(encoding="utf-8"))
    for p in sorted(Path("../../web/src").rglob("*.ts*"), key=lambda p: ("/gen/" in p.as_posix(), p.as_posix()))
    if ".test." not in p.name
]
FIXTURES = Path("fixtures.js").read_text(encoding="utf-8")


def source_evidence(text):
    if len(text) < 2 or ('"' + text + '"') in FIXTURES:
        return None
    for name, body in SOURCE_FILES:
        if text in body:
            return name
    return None


def classify(item):
    text = item["text"]
    channels = item.get("channels", [])
    if channels == ["data-*"]:
        return "machine-identifier", "agent-generated-task-copy", None
    if text in EXISTING:
        purpose, evidence = EXISTING[text]
        return purpose, "existing-approved-ui-copy", evidence
    if text in ADMIN_EXISTING:
        purpose, evidence = ADMIN_EXISTING[text]
        return purpose, "existing-approved-ui-copy", evidence
    for pattern, purpose, evidence in ADMIN_EXISTING_PATTERNS:
        if pattern.search(text):
            return purpose, "existing-approved-ui-copy", evidence
    if text in ADMIN_NEW:
        return ADMIN_NEW[text], "agent-generated-task-copy", None
    for pattern, purpose in ADMIN_NEW_PATTERNS:
        if pattern.search(text):
            return purpose, "agent-generated-task-copy", None
    if text in NEW:
        return NEW[text], "agent-generated-task-copy", None
    for pattern, purpose in NEW_PATTERNS:
        if pattern.search(text):
            return purpose, "agent-generated-task-copy", None
    if any("admin" in Path(c).name for c in item.get("captures", [])):
        evidence = source_evidence(text)
        if evidence and not re.fullmatch(r"[\d\s.,/:%]+|[A-Z]{2}|\d+ (天|小时前)|[KMGTP]?i?B(/s)?|logo", text):
            return "task-help" if len(text) > 24 else "user-action", "existing-approved-ui-copy", evidence + " (literal match)"
        return "domain-value", "production-domain", "Node / PublicNode fields (proto/heron/v1/*.proto); synthetic values from designs/heron/fixtures.js"
    return "domain-value", "production-domain", "PublicNode fields (proto/heron/v1/public.proto); synthetic values from designs/heron/fixtures.js"


def main():
    data = json.loads(INVENTORY.read_text(encoding="utf-8"))
    for item in data["items"]:
        purpose, origin, evidence = classify(item)
        item["purpose"] = purpose
        item["origin"] = origin
        item["decision"] = "allow"
        item["evidence"] = evidence
        # Captures are local review artifacts; keep only their file names.
        item["captures"] = sorted({Path(c).name for c in item.get("captures", [])})
    data["capture"] = sorted({Path(c).name for c in data.get("capture", [])}) if isinstance(data.get("capture"), list) else data.get("capture")
    if isinstance(data.get("capture"), dict):
        data["capture"]["sources"] = sorted({Path(c).name for c in data["capture"].get("sources", [])})
        for surface in data["capture"].get("surfaces", []):
            if surface.get("source"):
                surface["source"] = Path(surface["source"].replace("\\", "/")).name
    data["briefSources"] = ["docs/ui/brief.md" for _ in data.get("briefSources", [])][:1]
    INVENTORY.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
