import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  resolveSubagentMetadata,
  subagentCardDetail,
} from "@t3tools/client-runtime/state/subagent-display";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  OrchestrationV2Subagent,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { useEnvironmentServerConfig, useProject, useThreadShell } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { SUBAGENT_TONE_TEXT_CLASS, SubagentStatusDot } from "../threads/SubagentStatusDot";
import { subagentCardElapsed } from "../threads/subagent-card-presentation";
import {
  resolveSubagentRowPresentation,
  subagentThreadTarget,
} from "../threads/threadAgentsPresentation";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";
import { AssistantPaneVisible } from "./AssistantPane";

export type AssistantSubagent = Pick<
  OrchestrationV2Subagent,
  | "id"
  | "threadId"
  | "childThreadId"
  | "model"
  | "modelSelection"
  | "driver"
  | "providerInstanceId"
  | "title"
  | "prompt"
  | "status"
  | "progress"
  | "result"
  | "startedAt"
  | "completedAt"
  | "remoteChild"
>;

function TaskElapsed({ subagent }: { readonly subagent: AssistantSubagent }) {
  const messages = useMessages();
  const live = isActiveSubagentStatus(subagent.status);
  const visible = live && use(AssistantPaneVisible);
  const nowMs = useVisibleSecondClock(visible);
  const elapsed = subagentCardElapsed([subagent], nowMs, messages);
  return elapsed ? (
    <Text className="text-xs tabular-nums text-foreground-muted">{elapsed}</Text>
  ) : null;
}

/**
 * Duet-style inline live task card for a background agent task delegated by the Assistant.
 * Shows live status, target project/computer/model, progress or result preview, inline child
 * approval controls when waiting for permission, and opens the full child thread on tap.
 */
