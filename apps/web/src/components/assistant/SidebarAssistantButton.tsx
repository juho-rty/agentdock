import { Link, useLocation } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { memo } from "react";

import { cn } from "../../lib/utils";
import { AgentDockMark } from "../AgentDockMark";
import { useSidebar } from "../ui/sidebar";
import { useAssistantSidebarSummary } from "./useAssistantSidebarSummary";

/**
 * Top-level Assistant navigation button in the desktop sidebar.
 * Keeps route/summary subscriptions isolated so the rest of the sidebar does not re-render.
 */
export const SidebarAssistantButton = memo(function SidebarAssistantButton() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const isActive = useLocation({
    select: (location) => location.pathname === "/assistant",
  });
  const { attentionCount, activeCount } = useAssistantSidebarSummary();
  const badgeCount = attentionCount > 0 ? attentionCount : activeCount;

  return (
    <Link
      to="/assistant"
      aria-label={gt("Assistant")}
      aria-current={isActive ? "page" : undefined}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      className={cn(
        "mt-1.5 flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isActive
          ? "bg-sidebar-row-active text-sidebar-foreground shadow-2xs"
          : "text-sidebar-foreground/85 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      )}
    >
      <AgentDockMark className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        <T>Assistant</T>
      </span>
      {badgeCount > 0 ? (
        <span
          className={cn(
            "inline-flex min-w-4 items-center justify-center rounded-full px-1.5 py-0.5 text-3xs font-semibold tabular-nums",
            attentionCount > 0
              ? "bg-warning text-warning-foreground"
              : "bg-primary/15 text-primary",
          )}
        >
          {badgeCount}
        </span>
      ) : null}
    </Link>
  );
});
