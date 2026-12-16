/**
 * Apple Push Notification service, sent to directly with the owner's APNs key: the provider
 * token, the alert, the request headers and how to read APNs' answer. Pure apart from
 * signing, so the rules are tested without a network; ApnsClient does the I/O.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's crypto has no ES256 signing.
import * as NodeCrypto from "node:crypto";

import * as Schema from "effect/Schema";
import type { ApnsRegistrationInput } from "@t3tools/contracts";
import {
  formatAssistantNotificationBody,
  notificationPlainExcerpt,
} from "@t3tools/shared/threadNotificationText";

import type { WebPushAlertKind } from "./webPushAlerts.ts";

export type ApsEnvironment = "production" | "sandbox";

export const apnsOrigin = (environment: ApsEnvironment): string =>
  environment === "production"
    ? "https://api.push.apple.com"
    : "https://api.sandbox.push.apple.com";

/** APNs refuses a provider token older than an hour and throttles renewals under 20 minutes. */
export const PROVIDER_TOKEN_MAX_AGE_SECONDS = 50 * 60;

/** `apns.json` in the server's home names the key; the key itself stays where the owner put it. */
export const ApnsConfigFile = Schema.Struct({
  /** Absolute path to the `.p8` file. */
  keyPath: Schema.String,
  keyId: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/)),
  teamId: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/)),
});
export type ApnsConfigFile = typeof ApnsConfigFile.Type;