export function AssistantTaskCard(props: {
  readonly environmentId: EnvironmentId;
  readonly subagent: AssistantSubagent;
  readonly childApproval?: ChildThreadApproval | null;
  readonly onOpen: (ref: ScopedThreadRef) => void;
  readonly onRespondChildApproval?: (
    ref: ScopedThreadRef,
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  readonly onStop?: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { presentationById } = useEnvironments();
  const [responding, setResponding] = useState(false);

  const target = subagentThreadTarget(props.subagent, props.environmentId, (id) =>
    presentationById.has(id),
  );
  const childThreadShell = useThreadShell(target);
  const childShell = childThreadShell?.source;
  const childProject = useProject(
    childShell ? scopeProjectRef(target!.environmentId, childShell.projectId) : null,
  );
  const parentShell = useThreadShell(
    scopeThreadRef(props.environmentId, props.subagent.threadId),
  )?.source;
  const parentProject = useProject(
    parentShell ? scopeProjectRef(props.environmentId, parentShell.projectId) : null,
  );
  const targetEnvironmentId = props.subagent.remoteChild?.environmentId ?? props.environmentId;
  const config = useEnvironmentServerConfig(targetEnvironmentId);

  const presentation = resolveSubagentRowPresentation(props.subagent, target !== null, messages);
  const live = isActiveSubagentStatus(props.subagent.status);

  const needsApproval =
    props.childApproval != null ||
    childThreadShell?.hasPendingApprovals === true ||
    childThreadShell?.hasPendingUserInput === true;
  const detail = subagentCardDetail(presentation.detail);

  const providers = (config?.providers ?? []).map((candidate) => {
    const rawConfig = config?.settings.providerInstances[candidate.instanceId]?.config;
    const instanceConfig =
      rawConfig !== null && typeof rawConfig === "object"
        ? (rawConfig as Readonly<Record<string, unknown>>)
        : null;
    const agentId = instanceConfig?.source === "local" ? undefined : instanceConfig?.agentId;
    return {
      ...candidate,
      driverKind: candidate.driver,
      accentColor: normalizeProviderAccentColor(candidate.accentColor),
      acpRegistryAgentId: typeof agentId === "string" ? agentId.trim() || undefined : undefined,
    };
  });
  const provider = providers.find(
    (candidate) => candidate.instanceId === props.subagent.providerInstanceId,
  );
  const showBadge = provider !== undefined && shouldShowInstanceBadge(provider, providers);
  const driver =
    provider?.driver ??
    (props.subagent.remoteChild === undefined ? props.subagent.driver : undefined);

  const { modelLabel } = resolveSubagentMetadata(
    {
      model: props.subagent.model,
      modelSelection: props.subagent.modelSelection,
      provider,
      parentThread: parentShell,
      childThread: childShell,
      parentProject,
      childProject,
    },
    messages,
  );

  const projectLabel =
    childProject && !childProject.isAssistant
      ? childProject.title
      : (props.subagent.remoteChild?.label ?? null);
  const computerLabel =
    props.subagent.remoteChild?.label ??
    (presentationById.size > 1
      ? (presentationById.get(targetEnvironmentId)?.entry.target.label ?? null)
      : null);

  const statusText = needsApproval ? gt("Needs approval") : presentation.statusLabel;

  const handleChildDecision = async (decision: ProviderApprovalDecision) => {
    if (!props.childApproval || !props.onRespondChildApproval || responding) return;
    setResponding(true);
    await props
      .onRespondChildApproval(
        props.childApproval.thread,
        props.childApproval.approval.requestId,
        decision,
      )
      .finally(() => setResponding(false));
  };

  const cardBody = (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-2.5">
        {needsApproval ? (
          <View className="size-2.5 rounded-full bg-warning-foreground" />
        ) : (
          <SubagentStatusDot tone={presentation.tone} placement="sheet" />
        )}
        <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-semibold text-sm text-foreground">
          {presentation.title}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <Text
            className={cn(
              "text-xs font-t3-medium",
              needsApproval
                ? "text-warning-foreground"
                : SUBAGENT_TONE_TEXT_CLASS[presentation.tone],
            )}
          >
            {statusText}
          </Text>
          <TaskElapsed subagent={props.subagent} />
          {target !== null ? (
            <SymbolView name="chevron.right" size={11} tintColorClassName="accent-icon-subtle" />
          ) : null}
        </View>
      </View>

      <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1 pl-5">
        {projectLabel ? (
          <View className="flex-row items-center gap-1">
            <SymbolView name="folder" size={11} tintColorClassName="accent-icon-muted" />
            <Text numberOfLines={1} className="text-xs text-foreground-muted">
              {projectLabel}
            </Text>
          </View>
        ) : null}
        {computerLabel && computerLabel !== projectLabel ? (
          <View className="flex-row items-center gap-1">
            <SymbolView name="desktopcomputer" size={11} tintColorClassName="accent-icon-muted" />
            <Text numberOfLines={1} className="text-xs text-foreground-muted">
              {computerLabel}
            </Text>
          </View>
        ) : null}
        <View className="flex-row items-center gap-1">
          {showBadge ? (
            <ProviderInstanceIcon
              provider={provider.driver}
              iconUrl={provider.iconUrl}
              size={11}
              displayName={resolveProviderInstanceDisplayName(provider)}
              accentColor={provider.accentColor}
              showBadge
            />
          ) : driver === undefined ? (
            <SymbolView name="robot" size={11} tintColorClassName="accent-icon-muted" />
          ) : (
            <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={11} />
          )}
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {modelLabel}
          </Text>
        </View>
      </View>

      {detail ? (
        <Text
          numberOfLines={2}
          className={cn(
            "pl-5 text-xs leading-4 text-foreground-muted",
            presentation.tone === "failed" && SUBAGENT_TONE_TEXT_CLASS.failed,
          )}
        >
          {detail}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View
      className={cn(
        "overflow-hidden rounded-2xl border bg-card",
        needsApproval ? "border-warning-foreground/40" : "border-border",
      )}
    >
      <Pressable
        accessibilityRole={target !== null ? "button" : undefined}
        accessibilityLabel={`${presentation.title}, ${statusText}`}
        disabled={target === null}
        onPress={() => {
          if (target !== null) props.onOpen(target);
        }}
        className="px-3.5 py-3 active:bg-subtle"
      >
        {cardBody}
      </Pressable>

      {props.childApproval && props.onRespondChildApproval ? (
        <View className="gap-2 border-t border-border bg-card-alt px-3.5 py-2.5">
          <View className="flex-row items-start gap-2">
            <SymbolView
              name="exclamationmark.triangle"
              size={13}
              tintColorClassName="accent-warning-foreground"
            />
            <Text numberOfLines={2} className="flex-1 text-xs leading-4 text-foreground-secondary">
              {props.childApproval.approval.detail ??
                props.childApproval.approval.appName ??
                gt("Approval required to continue")}
            </Text>
          </View>
          <View className="flex-row justify-end gap-2">
            <Button
              size="compact"
              tone="secondary"
              label={gt("Decline", { $context: "verb, rejects the approval request" })}
              disabled={responding}
              onPress={() => void handleChildDecision("decline")}
            />
            <Button
              size="compact"
              tone="primary"
              label={gt("Allow once")}
              loading={responding}
              disabled={responding}
              onPress={() => void handleChildDecision("accept")}
            />
          </View>
        </View>
      ) : live && target !== null && props.onStop ? (
        <View className="flex-row items-center justify-end border-t border-border/60 px-3 py-1.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Stop task")}
            onPress={() => props.onStop?.(target)}
            className="flex-row items-center gap-1 rounded-full px-2.5 py-1 active:bg-subtle"
          >
            <SymbolView name="stop.fill" size={10} tintColorClassName="accent-icon-muted" />
            <Text className="text-xs font-t3-medium text-foreground-muted">{gt("Stop")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
