import { createContext, type ReactNode, startTransition, useEffect, useState } from "react";
import { View } from "react-native";

import { cn } from "../../lib/cn";

export const AssistantPaneVisible = createContext(true);

// Keep the list's native geometry between tabs. Hiding with display:none resets the viewport and
// forces the keyboard-aware list to measure its rows again on every switch.
export function AssistantPane({
  hidden,
  prewarm = false,
  children,
}: {
  readonly hidden: boolean;
  readonly prewarm?: boolean;
  readonly children: ReactNode;
}) {
  const [mounted, setMounted] = useState(!hidden);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prepare the first window of tasks only when the chat's JS thread is idle
  useEffect(() => {
    if (mounted || !prewarm || typeof requestIdleCallback !== "function") return;
    const handle = requestIdleCallback(() => startTransition(() => setMounted(true)));
    return () => cancelIdleCallback(handle);
  }, [mounted, prewarm]);
  if (!mounted) {
    if (hidden) return null;
    setMounted(true);
  }
  return (
    <AssistantPaneVisible value={!hidden}>
      <View
        className={cn("absolute inset-0", hidden && "opacity-0")}
        pointerEvents={hidden ? "none" : "auto"}
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      >
        {children}
      </View>
    </AssistantPaneVisible>
  );
}
