import type { ProjectId } from "@t3tools/contracts";

/** A dragged thread, as a drop on a project folder sees it. */
export interface SidebarFolderMoveThread {
  readonly key: string;
  readonly environmentId: string;
  readonly projectId: ProjectId;
  /** The server refuses to move a thread that is still working. */
  readonly running: boolean;
  /** The projects the thread may move to, as `threadMoveTargets` lists them. */
  readonly targets: ReadonlyArray<{ readonly environmentId: string; readonly id: ProjectId }>;
}

export interface SidebarFolderMove {
  readonly key: string;
  /** The project the thread is in now, which Undo moves it back to. */
  readonly fromProjectId: ProjectId;
  readonly projectId: ProjectId;
}

/**
 * Dropping threads on a project folder moves each one into the folder's project on its own
 * computer. Threads already in the folder, still working, or on a computer the folder has no
 * project on stay where they are.
 */
export function planSidebarFolderMove(
  threads: ReadonlyArray<SidebarFolderMoveThread>,
  folder: {
    readonly environmentId: string;
    readonly id: string;
    readonly memberProjectRefs: ReadonlyArray<{
      readonly environmentId: string;
      readonly projectId: string;
    }>;
  },
): SidebarFolderMove[] {
  const members = new Set(
    folder.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
  );
  return threads.flatMap((thread) => {
    if (thread.running || members.has(`${thread.environmentId}:${thread.projectId}`)) return [];
    const candidates = thread.targets.filter(
      (project) =>
        project.environmentId === thread.environmentId &&
        members.has(`${project.environmentId}:${project.id}`),
    );
    // A folder can group several projects on one computer; its own project comes first.
    const target =
      candidates.find(
        (project) => project.environmentId === folder.environmentId && project.id === folder.id,
      ) ?? candidates[0];
    return target === undefined
      ? []
      : [{ key: thread.key, fromProjectId: thread.projectId, projectId: target.id }];
  });
}

const FOLDER_ROW_PREFIX = "folder:";

function isWithinFolderZone(list: Element, y: number): boolean {
  const folders = list.querySelectorAll<HTMLElement>("[data-project-folder]");
  const firstFolder = folders[0];
  const lastFolder = folders[folders.length - 1];
  if (!firstFolder || !lastFolder) return false;
  if (y < firstFolder.getBoundingClientRect().top) return false;
  const folderChildren = list.querySelectorAll<HTMLElement>(
    `[data-sidebar-parent^="${FOLDER_ROW_PREFIX}"]`,
  );
  const lastFolderChild = folderChildren[folderChildren.length - 1];
  const lastFolderRow =
    lastFolderChild?.closest<HTMLElement>("[data-thread-item]") ?? lastFolderChild;
  const bottomBoundary = Math.max(
    lastFolder.getBoundingClientRect().bottom,
    lastFolderRow?.getBoundingClientRect().bottom ?? Number.NEGATIVE_INFINITY,
  );
  return y <= bottomBoundary;
}

/**
 * The project folder under a point: its header or one of its thread rows. `null` means a row
 * or gap outside the folder zone, or a point off the list. `undefined` means a gap between
 * folder rows, where the caller keeps the folder it found last so the highlight does not flicker.
 */
export function sidebarFolderKeyAtPoint(
  list: Element,
  point: { readonly x: number; readonly y: number },
): string | null | undefined {
  const element = list.ownerDocument.elementFromPoint(point.x, point.y);
  if (element === null || !list.contains(element)) return null;
  const header = element.closest<HTMLElement>("[data-project-folder]");
  if (header !== null && list.contains(header)) return header.dataset.projectFolder ?? null;
  const row = element.closest<HTMLElement>("[data-thread-item]");
  if (row === null || !list.contains(row)) {
    return element === list && isWithinFolderZone(list, point.y) ? undefined : null;
  }
  const parent = row.querySelector<HTMLElement>("[data-sidebar-parent]")?.dataset.sidebarParent;
  return parent?.startsWith(FOLDER_ROW_PREFIX) ? parent.slice(FOLDER_ROW_PREFIX.length) : null;
}
