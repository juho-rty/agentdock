import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ChartColumnIcon,
  MessagesSquareIcon,
  SettingsIcon,
  SquarePenIcon,
  type LucideIcon,
} from "lucide-react";

import { useEffect, useState } from "react";

import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

import { openCommandPalette } from "../../commandPaletteBus";
import { useChatProject } from "../../hooks/useChatProject";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { cn } from "../../lib/utils";
import { withoutAssistantProjects, withoutChatProjects } from "../../sidebarThreadMode";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { usePullRequestsSupported } from "../../state/environments";
import { sortScopedProjectsForSidebar } from "../Sidebar.logic";
import {
  resolveMobileNewThreadProject,
  resolveMobileTab,
  type MobileTab,
} from "./MobileHome.logic";
import { useMobileHomeFilters } from "./useMobileHomeFilters";

/**
 * The bar is rebuilt when a tab opens as its own page, so the pill's last tab is kept
 * here: a new bar starts the pill there and slides it to the tab that was tapped, while
 * tab-count changes (such as Pull Requests appearing) keep the active tab in place.
 */
let lastActiveTab: MobileTab | null = null;
let lastTabCount = -1;

/** On the Chat tab starts a chat on the chat computer, else a draft in the filtered or latest project. */
function useMobileNewThread() {
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const { chatEnvironmentId, filters, projectOption, threadMode } = useMobileHomeFilters();
  const handleNewThread = useNewThreadHandler();
  const chat = useChatProject();

  return () => {
    if (threadMode === "chat") {
      if (chatEnvironmentId !== null) void chat.startChatDraft(chatEnvironmentId as EnvironmentId);
      return;
    }
    const openProjects = projects.filter((project) => project.archivedAt == null);
    const target = resolveMobileNewThreadProject({
      environmentId: filters.environmentId,
      projectOption,
      fallbackProjects: sortScopedProjectsForSidebar(
        withoutAssistantProjects(withoutChatProjects(openProjects)),
        threads,
        "updated_at",
      ),
    });
    if (target === null) {
      openCommandPalette({ open: openProjects.length === 0 ? "add-project" : "new-thread-in" });
      return;
    }
    void handleNewThread(scopeProjectRef(target.environmentId, target.id)).catch(() => {
      openCommandPalette({ open: "new-thread-in" });
    });
  };
}

function TabLink(props: {
  readonly to: "/" | "/pull-requests" | "/usage" | "/settings";
  readonly label: string;
  readonly active: boolean;
  readonly icon: LucideIcon;
  readonly onSelect: () => void;
}) {
  const Icon = props.icon;
  return (
    <Link
      to={props.to}
      onClick={props.onSelect}
      aria-label={props.label}
      aria-current={props.active ? "page" : undefined}
      className={cn(
        "liquid-press relative flex h-10 min-w-0 flex-1 items-center justify-center rounded-full text-muted-foreground outline-none [--liquid-press-scale:0.9] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        props.active && "text-foreground",
      )}
    >
      <Icon aria-hidden className="size-5" strokeWidth={props.active ? 2.25 : 1.9} />
    </Link>
  );
}

