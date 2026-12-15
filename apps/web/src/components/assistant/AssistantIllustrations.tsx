import { useId } from "react";

import { cn } from "../../lib/utils";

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
