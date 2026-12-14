import { useId } from "react";

import { cn } from "../../lib/utils";

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** A paper boat on two waves under the sun, or a crescent moon in the evening. */
export function AssistantBriefingIllustration(props: {
  readonly evening: boolean;
  readonly className?: string;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 48 48"
      className={cn("size-12 shrink-0 text-foreground", props.className)}
    >
      {props.evening ? (
        <path {...STROKE} d="M39.9 5.8A5.5 5.5 0 1 0 39.9 16.2A6.2 6.2 0 0 1 39.9 5.8Z" />
      ) : (
        <g {...STROKE}>
          <circle cx="38" cy="11" r="3.6" />
          <path d="M38 3.4v1.6M38 17v1.6M30.4 11H32M44 11h1.6M32.6 5.6l1.1 1.1M42.3 15.3l1.1 1.1M32.6 16.4l1.1-1.1M42.3 6.7l1.1-1.1" />
        </g>
      )}
      <path className="fill-foreground/10" d="M15 28.6 22.3 14.9 29.6 28.4Z" />
      <path {...STROKE} d="M15 28.6 22.3 14.9 29.6 28.4M22.3 14.9v13.6" />
      <path {...STROKE} d="M6.9 28.7c7.4-.4 22.6-.5 30.3-.1l-5.9 6.7c-5.4.5-12.9.5-18.6.1Z" />
      <path {...STROKE} d="M3.6 40q3.5-2.4 7 0t7 0 7 0 7 0 7 0 7 0" />
      <path {...STROKE} d="M10.2 44.6q3.4-2.2 6.8 0t6.8 0 6.8 0 6.8 0" />
    </svg>
  );
}

/** A thin wave across the column, between a task's steps and its history. */
export function AssistantWavyDivider(props: { readonly className?: string }) {
  const patternId = `assistant-wave-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg aria-hidden className={cn("h-2 w-full text-border", props.className)}>
      <defs>
        <pattern id={patternId} width="14" height="8" patternUnits="userSpaceOnUse">
          <path
            d="M0 4q3.5-3 7 0t7 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
}
