import { useState } from "react";
import { DateInput, TimeInput } from "./DateInput";

// 本地日期时刻（YYYY-MM-DDTHH:MM，与原生 datetime-local 的 value 同一格式，不带秒与时区）：一个日期控件加一个时刻控件，
// 都是 DateInput 的分段输入，外观与读法不随浏览器语言变。需要精确到秒时用 DateInput.tsx 里的 DateTimeInput。
//
// 值的约定：两段都空是 ""；否则输出「日期T时刻」，两段各自按 DateInput 的约定给出（填完是补零的标准写法，没填完是原样连起来
// 的各段），调用方据此知道"填了但没填完"。只要有一段有内容，另一段也是必填（表单有效性由各段的 setCustomValidity 拦下）；
// required 时两段都必填。带秒的值（…THH:MM:SS）进来时只取到分。
// 受控同步与 DateInput 相同：只有 value 真的变了、且不是本控件刚发出的值时，才按它重置两段；调用方可以不接受未完成的值。
type Props = { label: string; caption?: string; value: string; onChange: (value: string) => void; required?: boolean; hint?: string; disabled?: boolean };

type Parts = readonly [date: string, time: string];

function split(value: string): Parts {
  const at = value.indexOf("T");
  if (at < 0) return [value, ""];
  const time = value.slice(at + 1);
  return [value.slice(0, at), /^\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(time) ? time.slice(0, 5) : time];
}

const join = ([date, time]: Parts): string => (date === "" && time === "" ? "" : `${date}T${time}`);

// label 是读屏名（两段读作「label 日期」「label 时刻」），caption 是可见标题。
export function DateTimeInput({ label, caption, value, onChange, required = false, hint, disabled = false }: Props) {
  const [draft, setDraft] = useState<{ emitted: string; parts: Parts }>(() => ({ emitted: value, parts: split(value) }));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== draft.emitted) setDraft({ emitted: value, parts: split(value) });
  }
  const [date, time] = draft.parts;
  const emit = (parts: Parts) => {
    const next = join(parts);
    setDraft({ emitted: next, parts });
    onChange(next);
  };
  const needed = required || date !== "" || time !== "";
  return (
    <div className="datetime-field" role="group" aria-label={label}>
      {caption && <span className="field-caption">{caption}</span>}
      <div className="datetime-row">
        <DateInput label={`${label} 日期`} value={date} required={needed} disabled={disabled} onChange={(next) => emit([next, time])} />
        <TimeInput label={`${label} 时刻`} value={time} required={needed} disabled={disabled} onChange={(next) => emit([date, next])} />
      </div>
      {hint && <small className="muted">{hint}</small>}
    </div>
  );
}
