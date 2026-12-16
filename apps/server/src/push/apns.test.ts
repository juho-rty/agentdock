// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import {
  apnsAlert,
  apnsCollapseId,
  apnsPayload,
  DEFAULT_APNS_LABELS,
  makeProviderToken,
  parseApnsLabels,
  readApnsResponse,
} from "./apns.ts";

const decodeSegment = (segment: string): unknown =>
  JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));

describe("makeProviderToken", () => {
  it("signs an ES256 token with the key id and team that APNs checks", () => {
    const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    const token = makeProviderToken({
      key: privateKey,
      keyId: "ABC123DEFG",
      teamId: "TEAM123456",
      issuedAtSeconds: 1_000,
    });
    const [header, claims, signature] = token.split(".");
    expect(decodeSegment(header!)).toEqual({ alg: "ES256", kid: "ABC123DEFG" });
    expect(decodeSegment(claims!)).toEqual({ iss: "TEAM123456", iat: 1_000 });
    const rawSignature = Buffer.from(signature!, "base64url");
    expect(rawSignature.length).toBe(64);
    expect(
      NodeCrypto.verify(
        "sha256",
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        rawSignature,
      ),
    ).toBe(true);
  });
});

describe("apnsAlert", () => {
  const base = {
    kind: "approval",
    environmentId: "env-1",
    threadId: "thread-1",
    threadTitle: "  Fix   the build  ",
    labels: DEFAULT_APNS_LABELS,
  } as const;

  it("says why in the phone's words and names the thread, never message text", () => {
    const labels = { ...DEFAULT_APNS_LABELS, approval: "승인 필요" };
    expect(apnsAlert({ ...base, labels })).toEqual({
      title: "승인 필요",
      body: "Fix the build",
      environmentId: "env-1",
      threadId: "thread-1",
    });
  });

  it("falls back to English and the app name when words are missing", () => {
    const alert = apnsAlert({
      ...base,
      threadTitle: " ",
      labels: { ...DEFAULT_APNS_LABELS, approval: "  " },
    });
    expect(alert.title).toBe("Approval needed");
    expect(alert.body).toBe("AgentDock");
  });

  it("puts thread title in subtitle and concrete detail in body when detail is provided", () => {
    expect(
      apnsAlert({
        ...base,
        detail: "Should we deploy **Mac mini** last?",
      }),
    ).toEqual({
      title: "Approval needed",
      subtitle: "Fix the build",
      body: "Should we deploy Mac mini last?",
      environmentId: "env-1",
      threadId: "thread-1",
    });
  });

  it("shortens long thread names", () => {
    expect(apnsAlert({ ...base, threadTitle: "x".repeat(500) }).body).toHaveLength(160);
  });

  it("shows Assistant and its summary without naming the backing thread", () => {
    const labels = parseApnsLabels(
      JSON.stringify({
        ...DEFAULT_APNS_LABELS,
        assistant: "어시스턴트",
        assistantCompleted: "새 답변",
        assistantFailed: "실패",
        approval: "승인 필요",
      }),
    );
    const input = { ...base, isAssistant: true, labels };
    expect(
      apnsAlert({ ...input, kind: "completed", detail: "회의는 **오후 3시**입니다." }),
    ).toEqual({
      title: "어시스턴트",
      body: "회의는 오후 3시입니다.",
      environmentId: "env-1",
      threadId: "thread-1",
    });
    expect(apnsAlert({ ...input, kind: "completed" }).body).toBe("새 답변");
    expect(apnsAlert({ ...input, detail: "회의 초대 전송" }).body).toBe(
      "승인 필요 · 회의 초대 전송",
    );
    expect(apnsAlert({ ...input, kind: "failed" }).body).toBe("실패");
    expect(apnsAlert({ ...base, isAssistant: true }).title).toBe("Assistant");
  });

  it("reads stored labels, ignoring broken ones", () => {
    const labels = { approval: "a", input: "b", completed: "c", failed: "d" };
    expect(parseApnsLabels(JSON.stringify(labels))).toEqual(labels);
    expect(parseApnsLabels("{not json")).toEqual(DEFAULT_APNS_LABELS);
    expect(parseApnsLabels(null)).toEqual(DEFAULT_APNS_LABELS);
  });
});

describe("apnsPayload", () => {
  it("carries the deep link where expo-notifications hands it to the app", () => {
    const payload = JSON.parse(
      apnsPayload({
        title: "Input needed",
        subtitle: "Deploy release",
        body: "Confirm deployment target",
        environmentId: "e 1",
        threadId: "t/2",
      }),
    );
    expect(payload).toEqual({
      aps: {
        alert: {
          title: "Input needed",
          subtitle: "Deploy release",
          body: "Confirm deployment target",
        },
        sound: "default",
        "thread-id": "e 1",
      },
      body: { deepLink: "/threads/e%201/t%2F2", environmentId: "e 1", threadId: "t/2" },
    });
  });
});

describe("apnsCollapseId", () => {
  it("is stable per thread, distinct across threads, and within APNs' 64 bytes", () => {
    const longId = "x".repeat(200);
    expect(apnsCollapseId("env", "thread")).toBe(apnsCollapseId("env", "thread"));
    expect(apnsCollapseId("env", "thread")).not.toBe(apnsCollapseId("env", "thread2"));
    expect(apnsCollapseId("envthread", "")).not.toBe(apnsCollapseId("env", "thread"));
    expect(Buffer.byteLength(apnsCollapseId(longId, longId))).toBeLessThanOrEqual(64);
  });
});

describe("readApnsResponse", () => {
  it.each([
    [200, "", { kind: "delivered" }],
    [410, '{"reason":"Unregistered"}', { kind: "token-gone", reason: "Unregistered" }],
    [400, '{"reason":"BadDeviceToken"}', { kind: "token-gone", reason: "BadDeviceToken" }],
    [
      400,
      '{"reason":"DeviceTokenNotForTopic"}',
      { kind: "token-gone", reason: "DeviceTokenNotForTopic" },
    ],
    [403, '{"reason":"ExpiredProviderToken"}', { kind: "renew-provider-token" }],
    [
      403,
      '{"reason":"InvalidProviderToken"}',
      { kind: "rejected", reason: "InvalidProviderToken" },
    ],
    [429, '{"reason":"TooManyRequests"}', { kind: "rejected", reason: "TooManyRequests" }],
    [503, "<html>", { kind: "rejected", reason: "HTTP 503" }],
  ] as const)("reads %i %s", (status, body, verdict) => {
    expect(readApnsResponse(status, body)).toEqual(verdict);
  });
});
