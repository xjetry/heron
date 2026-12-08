import { useQuery } from "@connectrpc/connect-query";
import { Link } from "react-router";
import { errorBanner, queryGate } from "../api/queryGate";
import { AdminService } from "../gen/heron/v1/admin_pb";
import { useNodeList } from "../api/useNodeList";
import { EventFeed, useAlertEvents, filtersFromParams, paramsWithFilters, matchesFilters, type EventFilters } from "../components/EventFeed";
import { PageHeader } from "../components/PageHeader";
import { ruleLabel, TRANSITIONS } from "../lib/alerts";
import { withId } from "../lib/ids";
import { DateInput } from "../components/DateInput";
import { Select, type SelectOption } from "../components/Select";
import { isDate } from "../lib/format";
import { useSyncedSearchParams } from "../lib/useSyncedSearchParams";

export function AlertEvents() {
  const [params, setParams] = useSyncedSearchParams();
  const raw = params.get("node");
  // 无效参数不能退化成"全部节点"——那是放宽；直接报错，不发请求。
  const valid = raw === null || /^[1-9]\d*$/.test(raw);
  const nodeId = raw !== null && valid ? BigInt(raw) : 0n;
  const nodes = useNodeList({});
  const channels = useQuery(AdminService.method.listNotifyChannels, {});
  const rules = useQuery(AdminService.method.listAlertRules, {});
  const events = useAlertEvents(valid ? nodeId : null);
  const filters = filtersFromParams(params);
  const setFilters = (next: EventFilters) => setParams((current) => paramsWithFilters(current, next));
  if (!valid) return <p role="alert" className="error">节点参数 {raw} 无效。<Link to="/events">查看全部事件</Link></p>;
  // 外壳（标题、筛选、节点名）只依赖节点列表；事件列表是页内区域，区域未就绪不卸载外壳与筛选焦点。
  const shell = queryGate(nodes);
  if (!shell.ready) return shell.loading ?? errorBanner(...shell.errors);
  const nodeList = shell.data.nodes;
  const nodeName = (id: bigint) => id === 0n ? "系统" : nodeList.find((n) => n.id === id)?.name ?? `节点 #${id}`;
  // 渠道只提供名称：它的失败只进横幅，不阻断事件；名称缺失时按编号回退。
  const channelName = (id: bigint) => channels.data?.channels.find((c) => c.id === id)?.name ?? `渠道 #${id}`;
  const ruleName = (id: bigint) => ruleLabel(id, rules.data?.rules);
  const nodeOptions: SelectOption<string>[] = [
    { value: "0", label: "全部节点" },
    ...nodeList.map((n) => ({ value: String(n.id), label: withId(n.name, n.id) })),
    ...(nodeId !== 0n && !nodeList.some((n) => n.id === nodeId) ? [{ value: String(nodeId), label: nodeName(nodeId) }] : []),
  ];
  const ruleOptions: SelectOption<string>[] = [
    { value: "", label: "全部规则" },
    ...(rules.data?.rules.map((r) => ({ value: String(r.id), label: withId(r.name, r.id) })) ?? []),
    ...(filters.ruleId !== null && !rules.data?.rules.some((r) => r.id === filters.ruleId) ? [{ value: String(filters.ruleId), label: ruleName(filters.ruleId) }] : []),
  ];
  const filtered = nodeId !== 0n || filters.ruleId !== null || filters.transition !== null || filters.from !== "" || filters.to !== "";
  return (
    <section>
      <PageHeader title="告警事件" />
      <div className="filter-row" role="group" aria-label="筛选">
      <Select label="节点" value={String(nodeId)} options={nodeOptions} onChange={(next) => {
        const params2 = paramsWithFilters(params, filters);
        if (next === "0") params2.delete("node"); else params2.set("node", next);
        setParams(params2);
      }} />
      <Select label="规则" value={filters.ruleId === null ? "" : String(filters.ruleId)} options={ruleOptions} onChange={(next) => setFilters({ ...filters, ruleId: next ? BigInt(next) : null })} />
      <Select label="变化" value={filters.transition ?? ""} options={[{ value: "", label: "全部" }, ...Object.entries(TRANSITIONS).map(([value, label]) => ({ value, label }))]} onChange={(next) => setFilters({ ...filters, transition: next || null })} />
      {/* URL 里只放完整日期：没填完的值留在控件各段里显示，不写进地址，也不参与筛选。 */}
      <DateInput label="起始日期" caption="起始日期" value={filters.from} onChange={(from) => { if (from === "" || isDate(from)) setFilters({ ...filters, from }); }} />
      <DateInput label="结束日期" caption="结束日期" value={filters.to} onChange={(to) => { if (to === "" || isDate(to)) setFilters({ ...filters, to }); }} />
      {filtered && <button type="button" className="link" onClick={() => {
        const next = paramsWithFilters(params, { ruleId: null, transition: null, from: "", to: "" });
        next.delete("node");
        setParams(next);
      }}>清除筛选</button>}
      </div>
      {errorBanner(nodes.error, events.error, channels.error, rules.error)}
      <EventFeed events={events} nodeName={nodeName} channelName={channelName} rules={rules.data?.rules} visible={(ev) => matchesFilters(ev, filters)} />
    </section>
  );
}
