import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type {
  AssistantEmailApprovalEdit,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  RuntimeRequestId,
} from "@t3tools/contracts";
import {
  canSendAssistantEmailApproval,
  hasAssistantEmailApprovalEdits,
  parseAssistantEmailApproval,
  type ParsedAssistantEmailApproval,
} from "@t3tools/shared/assistantRoutines";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, MailIcon, PencilIcon, RotateCcwIcon, SendIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

type PendingApproval = PendingThreadRequests["approvals"][number];
type PendingUserInput = PendingThreadRequests["userInputs"][number];

export type WebAssistantApprovalRespond = (
  requestId: RuntimeRequestId,
  decision: ProviderApprovalDecision,
  options?: { readonly editedEmail?: AssistantEmailApprovalEdit },
) => Promise<unknown>;

export function WebAssistantApprovalCard(props: {
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: WebAssistantApprovalRespond;
}) {
  const email = parseAssistantEmailApproval({
    appName: props.approval.appName,
    detail: props.approval.detail,
  });
  const isResponding = props.respondingApprovalId === props.approval.requestId;
  const canRespond = props.approval.responseCapability === "live";

  if (email) {
    return (
      <WebAssistantEmailApprovalCard
        key={props.approval.requestId}
        approval={props.approval}
        email={email}
        canRespond={canRespond}
        isResponding={isResponding}
        onRespond={props.onRespond}
      />
    );
  }

  return (
    <section className="rounded-xl border border-warning/40 bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">
          {props.approval.appName ? (
            <T>
              Approve action in <Var>{props.approval.appName}</Var>?
            </T>
          ) : (
            <T>Approve this action?</T>
          )}
        </span>
      </div>
      <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-border/70 bg-muted/30 p-3 font-mono text-xs whitespace-pre-wrap break-words text-foreground">
        {props.approval.detail || props.approval.requestKind}
      </pre>
      {props.approval.reason ? (
        <p className="mt-2 text-xs text-muted-foreground">{props.approval.reason}</p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          <T>Or type below to adjust before approving.</T>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <ComposerPendingApprovalActions
            presentation="composer"
            requestId={props.approval.requestId}
            isResponding={isResponding}
            canRespond={canRespond}
            options={props.approval.options}
            onRespondToApproval={props.onRespond}
          />
        </div>
      </div>
    </section>
  );
}

function WebAssistantEmailApprovalCard(props: {
  readonly approval: PendingApproval;
  readonly email: ParsedAssistantEmailApproval;
  readonly canRespond: boolean;
  readonly isResponding: boolean;
  readonly onRespond: WebAssistantApprovalRespond;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [draftTo, setDraftTo] = useState(props.email.to);
  const [draftCc, setDraftCc] = useState(props.email.cc);
  const [draftSubject, setDraftSubject] = useState(props.email.subject);
  const [draftBody, setDraftBody] = useState(props.email.body);

  const canEdit =
    props.canRespond && !props.isResponding && props.approval.supportsEditedEmail !== false;
  const draft = { to: draftTo, cc: draftCc, subject: draftSubject, body: draftBody };
  const hasEdits = hasAssistantEmailApprovalEdits(props.email, draft);
  const canSend = canSendAssistantEmailApproval(props.email, draft);

  const heading =
    props.email.kind === "reply"
      ? gt("Send this reply?")
      : props.email.kind === "forward"
        ? gt("Forward this email?")
        : gt("Send this email?");

  const resetDraft = () => {
    setDraftTo(props.email.to);
    setDraftCc(props.email.cc);
    setDraftSubject(props.email.subject);
    setDraftBody(props.email.body);
  };

  return (
    <section className="rounded-xl border border-warning/40 bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <MailIcon className="size-4 text-primary" />
          <span>{heading}</span>
          {hasEdits ? (
            <Badge variant="secondary" size="sm">
              <T>Edited</T>
            </Badge>
          ) : null}
        </div>
        {canEdit ? (
          <div className="flex items-center gap-1.5">
            {hasEdits ? (
              <Button size="xs" variant="ghost" onClick={resetDraft}>
                <RotateCcwIcon className="size-3" />
                <T>Reset</T>
              </Button>
            ) : null}
            <Button size="xs" variant="outline" onClick={() => setEditing((current) => !current)}>
              {editing ? (
                <>
                  <CheckIcon className="size-3" />
                  <T>Done</T>
                </>
              ) : (
                <>
                  <PencilIcon className="size-3" />
                  <T>Edit</T>
                </>
              )}
            </Button>
          </div>
        ) : null}
      </div>

      {editing ? (
        <div className="mt-3 space-y-2.5 rounded-lg border border-border/70 bg-muted/30 px-3.5 py-3 text-xs">
          <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2">
            <span className="font-medium text-muted-foreground">
              <T context="email recipients">To</T>
            </span>
            <Input
              size="compact"
              aria-label={gt("To", { $context: "email recipients" })}
              placeholder={gt("Recipients (comma-separated)")}
              value={draftTo}
              onChange={(event) => setDraftTo(event.target.value)}
            />
          </div>
          <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2">
            <span className="font-medium text-muted-foreground">
              <T context="email copy recipients">Cc</T>
            </span>
            <Input
              size="compact"
              aria-label={gt("Cc", { $context: "email copy recipients" })}
              placeholder={gt("Optional")}
              value={draftCc}
              onChange={(event) => setDraftCc(event.target.value)}
            />
          </div>
          <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2">
            <span className="font-medium text-muted-foreground">
              <T context="email subject">Subject</T>
            </span>
            <Input
              size="compact"
              aria-label={gt("Subject", { $context: "email subject" })}
              placeholder={gt("Subject line")}
              value={draftSubject}
              onChange={(event) => setDraftSubject(event.target.value)}
            />
          </div>
          <div className="space-y-1.5 border-t border-border/60 pt-2">
            <span className="block font-medium text-muted-foreground">
              <T>Body</T>
            </span>
            <Textarea
              size="sm"
              rows={5}
              aria-label={gt("Body")}
              placeholder={gt("Email message…")}
              value={draftBody}
              onChange={(event) => setDraftBody(event.target.value)}
            />
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-1.5 rounded-lg border border-border/70 bg-muted/30 px-3.5 py-3 text-xs">
          {draftTo.trim() ? (
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-medium text-muted-foreground">
                <T context="email recipients">To</T>
              </span>
              <span className="min-w-0 flex-1 break-words text-foreground">{draftTo.trim()}</span>
            </div>
          ) : null}
          {draftCc.trim() ? (
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-medium text-muted-foreground">
                <T context="email copy recipients">Cc</T>
              </span>
              <span className="min-w-0 flex-1 break-words text-foreground">{draftCc.trim()}</span>
            </div>
          ) : null}
          {draftSubject.trim() ? (
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-medium text-muted-foreground">
                <T context="email subject">Subject</T>
              </span>
              <span className="min-w-0 flex-1 break-words font-medium text-foreground">
                {draftSubject.trim()}
              </span>
            </div>
          ) : null}
          {draftBody.trim() ? (
            <div className="mt-2 border-t border-border/60 pt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
              {draftBody.trim()}
            </div>
          ) : null}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {hasEdits ? (
            <T>Your edits will be sent directly.</T>
          ) : (
            <T>Edit directly or reply in chat below to revise first.</T>
          )}
        </span>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!props.canRespond || props.isResponding}
            onClick={() => void props.onRespond(props.approval.requestId, "decline")}
          >
            <T>Don't send</T>
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={!props.canRespond || props.isResponding || !canSend}
            onClick={() =>
              void props.onRespond(
                props.approval.requestId,
                "accept",
                hasEdits
                  ? {
                      editedEmail: {
                        to: draftTo.trim(),
                        cc: draftCc.trim(),
                        subject: draftSubject.trim(),
                        body: draftBody.trim(),
                      },
                    }
                  : undefined,
              )
            }
          >
            <SendIcon className="size-3.5" />
            <T>Send</T>
          </Button>
        </div>
      </div>
    </section>
  );
}

export function WebAssistantQuestionCard(props: {
  readonly pendingUserInput: PendingUserInput;
  readonly submitting: boolean;
  readonly onSubmit: (
    requestId: RuntimeRequestId,
    answers: ProviderUserInputAnswers,
  ) => Promise<unknown>;
  readonly onDismiss: (requestId: RuntimeRequestId) => Promise<unknown>;
}) {
  const [selected, setSelected] = useState<Record<string, string>>({});
  const questions = props.pendingUserInput.questions;
  const canRespond = props.pendingUserInput.responseCapability === "live";
  const allAnswered =
    questions.length > 0 && questions.every((q) => Boolean(selected[q.id]?.trim()));

  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">
          <T>Quick decision</T>
        </span>
        {props.pendingUserInput.dismissible ? (
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!canRespond || props.submitting}
            onClick={() => void props.onDismiss(props.pendingUserInput.requestId)}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>

      <div className="mt-3 space-y-3">
        {questions.map((question) => (
          <div key={question.id} className="space-y-2">
            <p className="text-sm font-medium text-foreground">{question.question}</p>
            <div className="grid gap-1.5">
              {question.options.map((option) => {
                const isSelected = selected[question.id] === option.label;
                return (
                  <button
                    key={option.label}
                    type="button"
                    disabled={!canRespond || props.submitting}
                    onClick={() => {
                      const next = { ...selected, [question.id]: option.label };
                      setSelected(next);
                      if (questions.length === 1 && canRespond && !props.submitting) {
                        void props.onSubmit(props.pendingUserInput.requestId, {
                          [question.id]: option.label,
                        });
                      }
                    }}
                    className={cn(
                      "flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      isSelected
                        ? "border-primary bg-primary/10"
                        : "border-border/80 bg-background hover:bg-accent/50",
                    )}
                  >
                    <span className="text-sm font-medium text-foreground">{option.label}</span>
                    {option.description ? (
                      <span className="mt-0.5 text-xs text-muted-foreground">
                        {option.description}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {questions.length > 1 ? (
        <div className="mt-3 flex justify-end">
          <Button
            size="sm"
            disabled={!allAnswered || !canRespond || props.submitting}
            onClick={() => {
              const answers: Record<string, string> = {};
              for (const q of questions) {
                const value = selected[q.id];
                if (value) answers[q.id] = value;
              }
              void props.onSubmit(props.pendingUserInput.requestId, answers);
            }}
          >
            <T>Continue</T>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
