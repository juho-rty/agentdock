import {
  type AssistantMail,
  AssistantReplyError,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type AssistantRequest,
  type ModelSelection,
  type ServerConfig,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { use, useRef, useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { serverConfigForCwd } from "../../lib/modelOptions";
import { assistantClaude } from "../../lib/assistantClaude";
import {
  handoffModel,
  handoffModelOptions,
  handoffRuntimeMode,
  sameModel,
} from "../../lib/assistantHandoff";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import {
  type DraftComposerAttachment,
  createPastedTextComposerAttachment,
  removePersistedComposerAttachmentFile,
} from "../../lib/composerImages";
import { withAssistantUploads } from "../../lib/attachmentUpload";
import {
  attachmentContextRecord,
  useStickyComposerModelSelection,
} from "../../state/use-composer-drafts";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { workspaceConnections } from "../../state/workspace";
import { useNewTaskProjectDefaults } from "../threads/use-new-task-project-defaults";
import { modelSources, readExcerpt, type AssistantExcerpt } from "./assistantContext";
import { buildAssistantDelivery, matchesDestination } from "./assistantDelivery";
import type { AssistantSource } from "./assistantRouting";
import type { Destination } from "./useAssistantCatalog";

const isAssistantReplyError = Schema.is(AssistantReplyError);

async function enqueueTransfer(
  message: QueuedThreadMessage,
  notes: string,
  canSend: () => boolean,
) {
  const attachment = notes
    ? await createPastedTextComposerAttachment({
        text: notes,
        name: "AgentDock.txt",
        maxBytes: 128000,
      })
    : null;
  let queued = false;
  try {
    if (!canSend()) return false;
    if (attachment) {
      const record = attachmentContextRecord(attachment);
      await enqueueThreadOutboxMessage({
        ...message,
        text: message.text + "\n" + formatComposerContextReference(record),
        attachments: [...message.attachments, attachment],
        context: { version: 1, records: [...(message.context?.records ?? []), record] },
      });
    } else {
      await enqueueThreadOutboxMessage(message);
    }
    queued = true;
    return true;
  } finally {
    if (attachment && !queued) await removePersistedComposerAttachmentFile(attachment.fileUri);
  }
}

function connected(id: EnvironmentId) {
  return appAtomRegistry
    .get(workspaceConnections.environmentsAtom)
    .some(
      (env) => env.environmentId === id && env.isEnabled && env.connectionState === "connected",
    );
}

function canRead(source: AssistantSource) {
  if (
    !connected(source.environmentId) ||
    !readEnvironmentScope(source.environmentId, AuthOrchestrationReadScope)
  )
    return false;
  const ref = { environmentId: source.environmentId, threadId: source.id };
  const current = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  return (
    (!current || (current.deletedAt === null && current.projectId === source.projectId)) &&
    !appAtomRegistry.get(environmentThreadShells.hiddenThreadKeysAtom).has(threadKey(ref))
  );
}

function canWrite(id: EnvironmentId) {
  return (
    connected(id) &&
    readEnvironmentScope(id, AuthOrchestrationReadScope) &&
    readEnvironmentScope(id, AuthOrchestrationOperateScope)
  );
}

export type Host = ModelSelection & { readonly environmentId: EnvironmentId };

export function useAssistantDelivery(workspace: boolean, target: Destination | null) {
  const gt = useGT();
  const navigation = useNavigation();
  const tabs = useWorkspaceTabs();
  const native = use(NativeWorkspaceTabActivityContext);
  const focused = () =>
    navigation.isFocused() &&
    (!workspace || (native?.isActive() ?? tabs?.isTabActive("assistant") ?? true));
  const reply = useAtomCommand(serverEnvironment.assistantReply, {
    reportFailure: false,
    reportDefect: false,
  });
  const sendMail = useAtomCommand(serverEnvironment.assistantSendMail, {
    reportFailure: false,
    reportDefect: false,
  });
  const openChat = useAtomCommand(projectEnvironment.openChat);
  const openScratch = useAtomCommand(projectEnvironment.openScratch);
  const preview = useAtomCommand(orchestrationEnvironment.threadPreview, { reportFailure: false });
  const defaults = useNewTaskProjectDefaults(target?.project ?? null);
  const projectRoot = target?.kind === "project" ? target.project?.workspaceRoot : null;
  const checkout = useEnvironmentQuery(
    target && projectRoot
      ? vcsEnvironment.status({ environmentId: target.environmentId, input: { cwd: projectRoot } })
      : null,
  );
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const noClaude = gt(
    "Claude is unavailable on this computer. Check its sign-in and model settings.",
  );
  const noModel = gt(
    "The model chosen for this task is unavailable on this computer. Choose another model.",
  );
  const unavailable = gt("Check the connection and permissions, then try again.");
  const invalidSource = gt("Could not read your conversations. Try again.");
  const failed = gt("Could not send the message. Try again.");
  const noGmail = gt(
    "Gmail isn't connected to Claude on this computer. Connect it at claude.ai in Settings → Connectors, then try again.",
  );
  // Git status is a live subscription that never stops waiting for updates; its first value, or
  // a failure, is what settles where the task starts.
  const checkoutSettled = !projectRoot || checkout.data !== null || checkout.failure !== null;
  const ready =
    target?.kind !== "project" || (defaults.defaultWorkspaceModeSettled && checkoutSettled);
  const workspaceMode =
    target?.kind === "project" && checkout.data?.isRepo !== false
      ? defaults.defaultWorkspaceMode
      : "local";
  const branch = target?.kind === "project" ? (checkout.data?.refName ?? null) : null;
  // The model a handoff starts on is the person's to choose, never the Assistant's own.
  const targetConfig = serverConfigForCwd(
    useEnvironmentServerConfig(target?.environmentId ?? null),
    projectRoot ?? null,
  );
  const sticky = useStickyComposerModelSelection();
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const targetProjectId = target?.project?.id ?? null;
  const models =
    target && target.kind !== "assistant" ? handoffModelOptions(targetConfig, targetProjectId) : [];
  const handoff = handoffModel({
    config: targetConfig,
    projectId: targetProjectId,
    options: models,
    picked,
    projectDefault: target?.project
      ? defaults.projectSettings.settings.defaultModelSelection
      : targetConfig
        ? resolveProjectSettings(targetConfig.settings, null).settings.defaultModelSelection
        : null,
    sticky,
  });

  async function run<T>(operation: () => Promise<T>) {
    if (lock.current || !focused()) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    return operation()
      .catch(() => {
        setError(failed);
      })
      .finally(() => {
        lock.current = false;
        setBusy(false);
      });
  }

  function valid(id: EnvironmentId, excerpts: readonly AssistantExcerpt[]) {
    if (!focused() || !canWrite(id)) {
      setError(unavailable);
      return false;
    }
    if (excerpts.some((e) => !canRead(e.source))) {
      setError(invalidSource);
      return false;
    }
    return true;
  }

  // Skips a conversation that is offline, hidden or empty; fails only when none can be read.
  function read(sources: readonly AssistantSource[]) {
    return run(async () => {
      const excerpts: AssistantExcerpt[] = [];
      for (const source of sources) {
        if (!focused()) return;
        if (!canRead(source)) continue;
        const result = await preview({
          environmentId: source.environmentId,
          input: { threadId: source.id },
        });
        const excerpt = result._tag === "Success" ? readExcerpt(source, result.value) : null;
        if (excerpt && canRead(source)) excerpts.push(excerpt);
      }
      if (!focused()) return;
      if (!excerpts.length) return setError(invalidSource);
      return excerpts;
    });
  }

  function ask(
    host: Host,
    request: string,
    history: AssistantRequest["history"],
    excerpts: readonly AssistantExcerpt[],
    attachments: readonly DraftComposerAttachment[],
    projects: NonNullable<AssistantRequest["projects"]> = [],
    mail?: AssistantRequest["mail"],
  ) {
    return run(async () => {
      const { environmentId, instanceId, model } = host;
      if (!valid(environmentId, excerpts)) return;
      const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
      if (!config?.assistantReplies || assistantClaude(config, instanceId)?.model !== model)
        return setError(noClaude);
      if (attachments.length && !config.assistantAttachments)
        return setError(gt("This server does not support file attachments."));
      // Only a server that reads Gmail is offered it.
      const gmail = config.assistantMail ? mail : undefined;
      const send = async (files: NonNullable<AssistantRequest["attachments"]>) => {
        if (!valid(environmentId, excerpts)) return;
        const result = await reply({
          environmentId,
          input: {
            instanceId,
            model,
            request,
            history,
            sources: modelSources(excerpts),
            ...(files.length ? { attachments: files } : {}),
            ...(projects.length ? { projects } : {}),
            ...(gmail ? { mail: gmail } : {}),
          },
        });
        if (result._tag === "Success") return result.value;
        const error = squashAtomCommandFailure(result);
        if (isAssistantReplyError(error)) {
          if (error.reason === "unavailable") return setError(noClaude);
          if (error.reason === "mail") return setError(noGmail);
          if (error.reason === "attachment")
            return setError(
              gt("Could not read the attachments. Check the file type and size, then try again."),
            );
        }
        return setError(failed);
      };
      return attachments.length ? withAssistantUploads(environmentId, attachments, send) : send([]);
    });
  }

  /** Sends the email exactly as the person reviewed it; `key` lets a retry join a send in flight. */
  function mail(host: Host, draft: AssistantMail, key: string) {
    return run(async () => {
      const { environmentId, instanceId, model } = host;
      if (!valid(environmentId, [])) return;
      const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
      if (!config?.assistantMail || assistantClaude(config, instanceId)?.model !== model)
        return setError(noClaude);
      const result = await sendMail({
        environmentId,
        input: { instanceId, model, key, mail: draft },
      });
      if (result._tag === "Success") return result.value;
      const error = squashAtomCommandFailure(result);
      if (isAssistantReplyError(error)) {
        if (error.reason === "unavailable") return setError(noClaude);
        if (error.reason === "mail") return setError(noGmail);
      }
      return setError(gt("Could not send the email. Try again."));
    });
  }

  function transfer(
    mode: "agent" | "chat",
    draft: Pick<QueuedThreadMessage, "text" | "attachments" | "context">,
    excerpts: readonly AssistantExcerpt[],
    notes: string,
  ) {
    return run(async () => {
      if (
        !target ||
        !ready ||
        target.kind === "assistant" ||
        (target.kind === "chat") !== (mode === "chat")
      )
        return setError(unavailable);
      const chosen = handoff;
      if (!chosen) return setError(noModel);
      const { environmentId } = target;
      if (!valid(environmentId, excerpts)) return;
      if (notes && draft.attachments.length >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
        return setError(
          gt("You can attach up to {max} attachments per message.", {
            max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
          }),
        );
      let project = target.project;
      if (!project && target.kind !== "project") {
        const open = target.kind === "chat" ? openChat : openScratch;
        const result = await open({ environmentId, input: {} });
        if (result._tag === "Success") project = result.value;
      }
      if (!project || !matchesDestination(target, project)) return setError(unavailable);
      const config = serverConfigForCwd(
        appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)),
        project.workspaceRoot,
      );
      if (!config) return setError(unavailable);
      const settings = target.project
        ? defaults.projectSettings.settings
        : resolveProjectSettings(config.settings, project.id, project).settings;
      const offered = (current: ServerConfig | null | undefined) =>
        handoffModelOptions(current, project.id).some((o) => sameModel(o.selection, chosen));
      const runtimeMode = handoffRuntimeMode(config, chosen);
      if (!offered(config) || !runtimeMode) return setError(noModel);
      if (workspaceMode === "worktree" && !branch)
        return setError(gt("Choose a base branch in a new task to use a worktree."));
      const message = buildAssistantDelivery({
        metadata: makeTurnCommandMetadata(),
        text: draft.text,
        attachments: draft.attachments,
        ...(draft.context ? { context: draft.context } : {}),
        mode,
        target,
        project,
        model: chosen,
        runtimeMode,
        workspaceMode,
        branch,
        startFromOrigin: settings.newWorktreesStartFromOrigin,
      });
      if (!message) return setError(unavailable);
      const queued = await enqueueTransfer(message, notes, () => {
        if (!valid(environmentId, excerpts)) return false;
        const current = appAtomRegistry.get(
          environmentProjects.projectAtom({ environmentId, projectId: project.id }),
        );
        if (
          (target.project && !current) ||
          (current && !matchesDestination({ ...target, project }, current))
        ) {
          setError(unavailable);
          return false;
        }
        const latest = serverConfigForCwd(
          appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)),
          project.workspaceRoot,
        );
        if (!offered(latest)) {
          setError(noModel);
          return false;
        }
        return true;
      });
      if (queued) return { environmentId, threadId: message.threadId, mode };
    });
  }
  return {
    read,
    ask,
    mail,
    transfer,
    ready,
    workspaceMode,
    branch,
    busy,
    error,
    setError,
    focused,
    models,
    model: handoff,
    chooseModel: setPicked,
  };
}
