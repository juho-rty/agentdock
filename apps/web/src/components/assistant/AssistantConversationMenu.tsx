import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, LaptopIcon, MenuIcon, SquarePenIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";

const CONVERSATIONS_SHOWN = 20;

/** The Assistant's conversation history: switch, delete, or start a new one. */
export function AssistantConversationMenu(props: {
  readonly conversations: ReadonlyArray<{
    readonly id: ThreadId;
    readonly title: string;
    readonly updatedAt: string;
  }>;
  readonly activeThreadId: ThreadId | null;
  readonly ready: boolean;
  readonly onSelect: (threadId: ThreadId) => void;
  readonly onNew: () => void;
  readonly onDelete: (threadId: ThreadId) => Promise<unknown>;
  readonly onManageComputers: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const [open, setOpen] = useState(false);

  const confirmDelete = async (threadId: ThreadId, title: string) => {
    setOpen(false);
    const api = readLocalApi();
    if (!api) return;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        [
          gt('Delete conversation "{title}"?', { title }),
          gt("This permanently clears its conversation history."),
        ].join("\n"),
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    await props.onDelete(threadId);
  };

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <Button variant="glass" size="icon-xl" aria-label={gt("Assistant conversations")} />
        }
      >
        <MenuIcon />
      </MenuTrigger>
      <MenuPopup align="start" className="w-80">
        <MenuItem disabled={!props.ready} onClick={props.onNew}>
          <SquarePenIcon />
          <MenuItemLabel>{gt("New conversation")}</MenuItemLabel>
        </MenuItem>
        {props.conversations.length > 0 ? <MenuSeparator /> : null}
        {props.conversations.slice(0, CONVERSATIONS_SHOWN).map((conversation) => {
          const current = conversation.id === props.activeThreadId;
          const title = conversation.title.trim() || gt("New conversation");
          return (
            <div key={conversation.id} className="group/conversation flex items-center gap-1">
              <MenuItem
                className="min-w-0 flex-1"
                aria-current={current ? "true" : undefined}
                onClick={() => props.onSelect(conversation.id)}
              >
                <CheckIcon className={cn(!current && "invisible")} />
                <MenuItemLabel className="flex-1">{title}</MenuItemLabel>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {formatRelativeTimeLabel(conversation.updatedAt, nowMs, messages)}
                </span>
              </MenuItem>
              {/* Out of the tab order so opening the menu never focuses a destructive action. */}
              <button
                type="button"
                tabIndex={-1}
                aria-label={gt("Delete conversation")}
                onClick={(event) => {
                  event.stopPropagation();
                  void confirmDelete(conversation.id, title);
                }}
                className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-opacity group-hover/conversation:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 pointer-coarse:opacity-100"
              >
                <Trash2Icon className="size-3.5" />
              </button>
            </div>
          );
        })}
        <MenuSeparator />
        <MenuItem onClick={props.onManageComputers}>
          <LaptopIcon />
          <MenuItemLabel>{gt("Manage computers")}</MenuItemLabel>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
