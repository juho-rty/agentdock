import { createContext, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  selectedTab: "assistant" as "assistant" | "threads" | "usage",
  composePress: vi.fn(),
  nativeSidebarProps: [] as Array<{
    readonly showsCompose: boolean;
    readonly compact?: boolean;
    readonly style?: { readonly left?: number; readonly right?: number };
  }>,
  toolbarButtons: [] as Array<{
    readonly placement: string;
    readonly identifier?: string;
    readonly icon?: string;
    readonly accessibilityLabel?: string;
    readonly onPress?: () => void;
  }>,
}));

vi.mock("../../../../assets/icons/pull-request.png", () => ({ default: 1 }));
vi.mock("../../../../assets/icons/issue.png", () => ({ default: 2 }));
vi.mock("../../../../assets/icons/agentdock-mark.png", () => ({ default: 3 }));
vi.mock("./WorkspaceSidebarTabs", () => import("./WorkspaceSidebarTabs.ios"));
vi.mock("expo", () => ({
  requireNativeView: () =>
    function MockNativeSidebarTabBar(props: {
      showsCompose: boolean;
      compact?: boolean;
      style?: { left?: number; right?: number };
    }) {
      mocks.nativeSidebarProps.push({
        showsCompose: props.showsCompose,
        compact: props.compact,
        style: props.style,
      });
      return createElement("div", { "data-testid": "native-sidebar-tab-bar" });
    },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));

vi.mock("react-native-screens", () => ({
  Tabs: {
    Host: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
    Screen: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  },
}));

vi.mock("@react-navigation/native", () => ({
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
  useNavigationState: (
    selector: (state: { routes: Array<{ name: string }>; index: number }) => unknown,
  ) => selector({ routes: [{ name: "Threads" }], index: 0 }),
}));

vi.mock("gt-react-native", () => ({
  msg: (text: string) => text,
  useGT: () => (text: string) => text,
  useMessages: () => (text: string) => text,
}));

vi.mock("../../../state/active-new-task", () => ({
  useActiveNewTask: () => null,
}));

vi.mock("../../../components/ui/Toolbar", () => {
  const PlacementContext = createContext("top");
  return {
    Toolbar: Object.assign(
      ({ placement, children }: { placement: string; children?: ReactNode }) =>
        createElement(PlacementContext.Provider, { value: placement }, children),
      {
        Button: (props: {
          identifier?: string;
          icon?: string;
          accessibilityLabel?: string;
          onPress?: () => void;
        }) => {
          const placement = mocks.selectedTab ? "right" : "right";
          mocks.toolbarButtons.push({
            placement,
            identifier: props.identifier,
            icon: props.icon,
            accessibilityLabel: props.accessibilityLabel,
            onPress: props.onPress,
          });
          return createElement(
            "button",
            {
              "data-testid": props.identifier ?? props.icon,
              "aria-label": props.accessibilityLabel,
              onClick: props.onPress,
            },
            props.icon,
          );
        },
        Spacer: () => null,
      },
    ),
  };
});

vi.mock("../../../lib/device-type", () => ({
  isDuoDevice: () => false,
}));

vi.mock("../../../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeLayoutMetrics: () => ({ verticalBarEdge: "none" }),
}));

vi.mock("../../../native/native-glass", () => ({
  NATIVE_LIQUID_GLASS_SUPPORTED: true,
}));

vi.mock("../../../native/StackHeader", () => ({
  NativeStackScreenOptions: () => null,
}));

vi.mock("../../../native/v5-workspace-context", () => ({
  NativePrimaryColumnContext: createContext(null),
  NativeWorkspaceTabActivityContext: createContext({ active: true }),
  WorkspaceColumnMetricsContext: createContext(null),
  WorkspaceSlotOptionsContext: createContext(null),
}));

vi.mock("../../../components/ui/nativeHeaderMenu.ios", () => ({
  createNativeHeaderMenu: () => null,
}));

vi.mock("../../settings/components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => null,
}));

