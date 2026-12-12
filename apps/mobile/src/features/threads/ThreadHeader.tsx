import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadCanArchive } from "../home/threadArchive";
import { useThreadListActions } from "../home/useThreadListActions";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { moveThreadToProject, useThreadMoveTargets } from "./moveThreadToProject";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";
import { turnThreadIntoProject, useCanTurnThreadIntoProject } from "./turnThreadIntoProject";

export function ThreadHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  /** Absent when the thread cannot be changed from here, such as a draft or a read-only machine. */
  readonly onRenameThread?: () => void;
  /** Present when viewing an operable live thread so header menu actions can organize it. */
  readonly thread?: EnvironmentThreadShell | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const thread = props.thread ?? null;
  const { archiveThread, settleThread, unsettleThread, pinThread, unpinThread } =
    useThreadListActions();
  const moveTargets = useThreadMoveTargets(thread);
  const canTurnIntoProject = useCanTurnThreadIntoProject(thread);
  const serverConfigLoaded = useAtomValue(environmentServerConfigsAtom, (configs) =>
    thread !== null ? configs.has(thread.environmentId) : false,
  );
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = props.hasThreadCwd
    ? [
        {
          accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
          icon: "folder",
          selected: filesVisible,
          disabled: !props.gitControls.canOpenFiles,
          separateBackground: false,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        },
      ]
    : [];

  const canArchiveOrMove = thread !== null && threadCanArchive(thread.runtime);
  const isPinned = thread?.pinnedAt != null;
  const isSettled = thread?.settledOverride === "settled";

  const threadMenuItems: AppBarMenuItem[] = [
    ...(thread !== null
      ? [
          {
            id: "ask-assistant",
            title: gt("Ask Assistant"),
            icon: "bubble.left.and.bubble.right",
            onPress: () =>
              navigation.navigate("Assistant", {
                source: { environmentId: thread.environmentId, threadId: thread.id },
              }),
          } satisfies AppBarMenuItem,
        ]
      : []),
    ...(props.onRenameThread
      ? [
          {
            id: "rename-thread",
            title: gt("Rename thread"),
            icon: "square.and.pencil",
            onPress: props.onRenameThread,
          } satisfies AppBarMenuItem,
        ]
      : []),
    ...(thread !== null && canTurnIntoProject
      ? [
          {
            id: "turn-into-project",
            title: gt("Turn into project"),
            icon: "folder.badge.plus",
            disabled: !canArchiveOrMove,
            onPress: () => {
              void turnThreadIntoProject(thread);
            },
          } satisfies AppBarMenuItem,
        ]
      : []),
    ...(thread !== null && moveTargets.length > 0
      ? [
          {
            id: "move-to-project",
            title: gt("Move to project"),
            icon: "folder",
            items: moveTargets.map((project) => ({
              id: `move-to-project:${project.id}`,
              title: project.title,
              disabled: !canArchiveOrMove,
              onPress: () => {
                void moveThreadToProject(thread, project.id);
              },
            })),
          } satisfies AppBarMenuItem,
        ]
      : []),
    ...(thread !== null && serverConfigLoaded
      ? [
          {
            id: isPinned ? "unpin-thread" : "pin-thread",
            title: isPinned
              ? gt("Unpin", { $context: "verb, thread action" })
              : gt("Pin", { $context: "verb, thread action" }),
            icon: isPinned ? "pin.slash" : "pin",
            onPress: () => {
              void (isPinned ? unpinThread(thread) : pinThread(thread));
            },
          } satisfies AppBarMenuItem,
          {
            id: isSettled ? "unsettle-thread" : "settle-thread",
            title: isSettled
              ? gt("Un-settle", { $context: "verb, thread action" })
              : gt("Settle", { $context: "verb, thread action" }),
            icon: isSettled ? "arrow.uturn.backward" : "checkmark",
            onPress: () => {
              void (isSettled ? unsettleThread(thread) : settleThread(thread));
            },
          } satisfies AppBarMenuItem,
        ]
      : []),
    ...(thread !== null && thread.archivedAt === null
      ? [
          {
            id: "archive-thread",
            title: gt("Archive", { $context: "verb, thread action" }),
            icon: "archivebox",
            disabled: !canArchiveOrMove,
            onPress: () => {
              void archiveThread(thread).then((archived) => {
                if (archived) goBack();
              });
            },
          } satisfies AppBarMenuItem,
        ]
      : []),
  ];

  // Desktop organizes from the title's menu; this is the same entry point inside the thread.
  const threadMenu: AppBarMenu | null =
    threadMenuItems.length > 0
      ? {
          title: gt("Thread"),
          icon: "ellipsis.circle",
          items: threadMenuItems,
        }
      : null;
  const menus = [gitMenu, terminalMenu, threadMenu].filter(
    (menu): menu is AppBarMenu => menu !== null,
  );

  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      onBackToList={goBack}
      onCompose={props.draft ? undefined : startNewTask}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt("Return to chat"),
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      hideBottomBorder
    />
  );
}