export function makeProviderToken(input: {
  readonly key: NodeCrypto.KeyObject;
  readonly keyId: string;
  readonly teamId: string;
  readonly issuedAtSeconds: number;
}): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signingInput = `${encode({ alg: "ES256", kid: input.keyId })}.${encode({
    iss: input.teamId,
    iat: input.issuedAtSeconds,
  })}`;
  // JWS wants the raw r||s pair, not the DER encoding node produces by default.
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput), {
    key: input.key,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${signature.toString("base64url")}`;
}

/** The phone's own words for each kind, sent at registration; English until it sends them. */
export type ApnsAlertLabels = ApnsRegistrationInput["labels"];

export const DEFAULT_APNS_LABELS: ApnsAlertLabels = {
  approval: "Approval needed",
  input: "Input needed",
  completed: "Thread completed",
  failed: "Thread failed",
};

const ApnsAlertLabelsJson = Schema.fromJsonString(
  Schema.Struct({
    approval: Schema.String,
    input: Schema.String,
    completed: Schema.String,
    failed: Schema.String,
    assistant: Schema.optional(Schema.String),
    assistantCompleted: Schema.optional(Schema.String),
    assistantFailed: Schema.optional(Schema.String),
  }),
);
const decodeLabels = Schema.decodeUnknownOption(ApnsAlertLabelsJson);
export const encodeApnsLabels = Schema.encodeEffect(ApnsAlertLabelsJson);

export const parseApnsLabels = (json: string | null): ApnsAlertLabels => {
  if (json === null) return DEFAULT_APNS_LABELS;
  const decoded = decodeLabels(json);
  return decoded._tag === "Some" ? decoded.value : DEFAULT_APNS_LABELS;
};

export interface ApnsAlert {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly body: string;
  readonly environmentId: string;
  readonly threadId: string;
}

const TITLE_MAX_LENGTH = 80;
const BODY_MAX_LENGTH = 160;

const shorten = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * Formats an APNs alert with status title, optional thread-title subtitle, and concrete
 * work/request detail in the body (falling back to the thread title when no detail exists).
 */
export function apnsAlert(input: {
  readonly kind: WebPushAlertKind;
  readonly isAssistant?: boolean;
  readonly environmentId: string;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly detail?: string | null | undefined;
  readonly labels: ApnsAlertLabels;
}): ApnsAlert {
  const label = input.labels[input.kind].trim();
  if (input.isAssistant) {
    const status =
      input.kind === "completed"
        ? input.labels.assistantCompleted?.trim() || "New reply"
        : input.kind === "failed"
          ? input.labels.assistantFailed?.trim() || "Failed"
          : label || DEFAULT_APNS_LABELS[input.kind];
    return {
      title: input.labels.assistant?.trim() || "Assistant",
      body: formatAssistantNotificationBody(input.kind, status, input.detail),
      environmentId: input.environmentId,
      threadId: input.threadId,
    };
  }
  const threadTitle = input.threadTitle.trim().replace(/\s+/g, " ");
  const cleanDetail = notificationPlainExcerpt(input.detail ?? "", BODY_MAX_LENGTH);
  const hasDistinctDetail =
    cleanDetail !== "" && cleanDetail.toLowerCase() !== threadTitle.toLowerCase();
  const subtitle =
    hasDistinctDetail && threadTitle !== "" ? shorten(threadTitle, TITLE_MAX_LENGTH) : undefined;
  const body = hasDistinctDetail
    ? cleanDetail
    : shorten(threadTitle === "" ? "AgentDock" : threadTitle, BODY_MAX_LENGTH);
  return {
    title: shorten(label === "" ? DEFAULT_APNS_LABELS[input.kind] : label, TITLE_MAX_LENGTH),
    ...(subtitle === undefined ? {} : { subtitle }),
    body,
    environmentId: input.environmentId,
    threadId: input.threadId,
  };
}

/** The deep link the phone's notification router opens; the same as its local notifications. */
const apnsThreadDeepLink = (environmentId: string, threadId: string): string =>
  `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;

export function apnsPayload(alert: ApnsAlert): string {
  return JSON.stringify({
    aps: {
      alert: {
        title: alert.title,
        ...(alert.subtitle === undefined ? {} : { subtitle: alert.subtitle }),
        body: alert.body,
      },
      sound: "default",
      // Groups a machine's alerts together, as the phone's local notifications do.
      "thread-id": alert.environmentId,
    },
    // expo-notifications hands a remote push's `body` dictionary to the app as its data.
    body: {
      deepLink: apnsThreadDeepLink(alert.environmentId, alert.threadId),
      environmentId: alert.environmentId,
      threadId: alert.threadId,
    },
  });
}

/**
 * One notification per thread: a newer alert replaces the one still in the list. APNs allows
 * 64 bytes, which ids can exceed, so the pair is hashed (FNV-1a, 64-bit).
 */
export function apnsCollapseId(environmentId: string, threadId: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const char of `${environmentId}\u0000${threadId}`) {
    hash ^= BigInt(char.codePointAt(0) ?? 0);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `thread-${hash.toString(16).padStart(16, "0")}`;
}

export type ApnsVerdict =
  | { readonly kind: "delivered" }
  /** The app was removed or the token belongs elsewhere: forget the registration. */
  | { readonly kind: "token-gone"; readonly reason: string }
  /** Our provider token aged out early; a fresh one may be tried once. */
  | { readonly kind: "renew-provider-token" }
  | { readonly kind: "rejected"; readonly reason: string };

const TOKEN_GONE_REASONS = new Set([
  "BadDeviceToken",
  "DeviceTokenNotForTopic",
  "Unregistered",
  "ExpiredToken",
]);

export function readApnsResponse(status: number, body: string): ApnsVerdict {
  if (status === 200) return { kind: "delivered" };
  let reason = `HTTP ${status}`;
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === "object" && parsed !== null && "reason" in parsed) {
      const value = (parsed as { readonly reason: unknown }).reason;
      if (typeof value === "string" && value !== "") reason = value;
    }
  } catch {
    // APNs answers errors with JSON; anything else keeps the status as the reason.
  }
  if (status === 410 || TOKEN_GONE_REASONS.has(reason)) return { kind: "token-gone", reason };
  if (status === 403 && reason === "ExpiredProviderToken") return { kind: "renew-provider-token" };
  return { kind: "rejected", reason };
}

export function apnsRequestHeaders(input: {
  readonly deviceToken: string;
  readonly providerToken: string;
  readonly topic: string;
  readonly collapseId: string;
  readonly expiresAtSeconds: number;
}): Record<string, string> {
  return {
    ":method": "POST",
    ":path": `/3/device/${input.deviceToken}`,
    authorization: `bearer ${input.providerToken}`,
    "apns-topic": input.topic,
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-expiration": String(input.expiresAtSeconds),
    "apns-collapse-id": input.collapseId,
    "content-type": "application/json",
  };
}
