import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveThreadTitleRename } from "./thread-title-rename";

export interface RenamableThread {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
}

/** Asks for a new title and saves it, as the thread list's Rename does. */
export function useThreadRenamePrompt() {
  const updateThreadMetadata = useAtomCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  return (thread: RenamableThread) => {
    const commit = (title: string) => {
      const resolution = resolveThreadTitleRename({ title, originalTitle: thread.title });
      if (resolution.action === "reject-empty") {
        Dialog.alert(m(msg("Could not rename thread")), m(msg("Thread title cannot be empty.")));
        return;
      }
      if (resolution.action === "noop") return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      void updateThreadMetadata({
        environmentId: thread.environmentId,
        input: { threadId: thread.id, title: resolution.title },
      }).then((result) => {
        if (result._tag === "Success") return;
        const error = Cause.squash(result.cause);
        Dialog.alert(
          m(msg("Could not rename thread")),
          error instanceof Error && errorDisplayMessage(error, m) !== null
            ? (errorDisplayMessage(error, m) ?? error.message)
            : m(msg("The thread could not be renamed.")),
        );
      });
    };

    Dialog.prompt({
      title: m(msg("Rename thread")),
      initialValue: thread.title,
      confirmText: m(msg("Rename", { $context: "verb, confirms renaming a thread" })),
      onConfirm: commit,
    });
  };
}
