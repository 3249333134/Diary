import { ChevronDown } from 'lucide-react';
import './native-select.css';

export type NativeOption = { value: string; label: string };

/** 安卓 WebView 专用的稳妥下拉：原生 select，不依赖指针事件合成的弹层 */
export function NativeSelect({ label, value, options, onChange, disabled }: {
  label: string; value: string; options: NativeOption[]; onChange: (value: string) => void; disabled?: boolean;
}) {
  return (
    <span className="native-select">
      <select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </span>
  );
}