export function MobileTabBarView(props: {
  readonly activeTab: MobileTab | null;
  readonly pullRequestsSupported: boolean;
  readonly onNewThread: () => void;
  /** `floating` overlays the page; `docked` takes its own row at the end of a column. */
  readonly variant: "floating" | "docked";
  /** Floating only: the page shrinks to end above the bar instead of scrolling under it. */
  readonly reserveSpace?: boolean;
}) {
  const gt = useGT();
  const tabs: ReadonlyArray<MobileTab> = props.pullRequestsSupported
    ? ["threads", "pullRequests", "usage", "settings"]
    : ["threads", "usage", "settings"];
  const activeIndex = props.activeTab === null ? -1 : tabs.indexOf(props.activeTab);
  const [pillTab, setPillTab] = useState<MobileTab | null>(() =>
    lastActiveTab !== null && props.activeTab !== null && tabs.includes(lastActiveTab)
      ? lastActiveTab
      : props.activeTab,
  );
  const tabCountChangedSameTab =
    lastTabCount >= 0 && lastTabCount !== tabs.length && lastActiveTab === props.activeTab;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a frame timer: a new bar must paint the pill at its old place before it moves, or the CSS transition has nothing to run from
  useEffect(() => {
    lastTabCount = tabs.length;
    lastActiveTab = props.activeTab;
    const frame = requestAnimationFrame(() => setPillTab(props.activeTab));
    return () => cancelAnimationFrame(frame);
  }, [props.activeTab, tabs.length]);
  // The tap moves the pill at once; the page may take a moment longer to arrive.
  const select = (tab: MobileTab) => {
    lastActiveTab = tab;
    lastTabCount = tabs.length;
    setPillTab(tab);
  };
  const pillIndex = pillTab === null ? -1 : tabs.indexOf(pillTab);
  const effectivePillIndex = pillIndex >= 0 ? pillIndex : activeIndex;
  const shownTab = pillTab !== null && pillIndex >= 0 ? pillTab : props.activeTab;
  return (
    <nav
      aria-label={gt("Main tabs")}
      data-mobile-tab-bar={props.reserveSpace ? "reserve" : "overlay"}
      className={cn(
        "pointer-events-none shrink-0 [-webkit-app-region:no-drag]",
        // A docked bar sits in a page that already ends above the home indicator.
        props.variant === "floating" ? "fixed inset-x-0 bottom-0 z-40 pb-safe" : "pt-1.5",
      )}
    >
      <div className="flex items-center gap-3 px-4 pb-2.5">
        <div className="liquid-glass pointer-events-auto relative flex h-12 min-w-0 flex-1 items-center gap-1 rounded-full px-1">
          {activeIndex < 0 || effectivePillIndex < 0 ? null : (
            <span
              aria-hidden
              className="liquid-tab-indicator pointer-events-none absolute inset-y-0 left-1 my-auto h-10 rounded-full bg-foreground/[0.08]"
              style={{
                width: `calc((100% - 0.5rem - ${tabs.length - 1} * 0.25rem) / ${tabs.length})`,
                translate: `calc(${effectivePillIndex} * (100% + 0.25rem)) 0`,
                ...(tabCountChangedSameTab ? { transition: "none" } : {}),
              }}
            />
          )}
          <TabLink
            to="/"
            label={gt("Threads")}
            active={shownTab === "threads"}
            onSelect={() => select("threads")}
            icon={MessagesSquareIcon}
          />
          {props.pullRequestsSupported ? (
            <TabLink
              to="/pull-requests"
              label={gt("Pull requests")}
              active={shownTab === "pullRequests"}
              onSelect={() => select("pullRequests")}
              icon={PullRequestGlyph.pullRequest}
            />
          ) : null}
          <TabLink
            to="/usage"
            label={gt("Usage")}
            active={shownTab === "usage"}
            onSelect={() => select("usage")}
            icon={ChartColumnIcon}
          />
          <TabLink
            to="/settings"
            label={gt("Settings")}
            active={shownTab === "settings"}
            onSelect={() => select("settings")}
            icon={SettingsIcon}
          />
        </div>
        <button
          type="button"
          aria-label={gt("New thread")}
          onClick={props.onNewThread}
          className="liquid-glass liquid-press pointer-events-auto flex size-12 shrink-0 items-center justify-center rounded-full text-foreground outline-none [--liquid-press-scale:0.92] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <SquarePenIcon aria-hidden className="size-5" />
        </button>
      </div>
    </nav>
  );
}

/** The phone tab bar for the current page; renders nothing on pages without a tab. */
export function MobileTabBar(props: { readonly variant: "floating" | "docked" }) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const pullRequestsSupported = usePullRequestsSupported();
  const onNewThread = useMobileNewThread();
  const activeTab = resolveMobileTab(pathname);
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- warms the router: tab pages are separate downloads, and a first tap that has to fetch one feels dead
  useEffect(() => {
    const routes = pullRequestsSupported
      ? (["/", "/usage", "/settings", "/pull-requests"] as const)
      : (["/", "/usage", "/settings"] as const);
    const timer = setTimeout(() => {
      for (const to of routes) {
        void router.preloadRoute({ to }).catch(() => undefined);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [pullRequestsSupported, router]);
  if (activeTab === null) return null;
  return (
    <MobileTabBarView
      activeTab={activeTab}
      pullRequestsSupported={pullRequestsSupported}
      onNewThread={onNewThread}
      variant={props.variant}
      reserveSpace={activeTab !== "threads"}
    />
  );
}
