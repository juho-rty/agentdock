import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { RuntimeRequestId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { WebAssistantApprovalCard } from "./AssistantRequestCards";

type PendingApproval = PendingThreadRequests["approvals"][number];

function emailApproval(overrides?: Partial<PendingApproval>): PendingApproval {
  return {
    requestId: RuntimeRequestId.make("req:email-web-1"),
    requestKind: "mcp-elicitation",
    createdAt: "2026-12-15T00:00:00.000Z",
    appName: "Send email",
    detail: "To: boss@example.com\nSubject: Weekly update\n\nHi, here is the summary.",
    responseCapability: "live",
    supportsFeedback: true,
    supportsEditedEmail: true,
    ...overrides,
  };
}

describe("WebAssistantApprovalCard", () => {
  it("allows editing recipients, subject, and body before sending", async () => {
    const onRespond = vi.fn(async () => undefined);
    // Component test only exercises card controls; no route state is needed.
    await using screen = await render(
      <WebAssistantApprovalCard
        approval={emailApproval()}
        respondingApprovalId={null}
        onRespond={onRespond}
      />,
      { router: false },
    );

    await expect.element(screen.getByText("Send this email?")).toBeVisible();
    await screen.getByRole("button", { name: "Edit", exact: true }).click();

    const toInput = screen.getByLabelText("To", { exact: true });
    const ccInput = screen.getByLabelText("Cc", { exact: true });
    const subjectInput = screen.getByLabelText("Subject", { exact: true });
    const bodyInput = screen.getByLabelText("Body", { exact: true });

    await userEvent.clear(toInput);
    await expect.element(screen.getByRole("button", { name: "Send", exact: true })).toBeDisabled();

    await screen.getByRole("button", { name: "Reset", exact: true }).click();
    await expect.element(screen.getByRole("button", { name: "Send", exact: true })).toBeEnabled();

    await userEvent.fill(ccInput, "lead@example.com");
    await userEvent.clear(subjectInput);
    await userEvent.fill(subjectInput, "Revised weekly update");
    await userEvent.clear(bodyInput);
    await userEvent.fill(bodyInput, "Edited body content.");

    await expect.element(screen.getByText("Edited")).toBeVisible();
    await screen.getByRole("button", { name: "Done", exact: true }).click();
    await expect.element(screen.getByText("Edited body content.")).toBeVisible();

    await page.getByRole("button", { name: "Send", exact: true }).click();
    expect(onRespond).toHaveBeenCalledWith(RuntimeRequestId.make("req:email-web-1"), "accept", {
      editedEmail: {
        to: "boss@example.com",
        cc: "lead@example.com",
        subject: "Revised weekly update",
        body: "Edited body content.",
      },
    });
  });
});