vi.mock("../../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({
    colors: { "--color-primary": "#000000" },
    colorScheme: "light",
  }),
}));

vi.mock("../../keyboard/hardwareKeyboardCommands", () => ({
  useHardwareKeyboardCommand: () => undefined,
}));

vi.mock("../AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { variant: "compact", usesSplitView: false },
    togglePrimarySidebar: vi.fn(),
  }),
  useWorkspacePaneState: () => ({ panes: { primarySidebarVisible: true } }),
}));

vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { variant: "compact", usesSplitView: false },
  }),
}));

vi.mock("./navigation-tabs", () => ({
  WORKSPACE_TAB_LABELS: {
    assistant: "Assistant",
    threads: "Chats",
    pullRequests: "Pull requests",
    issues: "Issues",
    usage: "Usage",
  },
  NAVIGATION_TAB_ICONS: {},
  useEnabledNavigationTabs: () => ["assistant", "threads", "usage"],
  useNavigationTabOrder: () => ["assistant", "threads", "pullRequests", "issues", "usage"],
  useHiddenNavigationTabs: () => [],
}));

vi.mock("./WorkspaceTabsContext", () => ({
  WorkspaceTabsContext: createContext(null),
  useWorkspaceTabs: () => ({
    state: {
      selectedTab: mocks.selectedTab,
      tabs: {
        assistant: { query: "", searchMode: "resting" },
        threads: { query: "", searchMode: "resting" },
        usage: { query: "", searchMode: "resting" },
        settings: { query: "", searchMode: "resting" },
      },
    },
    settingsOpen: false,
    isTabActive: (tab: string) => tab === mocks.selectedTab,
    getScrollOffset: () => 0,
    dispatch: vi.fn(),
    cancelSearch: vi.fn(),
  }),
}));

vi.mock("./useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => vi.fn(),
}));

vi.mock("./useWorkspaceCompose", () => ({
  useWorkspaceCompose: () => ({
    label: "New chat",
    onPress: mocks.composePress,
  }),
}));

vi.mock("./WorkspaceSectionToolbar", () => ({
  WorkspaceTabToolbarButtons: () => null,
}));

import { WorkspaceSidebarTabsFooter } from "./WorkspaceNativeTabs.ios";
import { WorkspaceToolbar } from "./WorkspaceToolbar";

afterEach(() => {
  mocks.nativeSidebarProps.length = 0;
  mocks.toolbarButtons.length = 0;
  mocks.composePress.mockReset();
  vi.unstubAllGlobals();
});

describe("Stationary mobile floating bottom tab bar", () => {
  it("keeps WorkspaceSidebarTabsFooter centered without compose shift across Assistant and Chats tabs", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    mocks.selectedTab = "assistant";
    await act(async () => root.render(createElement(WorkspaceSidebarTabsFooter)));
    const onAssistant = mocks.nativeSidebarProps.at(-1);

    mocks.selectedTab = "threads";
    await act(async () => root.render(createElement(WorkspaceSidebarTabsFooter)));
    const onThreads = mocks.nativeSidebarProps.at(-1);

    expect(onAssistant).toEqual({
      showsCompose: false,
      compact: true,
      style: expect.objectContaining({ left: 42, right: 42 }),
    });
    expect(onThreads).toEqual(onAssistant);
  });

  it("renders workspace-compose in the top-right header toolbar when floating tabs are active on Chats", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    mocks.selectedTab = "threads";
    await act(async () => root.render(createElement(WorkspaceToolbar, { onNewTask: vi.fn() })));

    const composeBtn = container.querySelector(
      'button[data-testid="workspace-compose"]',
    ) as HTMLButtonElement | null;
    expect(composeBtn).toBeTruthy();
    expect(composeBtn?.getAttribute("aria-label")).toBe("New chat");
    await act(async () => composeBtn!.click());
    expect(mocks.composePress).toHaveBeenCalledTimes(1);
  });
});
