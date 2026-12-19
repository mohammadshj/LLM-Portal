import { useId } from "react";
import {
  Activity,
  BookOpenText,
  History,
  MessagesSquare,
  Layers3,
  BrainCircuit,
  type LucideIcon,
} from "lucide-react";

// The repeating lines and nodes are decorative. No patient or usage data.
export function NeuralWave() {
  return (
    <svg
      className="neural-wave"
      viewBox="0 0 640 180"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      {Array.from({ length: 15 }, (_, i) => (
        <path
          key={i}
          d={`M-12 ${72 + i * 6} C160 ${-96 + i * 10} 315 ${286 - i * 12} 655 ${42 + i * 7}`}
          stroke="currentColor"
          strokeOpacity={0.1 + i * 0.014}
          strokeWidth=".75"
        />
      ))}
      <g
        className="network"
        stroke="currentColor"
        opacity=".58"
        strokeWidth="1"
      >
        <path d="M37 121l71-47 60 17 42-60 61 19 29 66-59 32-73-57 103-41m-163 24 11 84 49-67M442 106l48-65 71 9 44 31-49 61-66-101-9 85-39-20-62 45" />
        {[
          [37, 121],
          [108, 74],
          [168, 91],
          [210, 31],
          [271, 50],
          [300, 116],
          [241, 148],
          [119, 158],
          [442, 106],
          [490, 41],
          [561, 50],
          [605, 81],
          [556, 142],
          [481, 126],
          [380, 151],
        ].map(([x, y], i) => (
          <circle
            key={x}
            cx={x}
            cy={y}
            r={i % 3 === 0 ? 4 : 2.5}
            fill={i % 2 ? "currentColor" : "var(--surface)"}
          />
        ))}
      </g>
    </svg>
  );
}

export function Helix() {
  return (
    <svg className="helix" viewBox="0 0 360 130" aria-hidden="true">
      {Array.from({ length: 47 }, (_, i) => {
        const x = i * 7 + 18,
          y = 42 * Math.sin(i / 4),
          z = Math.cos(i / 4);
        return (
          <g key={i} transform={`translate(${x} 65)`}>
            <path
              d={`M-5 ${y}L5 ${-y}`}
              stroke="currentColor"
              opacity=".24"
              strokeWidth="1.6"
            />
            <circle
              cx="-5"
              cy={y}
              r={3 + z * 1.6}
              fill="currentColor"
              opacity={0.72 + z * 0.27}
            />
            <circle
              cx="5"
              cy={-y}
              r={3 - z * 1.6}
              fill="var(--ink)"
              opacity={0.55 - z * 0.34}
            />
          </g>
        );
      })}
    </svg>
  );
}

export function TileArt({ icon: Icon }: { icon: LucideIcon }) {
  const id = useId();
  return (
    <svg
      className="tile-art"
      viewBox="0 0 120 108"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="var(--surface)" />
          <stop offset="1" stopColor="var(--wash)" />
        </linearGradient>
      </defs>
      <ellipse
        cx="57"
        cy="82"
        rx="42"
        ry="13"
        fill="var(--accent)"
        opacity=".07"
      />
      <g stroke="var(--accent)" strokeWidth="1.3">
        <path
          d="M12 72L59 48 109 71 60 96Z"
          strokeDasharray="3 4"
          opacity=".6"
        />
        <path d="M21 63L60 43 99 62V69L60 89 21 70Z" fill="var(--wash)" />
        <path d="M21 63L60 43 99 62 60 82Z" fill={`url(#${id})`} />
        <g className="float-tile" transform="translate(30 12) skewY(10)">
          <rect
            x="4"
            y="-2"
            width="57"
            height="51"
            rx="12"
            fill="var(--accent)"
            opacity=".68"
          />
          <rect width="57" height="51" rx="12" fill={`url(#${id})`} />
          <Icon x="12" y="9" width={33} height={33} color="var(--accent)" />
        </g>
        <path
          d="M10 28h13m-6-6v13m76-16h12m-6-6v12"
          strokeLinecap="round"
          strokeWidth="2.4"
        />
        <circle cx="103" cy="43" r="3" fill="var(--wash)" />
        <circle cx="20" cy="49" r="2" fill="var(--accent)" />
      </g>
    </svg>
  );
}

export function AssistantMark() {
  return (
    <div className="assistant-mark" aria-hidden="true">
      <NeuralWave />
      <span>
        <BrainCircuit />
      </span>
      <Activity />
      <Layers3 />
      <MessagesSquare />
      <History />
      <BookOpenText />
    </div>
  );
}
