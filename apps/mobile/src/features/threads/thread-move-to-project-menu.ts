import type { MenuAction } from "@react-native-menu/menu";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

const MOVE_TO_PROJECT_EVENT = "move-to-project:";

/** "Move to project" with one choice per project, as on desktop; absent with nowhere to go. */
export function buildThreadMoveToProjectMenuItems(
  input: {
    readonly targets: ReadonlyArray<{ readonly id: string; readonly title: string }>;
    /** The server refuses to move a thread that is still working. */
    readonly disabled: boolean;
  },
  resolve: MessageResolver = m,
): MenuAction[] {
  if (input.targets.length === 0) return [];
  // iOS ignores `disabled` on a submenu, so its choices carry it too.
  const attributes = input.disabled ? { attributes: { disabled: true } } : {};
  return [
    {
      id: "move-to-project",
      title: resolve(msg("Move to project")),
      image: "folder",
      ...attributes,
      subactions: input.targets.map((project) => ({
        id: `${MOVE_TO_PROJECT_EVENT}${project.id}`,
        title: project.title,
        ...attributes,
      })),
    },
  ];
}

/** The project a menu event chose, if it chose one of `targets`. */
export function threadMoveToProjectMenuTarget<T extends { readonly id: string }>(
  event: string,
  targets: ReadonlyArray<T>,
): T | undefined {
  if (!event.startsWith(MOVE_TO_PROJECT_EVENT)) return undefined;
  const projectId = event.slice(MOVE_TO_PROJECT_EVENT.length);
  return targets.find((project) => project.id === projectId);
}
