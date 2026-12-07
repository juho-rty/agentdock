import { FolderInputIcon, MessagesSquareIcon } from "lucide-react";
import { useGT } from "gt-react";
import { createPortal } from "react-dom";

import { useThreadContextDragGhost } from "./threadContextDrag";

export function ThreadContextDragGhost() {
  const gt = useGT();
  const ghost = useThreadContextDragGhost();
  if (ghost === null) return null;
  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-[100] flex max-w-72 flex-col items-start gap-1.5 rounded-lg border bg-popover px-3 py-2 text-sm shadow-lg"
      style={{ transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }}
    >
      <span className="flex max-w-full items-center gap-2">
        <MessagesSquareIcon className="size-4 shrink-0 text-secondary-label" />
        <span className="truncate">{ghost.title}</span>
        {ghost.count > 1 ? (
          <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs text-secondary-label">
            +{ghost.count - 1}
          </span>
        ) : null}
      </span>
      {ghost.destination !== undefined ? (
        <span className="inline-flex h-5 max-w-full items-center gap-1 rounded-sm border border-primary/40 bg-primary/10 px-1.5 text-2xs font-medium text-primary">
          <FolderInputIcon className="size-3 shrink-0" />
          <span className="truncate">
            {gt("Move to {project}", {
              project: ghost.destination,
              $context: "badge on a dragged thread over a sidebar project folder",
            })}
          </span>
        </span>
      ) : null}
    </div>,
    document.body,
  );
}
