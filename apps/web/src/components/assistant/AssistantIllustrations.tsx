import { useId } from "react";

import { cn } from "../../lib/utils";

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.55,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** Claude Duet-style hand-drawn lined notepad with a small leaf beside it. */
export function AssistantBriefingIllustration(props: {
  readonly evening?: boolean;
  readonly className?: string;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 52 44"
      className={cn("h-11 w-13 shrink-0 text-foreground", props.className)}
    >
      {/* Hand-drawn notepad page */}
      <path
        {...STROKE}
        d="M5.5 6.5c6.8-.5 14.5-.6 21.8-.2.4 9.5.3 19.6-.2 29.8-7.4.3-14.8.4-21.5-.1-.4-9.6-.3-19.8-.1-29.5Z"
        className="fill-background/50"
      />
      {/* Three handwritten squiggle lines inside the notepad */}
      <path {...STROKE} d="M9.5 13.5q2.4-2.2 4.6 0t4.6 0 4.6 0" strokeWidth={1.45} />
      <path {...STROKE} d="M9.5 21.5q2.4-2.2 4.6 0t4.6 0 4.6 0" strokeWidth={1.45} />
      <path {...STROKE} d="M9.5 29.5q2.4-2.2 4.6 0t4.6 0 4.6 0" strokeWidth={1.45} />
      {/* Small leaf/sprout beside the notepad */}
      <path {...STROKE} d="M35.5 35.5c-.2-6.5.8-12.8 3.2-17.8" strokeWidth={1.4} />
      <path
        {...STROKE}
        d="M35.4 29.5c-3.8-3.8-4.2-9.6-1.2-13.6 3.5-2.6 8.2-1.8 10.6 1.5 1.8 3.6.3 8.8-3.4 11.4-2.2 1.5-4.3 1.7-6 .7Z"
        className="fill-foreground/8"
        strokeWidth={1.45}
      />
      <path {...STROKE} d="M36.3 25.5c2.2-2.2 4.3-4.6 6.2-7.2" strokeWidth={1.25} />
    </svg>
  );
}

/** A thin wave across the column, between a task's steps and its history. */
export function AssistantWavyDivider(props: { readonly className?: string }) {
  const patternId = `assistant-wave-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg aria-hidden className={cn("h-2.5 w-full text-border", props.className)}>
      <defs>
        <pattern id={patternId} width="14" height="8" patternUnits="userSpaceOnUse">
          <path
            d="M0 4q3.5-3 7 0t7 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  );
}
