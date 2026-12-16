/**
 * Sends a Web Push to every subscribed browser, and an APNs alert to every registered iPhone,
 * when a thread needs approval or input, finishes or fails. Orchestration never waits on it:
 * events are queued and each delivery runs in its own fiber with its failures logged.
 */
import {
  isListedThreadLineage,
  OrchestratorMcpFailure,
  OrchestratorMcpThreadListResult,
  type EnvironmentId,
  type OrchestratorMcpThreadListItem,
  type ThreadId,
} from "@t3tools/contracts";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import { extractThreadNotificationDetail } from "@t3tools/shared/threadNotificationText";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ApnsRegistrations from "../persistence/ApnsRegistrations.ts";
import * as WebPushSubscriptions from "../persistence/WebPushSubscriptions.ts";
import {
  eventThreadId,
  makeAgentAwarenessPublishWorker,
  shouldPublishAgentAwarenessEvent,
  snoozedCompletion,
  waitingApprovalId,
} from "../relay/AgentAwarenessRelay.ts";
import { forkParked } from "../serverActivation.ts";
import { apnsAlert, parseApnsLabels } from "./apns.ts";
import * as ApnsClient from "./ApnsClient.ts";
import { getOrCreateVapidKeyPair } from "./vapidKeys.ts";
import {
  buildWebPushRequest,
  isWebPushInputError,
  WebPushInputError,
  type VapidKeyPair,
} from "./webPush.ts";
import {
  decideThreadAlert,
  encodeWebPushMessage,
  filterDeliverableWebPushSubscriptions,
  NOTHING_ANNOUNCED,
  observeThreadAlert,
  webPushMessage,
  type WebPushAlertKind,
  type WebPushMessage,
} from "./webPushAlerts.ts";
import {
  makePeerAlertMemory,
  peerHasActiveWork,
  peerThreadAlertDetail,
  peerThreadIsAssistant,
  peerThreadReadArguments,
  stepPeerAlerts,
  type PeerAlertMemory,
} from "./peerWebPushAlerts.ts";

/**
 * A finished run can pick up again at once: a queued follow-up, or a background task
 * waking it. The completion is announced only if it still stands after this long, as
 * AgentAwarenessRelay does for its own alerts.
 */
const COMPLETION_CONFIRM_MS = 5_000;
/** Peer completions wait briefly in case a queued follow-up or wake starts immediately. */
const PEER_COMPLETION_CONFIRM_MS = 2_500;
/** An offline phone still gets the news within a day; older news is not worth a buzz. */
const PUSH_TTL_SECONDS = 24 * 60 * 60;
const PUSH_TIMEOUT = "15 seconds";
/** Poll intervals for each linked peer's own watch loop (isolated per peer so one slow/asleep peer never stalls others). */
const PEER_ACTIVE_POLL_INTERVAL_MS = 2_500;
const PEER_IDLE_POLL_INTERVAL_MS = 6_000;
const PEER_UNREACHABLE_POLL_INTERVAL_MS = 12_000;
const PEER_SYNC_INTERVAL_MS = 5_000;
/** Any peer first reached after this server startup window alerts on pre-existing user waits immediately. */
const PEER_INITIAL_SEED_WINDOW_MS = 30_000;
const PEER_POLL_CALL_TIMEOUT = "10 seconds";
/** The listing is newest-updated first, so one page holds whatever changed since the last. */
const PEER_LIST_LIMIT = 100;
/** The first listing reads further back, so older threads coming back into view stay quiet. */
const PEER_SEED_MAX_PAGES = 10;
// The narrowest modes: listing only reads.
const PEER_CALL_LIMITS: PeerMcpClient.PeerCallLimits = {
  runtimeMode: "approval-required",
  interactionMode: "default",
};
// Apple wants a contact in every token. Only an identifier: nothing is served at this address,
// and it stays as it is so the subscriptions phones already hold keep working.
const VAPID_SUBJECT = "https://agentdock-phone.juho-agentdock.workers.dev";

