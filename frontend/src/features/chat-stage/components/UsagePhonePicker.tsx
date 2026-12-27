import { ChevronDown } from "lucide-react";

type UsagePhonePickerProps = {
  className?: string;
  label: string;
  onChange: (value: string) => void;
  options: { label: string; value: string }[];
  value: string;
};

/** The phone's own list of choices, behind a control that looks like the rest of the usage page. */
export function UsagePhonePicker({ className = "", label, onChange, options, value }: UsagePhonePickerProps) {
  return (
    <span className={["usage-phone__picker", className].filter(Boolean).join(" ")}>
      <select aria-label={label} onChange={(event) => onChange(event.target.value)} value={value}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden />
    </span>
  );
}

export function currencyOptions(currencies: string[]) {
  return currencies.map((code) => ({ label: code, value: code }));
}
