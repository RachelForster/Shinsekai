import type { CSSProperties } from "react";

import { effortTone, type EffortStop } from "./agentEffortLevels";
import "./AgentEffortSlider.css";

interface AgentEffortSliderProps {
  disabled: boolean;
  label: string;
  onChange: (id: string) => void;
  stops: readonly EffortStop[];
  value: string;
}

export function AgentEffortSlider({ disabled, label, onChange, stops, value }: AgentEffortSliderProps) {
  const at = Math.max(
    0,
    stops.findIndex(({ id }) => id === value),
  );
  return (
    <div
      className="agent-effort"
      data-tone={effortTone(stops, at)}
      style={{ "--agent-effort-at": at, "--agent-effort-count": stops.length } as CSSProperties}
    >
      <input
        aria-label={label}
        aria-valuetext={stops[at].name}
        disabled={disabled}
        max={stops.length - 1}
        min={0}
        onChange={(event) => onChange(stops[Number(event.target.value)].id)}
        step={1}
        type="range"
        value={at}
      />
      <span aria-hidden className="agent-effort__rail" />
      <span aria-hidden className="agent-effort__knob" />
      <span aria-hidden className="agent-effort__stops">
        {stops.map(({ id, name }, index) => (
          <span data-on={index === at || undefined} key={id} style={{ "--agent-effort-i": index } as CSSProperties}>
            {name}
          </span>
        ))}
      </span>
    </div>
  );
}