interface Announcement {
  readonly kind: WebPushAlertKind;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly isAssistant?: boolean;
}

/** A topic may hold 32 URL-safe characters; thread ids can be longer or carry others. */
function pushTopic(threadId: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const char of threadId) {
    hash ^= BigInt(char.codePointAt(0) ?? 0);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

const pushHost = (endpoint: string): string => {
  try {
    return new URL(endpoint).host;
  } catch {
    return "invalid";
  }
};

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const subscriptions = yield* WebPushSubscriptions.WebPushSubscriptionsRepository;
    const registrations = yield* ApnsRegistrations.ApnsRegistrationsRepository;
    const apns = yield* ApnsClient.ApnsClient;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
    const peerLinks = yield* PeerLinks.PeerLinks;
    const peerMcp = yield* PeerMcpClient.PeerMcpClient;
    const managedFoldersOption = yield* Effect.serviceOption(
      ManagedProjectFolders.ManagedProjectFolders,
    );
    const httpClient = yield* HttpClient.HttpClient;
    const sql = yield* SqlClient.SqlClient;
    const scope = yield* Effect.scope;

    /** The last occasion seen per top-level thread; see decideThreadAlert. */
    const remembered = new Map<ThreadId, string>();
    /** The last request announced for each subagent, which asks on its top-level thread. */
    const announcedChildRequests = new Map<ThreadId, string>();
    const heldCompletions = new Map<ThreadId, { identity: string; dueAt: number }>();

    const readThread = (threadId: ThreadId) =>
      threads
        .getAgentAwarenessSnapshot(threadId)
        .pipe(Effect.map((snapshot) => snapshot.threads[0] ?? null));

    const findTopLevelThread = Effect.fnUntraced(function* (child: AgentAwarenessThread) {
      const seen = new Set<ThreadId>([child.id]);
      let current: AgentAwarenessThread | null = child;
      while (current !== null && !isListedThreadLineage(current.lineage)) {
        const parentId: ThreadId | null = current.lineage.parentThreadId;
        if (parentId === null || seen.has(parentId)) return null;
        seen.add(parentId);
        current = yield* readThread(parentId);
      }
      return current;
    });

    const sendOne = Effect.fnUntraced(function* (input: {
      readonly subscription: WebPushSubscriptions.WebPushSubscriptionRow;
      readonly message: WebPushMessage;
      readonly vapid: VapidKeyPair;
      readonly topic: string;
    }) {
      const nowMillis = yield* Clock.currentTimeMillis;
      const request = yield* Effect.try({
        try: () =>
          buildWebPushRequest({
            subscription: input.subscription,
            payload: encodeWebPushMessage(input.message),
            vapid: input.vapid,
            subject: VAPID_SUBJECT,
            nowSeconds: nowMillis / 1000,
            ttlSeconds: PUSH_TTL_SECONDS,
            topic: input.topic,
          }),
        catch: (cause) =>
          isWebPushInputError(cause) ? cause : new WebPushInputError({ message: String(cause) }),
      });
      const response = yield* HttpClientRequest.post(request.url).pipe(
        HttpClientRequest.setHeaders(request.headers),
        HttpClientRequest.bodyUint8Array(request.body, "application/octet-stream"),
        httpClient.execute,
        Effect.timeout(PUSH_TIMEOUT),
      );
      const host = pushHost(input.subscription.endpoint);
      if (response.status === 404 || response.status === 410) {
        // The browser unsubscribed or the app was removed; the endpoint will never work again.
        yield* subscriptions.remove(input.subscription.endpoint);
        yield* Effect.logInfo("web push subscription expired; removed", { host });
      } else if (response.status < 200 || response.status >= 300) {
        const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
        yield* Effect.logWarning("web push rejected", {
          host,
          status: response.status,
          detail: detail.slice(0, 200),
        });
      }
    });

    const deliver = Effect.fn("WebPushNotifier.deliver")(function* (
      threadId: ThreadId,
      message: WebPushMessage,
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const rows = yield* subscriptions.listDeliverable(now);
      if (rows.length === 0) return;
      const apnsDelivering =
        apns.configured && (yield* registrations.listDeliverable(now)).length > 0;
      const deliverable = filterDeliverableWebPushSubscriptions(rows, apnsDelivering);
      if (deliverable.length === 0) return;
      const vapid = yield* getOrCreateVapidKeyPair(secrets);
      const topic = pushTopic(threadId);
      yield* Effect.forEach(
        deliverable,
        (subscription) =>
          sendOne({ subscription, message, vapid, topic }).pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : Effect.logWarning("web push delivery failed", {
                    host: pushHost(subscription.endpoint),
                    cause: Cause.pretty(cause),
                  }),
            ),
          ),
        { concurrency: 4, discard: true },
      );
    });

    const sendApns = Effect.fnUntraced(function* (
      registration: ApnsRegistrations.ApnsRegistrationRow,
      announcement: Announcement,
      expiresAtSeconds: number,
      detail: string | null,
    ) {
      const verdict = yield* apns.send({
        deviceToken: registration.deviceToken,
        topic: registration.topic,
        environment: registration.environment,
        alert: apnsAlert({
          ...announcement,
          detail,
          labels: parseApnsLabels(registration.labelsJson),
        }),
        expiresAtSeconds,
      });
      if (verdict.kind === "token-gone") {
        // The app was removed or its token replaced; Apple will refuse this token from now on.
        yield* registrations.remove(registration.deviceToken);
        yield* Effect.logInfo("APNs device token no longer valid; removed", {
          reason: verdict.reason,
        });
      } else if (verdict.kind !== "delivered") {
        yield* Effect.logWarning("APNs rejected a push", {
          topic: registration.topic,
          environment: registration.environment,
          reason: verdict.kind === "rejected" ? verdict.reason : "ExpiredProviderToken",
        });
      }
    });

    /** Sends the APNs alert, putting sanitized work/request detail in the body when available. */
    const deliverApns = Effect.fn("WebPushNotifier.deliverApns")(function* (
      announcement: Announcement,
      detail: string | null,
    ) {
      if (!apns.configured) return;
      const now = yield* DateTime.now;
      const rows = yield* registrations.listDeliverable(DateTime.formatIso(now));
      if (rows.length === 0) return;
      const expiresAtSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000) + PUSH_TTL_SECONDS;
      yield* Effect.forEach(
        rows,
        (registration) =>
          sendApns(registration, announcement, expiresAtSeconds, detail).pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : Effect.logWarning("APNs delivery failed", {
                    topic: registration.topic,
                    cause: Cause.pretty(cause),
                  }),
            ),
          ),
        { concurrency: 4, discard: true },
      );
    });

    /** Whether any browser or phone would receive an alert now. */
    const hasRecipients = Effect.gen(function* () {
      const now = DateTime.formatIso(yield* DateTime.now);
      if ((yield* subscriptions.listDeliverable(now)).length > 0) return true;
      return apns.configured && (yield* registrations.listDeliverable(now)).length > 0;
    });

    /**
     * Starts every delivery and returns at once, so a slow push service holds nothing up. Each
     * channel logs its own failure, so one failing never cancels the other.
     */
    const deliverAll = (
      announcement: Announcement,
      readContent: Effect.Effect<{ readonly detail: string | null; readonly isAssistant: boolean }>,
    ) => {
      const logFailure = (channel: string) =>
        Effect.catchCause((cause: Cause.Cause<unknown>) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning(`${channel} announcement failed`, {
                environmentId: announcement.environmentId,
                threadId: announcement.threadId,
                cause: Cause.pretty(cause),
              }),
        );
      return readContent.pipe(
        Effect.flatMap(({ detail, isAssistant }) => {
          if (isAssistant && announcement.kind === "completed" && !detail) return Effect.void;
          return Effect.all(
            [
              deliver(
                announcement.threadId,
                webPushMessage({ ...announcement, isAssistant, lastMessage: detail }),
              ).pipe(logFailure("web push")),
              deliverApns({ ...announcement, isAssistant }, detail).pipe(logFailure("APNs")),
            ],
            { concurrency: "unbounded", discard: true },
          );
        }),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
    };

    /** The agent's latest reply on the thread (scoped to the latest run when known); thinking is not a reply. */
    const readLastMessage = (threadId: ThreadId, latestRunId: string | null) =>
      (latestRunId !== null
        ? sql<{ readonly text: string | null }>`
            SELECT json_extract(payload_json, '$.text') AS text
            FROM orchestration_v2_projection_messages
            WHERE thread_id = ${threadId}
              AND run_id = ${latestRunId}
              AND role = 'assistant'
              AND message_id NOT LIKE '%thinking%'
              AND COALESCE(json_extract(payload_json, '$.phase'), '') != 'commentary'
            ORDER BY updated_at DESC, created_at DESC
            LIMIT 1
          `
        : sql<{ readonly text: string | null }>`
            SELECT json_extract(payload_json, '$.text') AS text
            FROM orchestration_v2_projection_messages
            WHERE thread_id = ${threadId}
              AND role = 'assistant'
              AND message_id NOT LIKE '%thinking%'
              AND COALESCE(json_extract(payload_json, '$.phase'), '') != 'commentary'
            ORDER BY updated_at DESC, created_at DESC
            LIMIT 1
          `
      ).pipe(
        Effect.map((rows) => rows[0]?.text ?? null),
        Effect.orElseSucceed(() => null),
      );

    const readRecentAlertItems = (threadId: ThreadId) =>
      sql<{ readonly payloadJson: string }>`
        SELECT payload_json AS payloadJson
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId}
          AND type IN (
            'assistant_message',
            'proposed_plan',
            'approval_request',
            'user_input_request',
            'secret_request',
            'link_request',
            'dynamic_tool',
            'command_execution',
            'error'
          )
        ORDER BY ordinal DESC
        LIMIT 16
      `.pipe(
        Effect.map((rows) => {
          const parsed: Array<unknown> = [];
          for (const row of rows.toReversed()) {
            try {
              parsed.push(JSON.parse(row.payloadJson));
            } catch {
              // Ignore malformed projection row.
            }
          }
          return parsed;
        }),
        Effect.orElseSucceed((): ReadonlyArray<unknown> => []),
      );

    const readThreadLastError = (threadId: ThreadId) =>
      sql<{ readonly lastError: string | null }>`
        SELECT json_extract(sessions.payload_json, '$.lastError') AS lastError
        FROM orchestration_v2_projection_provider_sessions AS sessions
        INNER JOIN orchestration_v2_projection_provider_session_bindings AS bindings
          ON bindings.provider_session_id = sessions.provider_session_id
        WHERE bindings.thread_id = ${threadId}
        ORDER BY sessions.updated_at DESC
        LIMIT 1
      `.pipe(
        Effect.map((rows) => rows[0]?.lastError ?? null),
        Effect.orElseSucceed(() => null),
      );

    const readThreadAlertDetail = Effect.fnUntraced(function* (
      threadId: ThreadId,
      kind: WebPushAlertKind,
      latestRunId: string | null,
      requestId?: string,
      isAssistant = false,
    ) {
      const [lastMessage, items, lastError] = yield* Effect.all(
        [
          readLastMessage(threadId, latestRunId),
          readRecentAlertItems(threadId),
          kind === "failed" ? readThreadLastError(threadId) : Effect.succeed(null),
        ],
        { concurrency: "unbounded" },
      );
      return extractThreadNotificationDetail({
        kind,
        isAssistant,
        items,
        lastMessage,
        lastError,
        runId: latestRunId,
        requestId: requestId ?? null,
      });
    });

    const isAssistantThread = (thread: AgentAwarenessThread) =>
      Option.match(managedFoldersOption, {
        onNone: () => Effect.succeed(false),
        onSome: (folders) =>
          folders
            .isAssistantProject(thread.projectId)
            .pipe(Effect.catchDefect(() => Effect.succeed(false))),
      });

    const announce = (
      environmentId: EnvironmentId,
      thread: AgentAwarenessThread,
      kind: WebPushAlertKind,
      readDetail?: Effect.Effect<string | null>,
    ) =>
      deliverAll(
        { kind, environmentId, threadId: thread.id, threadTitle: thread.title },
        Effect.gen(function* () {
          const isAssistant = yield* isAssistantThread(thread);
          const detail = yield* (
            readDetail ??
              readThreadAlertDetail(
                thread.id,
                kind,
                thread.latestRunId ?? null,
                thread.pendingRuntimeRequest?.id,
                isAssistant,
              )
          );
          return { detail, isAssistant };
        }),
      );

    const isAssistantBackgroundThread = (thread: AgentAwarenessThread) =>
      thread.createdBy === "user" ? Effect.succeed(false) : isAssistantThread(thread);

    const observe = (
      environmentId: EnvironmentId,
      thread: AgentAwarenessThread,
      quietCompletion: boolean,
    ) => {
      // The phone hears about every finished turn, even one that left a build or a delegate
      // to report back later: the reply is there to read now. Each wake that follows is a
      // new run and sends its own, which replaces this one on the phone. Only a monitor's
      // per-line wakes stay held, or a log would buzz the phone on every line.
      const turnView: AgentAwarenessThread = {
        ...thread,
        pendingBackgroundTasks: (thread.pendingBackgroundTasks ?? [])
          .filter((task) => task.kind === "monitor")
          .map(({ awaited: _awaited, ...task }) => task),
      };
      // Only the phase is used, so the project's name does not matter.
      const state = projectThreadAwarenessV2({
        environmentId,
        project: { title: "" },
        thread: turnView,
      });
      return observeThreadAlert({
        thread,
        phase: state?.phase ?? null,
        snoozed: snoozedCompletion(thread, state),
        quietCompletion,
      });
    };

    let enqueue: (threadId: ThreadId) => Effect.Effect<void> = () => Effect.void;

    /** A subagent's question is announced on the thread the user actually sees. */
    const processSubagent = Effect.fnUntraced(function* (
      environmentId: EnvironmentId,
      child: AgentAwarenessThread,
    ) {
      const requestId = waitingApprovalId(child);
      if (requestId === undefined || announcedChildRequests.get(child.id) === requestId) return;
      announcedChildRequests.set(child.id, requestId);
      const topLevel = yield* findTopLevelThread(child);
      if (topLevel === null || topLevel.archivedAt !== null) return;
      const childKind = child.pendingRuntimeRequest?.kind === "user_input" ? "input" : "approval";
      yield* announce(
        environmentId,
        topLevel,
        childKind,
        readThreadAlertDetail(child.id, childKind, child.latestRunId ?? null, requestId).pipe(
          Effect.filterOrElse(
            (detail) => detail !== null,
            () =>
              readThreadAlertDetail(
                topLevel.id,
                childKind,
                topLevel.latestRunId ?? null,
                requestId,
              ),
          ),
        ),
      );
    });

    const processThread = Effect.fnUntraced(function* (threadId: ThreadId) {
      const thread = yield* readThread(threadId);
      if (thread === null) {
        remembered.delete(threadId);
        announcedChildRequests.delete(threadId);
        heldCompletions.delete(threadId);
        return;
      }
      const environmentId = yield* serverEnvironment.getEnvironmentId;
      if (!isListedThreadLineage(thread.lineage)) {
        yield* processSubagent(environmentId, thread);
        return;
      }
      const quietCompletion = yield* isAssistantBackgroundThread(thread);
      const observation = observe(environmentId, thread, quietCompletion);
      const decision = decideThreadAlert(remembered.get(threadId), observation);
      if (decision.notify === "completed" && observation !== null) {
        const held = heldCompletions.get(threadId);
        const now = yield* Clock.currentTimeMillis;
        if (held?.identity !== observation.identity) {
          heldCompletions.set(threadId, {
            identity: observation.identity,
            dueAt: now + COMPLETION_CONFIRM_MS,
          });
          yield* Effect.sleep(COMPLETION_CONFIRM_MS).pipe(
            Effect.andThen(Effect.suspend(() => enqueue(threadId))),
            Effect.forkIn(scope),
          );
          return;
        }
        // An unrelated event inside the hold; the timer will come back for it.
        if (now < held.dueAt) return;
      }
      heldCompletions.delete(threadId);
      if (decision.remember !== undefined) remembered.set(threadId, decision.remember);
      if (decision.notify !== null) yield* announce(environmentId, thread, decision.notify);
    });

    const worker = yield* makeAgentAwarenessPublishWorker((threadId: ThreadId) =>
      processThread(threadId).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning("web push thread check failed", {
                threadId,
                cause: Cause.pretty(cause),
              }),
        ),
      ),
    );
    enqueue = worker.enqueue;

    // Whatever is already waiting or finished when the server starts was announced by the
    // run that saw it happen.
    const seed = Effect.gen(function* () {
      const environmentId = yield* serverEnvironment.getEnvironmentId;
      const snapshot = yield* threads.getAgentAwarenessSnapshot();
      for (const thread of snapshot.threads) {
        if (!isListedThreadLineage(thread.lineage)) {
          const requestId = waitingApprovalId(thread);
          if (requestId !== undefined) announcedChildRequests.set(thread.id, requestId);
          continue;
        }
        const quietCompletion = yield* isAssistantBackgroundThread(thread);
        remembered.set(
          thread.id,
          observe(environmentId, thread, quietCompletion)?.identity ?? NOTHING_ANNOUNCED,
        );
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("web push could not read the starting threads", {
          cause: Cause.pretty(cause),
        }),
      ),
    );

    /** Per linked environment; forgotten while nothing would receive its alerts. */
    const peerMemories = new Map<EnvironmentId, PeerAlertMemory>();
    /** Links whose last check failed, so an offline or sleeping peer logs once, not every poll. */
    const failingPeers = new Set<EnvironmentId>();

    const notePeerFailure = (environmentId: EnvironmentId, reason: string) =>
      failingPeers.has(environmentId)
        ? Effect.logDebug("web push could not check a linked environment", {
            environmentId,
            reason,
          })
        : Effect.sync(() => failingPeers.add(environmentId)).pipe(
            Effect.andThen(
              Effect.logInfo("web push stopped hearing from a linked environment", {
                environmentId,
                reason,
              }),
            ),
          );

    const peerCallWithTimeout = <A>(
      effect: Effect.Effect<A, OrchestratorMcpFailure>,
    ): Effect.Effect<A, OrchestratorMcpFailure> =>
      effect.pipe(
        Effect.timeoutOption(PEER_POLL_CALL_TIMEOUT),
        Effect.flatMap((result) =>
          Effect.fromOption(result).pipe(
            Effect.mapError(
              () =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: "The linked environment did not answer in time.",
                }),
            ),
          ),
        ),
      );

    const listPeerPage = (
      environmentId: EnvironmentId,
      options: {
        readonly cursor: number;
        readonly includeSubagents: boolean;
        readonly statuses?: ReadonlyArray<"running" | "waiting">;
      },
    ) =>
      peerCallWithTimeout(
        peerMcp.call({
          environmentId,
          tool: "t3_thread_list",
          arguments: {
            allProjects: true,
            includeSubagents: options.includeSubagents,
            limit: PEER_LIST_LIMIT,
            ...(options.statuses === undefined ? {} : { statuses: options.statuses }),
            ...(options.cursor === 0 ? {} : { cursor: options.cursor }),
          },
          limits: PEER_CALL_LIMITS,
          success: OrchestratorMcpThreadListResult,
        }),
      );

    const listPeerThreads = Effect.fnUntraced(function* (
      environmentId: EnvironmentId,
      pages: number,
    ) {
      const merged = new Map<string, OrchestratorMcpThreadListItem>();
      // For single-page steady-state polling, read top-level threads and live subagents in parallel
      // so fast replies minimize poll round-trip latency.
      const [firstPage, live] =
        pages <= 1
          ? yield* Effect.all(
              [
                listPeerPage(environmentId, { cursor: 0, includeSubagents: false }),
                // A subagent with a question open is still `running`; `waiting` is a turn held by
                // background work. Both are live, so the page stays as small as the work in flight.
                listPeerPage(environmentId, {
                  cursor: 0,
                  includeSubagents: true,
                  statuses: ["running", "waiting"],
                }),
              ],
              { concurrency: 2 },
            )
          : [undefined, undefined];

      if (firstPage !== undefined && live !== undefined) {
        for (const thread of firstPage.threads) merged.set(thread.threadId, thread);
        for (const thread of live.threads) merged.set(thread.threadId, thread);
        return [...merged.values()];
      }

      // Top-level threads stay separate from subagent bursts so heavy delegation never pushes
      // finished parent threads off the first page.
      let cursor: number | null = 0;
      for (let page = 0; page < pages && cursor !== null; page++) {
        const result: OrchestratorMcpThreadListResult = yield* listPeerPage(environmentId, {
          cursor,
          includeSubagents: false,
        });
        for (const thread of result.threads) merged.set(thread.threadId, thread);
        cursor = result.nextCursor;
      }
      const livePaged: OrchestratorMcpThreadListResult = yield* listPeerPage(environmentId, {
        cursor: 0,
        includeSubagents: true,
        statuses: ["running", "waiting"],
      });
      for (const thread of livePaged.threads) merged.set(thread.threadId, thread);
      return [...merged.values()];
    });

    const readPeerAlertDetail = (
      environmentId: EnvironmentId,
      threadId: string,
      kind: WebPushAlertKind,
    ) =>
      peerCallWithTimeout(
        peerMcp.call({
          environmentId,
          tool: "t3_thread_read",
          arguments: peerThreadReadArguments(threadId, kind),
          limits: PEER_CALL_LIMITS,
          success: Schema.Unknown,
        }),
      ).pipe(
        Effect.map((payload) => ({
          isAssistant: peerThreadIsAssistant(payload),
          detail: peerThreadAlertDetail(payload, kind),
        })),
        Effect.orElseSucceed(() => ({ isAssistant: false, detail: null })),
      );

    /** One peer's listing; returns when the next look is due and whether work is active. */
    const checkPeer = Effect.fnUntraced(function* (
      environmentId: EnvironmentId,
      watchStartedAtMillis: number,
    ) {
      const memory = peerMemories.get(environmentId) ?? makePeerAlertMemory();
      const threads = yield* listPeerThreads(
        environmentId,
        memory.seeded ? 1 : PEER_SEED_MAX_PAGES,
      );
      if (failingPeers.delete(environmentId)) {
        yield* Effect.logInfo("web push hears from a linked environment again", { environmentId });
      }
      const now = yield* Clock.currentTimeMillis;
      const announceExistingWaitsOnSeed = now - watchStartedAtMillis > PEER_INITIAL_SEED_WINDOW_MS;
      const { alerts, recheckAt } = stepPeerAlerts(
        memory,
        threads,
        now,
        PEER_COMPLETION_CONFIRM_MS,
        { announceExistingWaitsOnSeed },
      );
      peerMemories.set(environmentId, memory);
      for (const alert of alerts) {
        // The push names the peer and its thread, so the phone opens it there.
        yield* deliverAll(
          {
            kind: alert.kind,
            environmentId,
            threadId: alert.threadId as ThreadId,
            threadTitle: alert.threadTitle,
          },
          readPeerAlertDetail(environmentId, alert.detailThreadId ?? alert.threadId, alert.kind),
        );
      }
      return { recheckAt, activeWork: peerHasActiveWork(threads) };
    });

    const peerWatchers = new Map<EnvironmentId, Fiber.Fiber<void, never>>();

    const stopPeerWatcher = Effect.fn("WebPushNotifier.stopPeerWatcher")(function* (
      environmentId: EnvironmentId,
    ) {
      const fiber = peerWatchers.get(environmentId);
      peerWatchers.delete(environmentId);
      peerMemories.delete(environmentId);
      failingPeers.delete(environmentId);
      if (fiber !== undefined) {
        yield* Fiber.interrupt(fiber);
      }
    });

    /** Independent polling fiber per peer so a sleeping or slow host never blocks healthy peers. */
    const watchOnePeer = (environmentId: EnvironmentId, watchStartedAtMillis: number) =>
      Effect.forever(
        Effect.gen(function* () {
          const outcome = yield* checkPeer(environmentId, watchStartedAtMillis).pipe(Effect.result);
          if (outcome._tag === "Failure") {
            yield* notePeerFailure(environmentId, outcome.failure.message);
            yield* Effect.sleep(PEER_UNREACHABLE_POLL_INTERVAL_MS);
            return;
          }
          const now = yield* Clock.currentTimeMillis;
          const baseInterval = outcome.success.activeWork
            ? PEER_ACTIVE_POLL_INTERVAL_MS
            : PEER_IDLE_POLL_INTERVAL_MS;
          const wait =
            outcome.success.recheckAt === null
              ? baseInterval
              : Math.min(baseInterval, Math.max(250, outcome.success.recheckAt - now));
          yield* Effect.sleep(wait);
        }),
      ).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logWarning("web push peer watcher stopped unexpectedly", {
                environmentId,
                cause: Cause.pretty(cause),
              }),
        ),
      );

    /** Synchronizes active per-peer watch fibers with enabled links and active subscribers. */
    const syncPeerWatchers = Effect.fn("WebPushNotifier.syncPeerWatchers")(
      function* (watchStartedAtMillis: number) {
        const stopAll = Effect.forEach(Array.from(peerWatchers.keys()), stopPeerWatcher, {
          concurrency: "unbounded",
          discard: true,
        });
        if (!(yield* peerLinks.enabled)) return yield* stopAll;
        // Nobody would hear it; the next subscriber starts from a fresh look instead of old news.
        if (!(yield* hasRecipients)) return yield* stopAll;
        const storedLinks = yield* peerLinks.listStored ?? peerLinks.list;
        const now = yield* DateTime.now;
        const activeIds = new Set(
          storedLinks
            .filter((link) => DateTime.isGreaterThan(link.expiresAt, now))
            .map((link) => link.environmentId),
        );
        const removedIds = Array.from(peerWatchers.keys()).filter(
          (environmentId) => !activeIds.has(environmentId),
        );
        for (const environmentId of removedIds) {
          yield* stopPeerWatcher(environmentId);
        }
        for (const environmentId of activeIds) {
          if (peerWatchers.has(environmentId)) continue;
          const fiber = yield* Effect.forkIn(
            watchOnePeer(environmentId, watchStartedAtMillis),
            scope,
          );
          peerWatchers.set(environmentId, fiber);
        }
      },
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logInfo("web push could not sync linked environments", {
              cause: Cause.pretty(cause),
            }),
      ),
    );

    const watchPeers = Effect.gen(function* () {
      const watchStartedAtMillis = yield* Clock.currentTimeMillis;
      return yield* Effect.forever(
        syncPeerWatchers(watchStartedAtMillis).pipe(
          Effect.andThen(Effect.sleep(PEER_SYNC_INTERVAL_MS)),
        ),
      );
    });

    yield* forkParked(watchPeers);

    yield* forkParked(
      seed.pipe(
        Effect.andThen(
          Stream.runForEach(threads.streamDomainEvents, (event) =>
            shouldPublishAgentAwarenessEvent(event)
              ? worker.enqueue(eventThreadId(event))
              : Effect.void,
          ),
        ),
      ),
    );
  }),
).pipe(
  Layer.provide(
    FetchHttpClient.layer.pipe(
      // A push service never redirects; following one could reach a host that was not checked.
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
    ),
  ),
);
