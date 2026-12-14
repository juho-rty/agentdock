import type { AssistantTaskCreateInput } from "@t3tools/contracts";
import {
  buildAssistantTaskDraftFromMessage,
  type AssistantTaskDraftCandidate,
} from "@t3tools/shared/assistantTaskDraft";
import { useGT } from "gt-react";
import { CircleDashedIcon, PlusIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

export type AssistantAddTaskSource =
  | { readonly kind: "manual"; readonly nonce: number }
  | {
      readonly kind: "message";
      readonly messageId: string;
      readonly text: string;
      readonly nonce: number;
    };

export function AssistantAddTaskDialog(props: {
  readonly source: AssistantAddTaskSource | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onCreate: (
    input: AssistantTaskCreateInput,
    options: { readonly start: boolean },
  ) => Promise<boolean>;
}) {
  return (
    <Dialog
      open={props.source !== null}
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onClose();
      }}
    >
      {props.source ? (
        <AssistantAddTaskForm
          key={`${props.source.kind}:${props.source.nonce}`}
          source={props.source}
          busy={props.busy}
          onClose={props.onClose}
          onCreate={props.onCreate}
        />
      ) : null}
    </Dialog>
  );
}

function AssistantAddTaskForm(props: {
  readonly source: AssistantAddTaskSource;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onCreate: (
    input: AssistantTaskCreateInput,
    options: { readonly start: boolean },
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  const titleId = useId();
  const notesId = useId();
  const stepInputId = useId();

  const parsed =
    props.source.kind === "message" ? buildAssistantTaskDraftFromMessage(props.source.text) : null;
  const candidates = parsed?.candidates ?? [];
  const initialDraft: AssistantTaskDraftCandidate = candidates[0] ??
    parsed?.defaultDraft ?? { title: "", summary: "", description: "", steps: [] };

  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState<number>(
    candidates.length > 0 ? 0 : -1,
  );
  const [title, setTitle] = useState(initialDraft.title);
  const [summary, setSummary] = useState(initialDraft.summary);
  const [description, setDescription] = useState(initialDraft.description);
  const [steps, setSteps] = useState<ReadonlyArray<string>>(initialDraft.steps);
  const [newStep, setNewStep] = useState("");

  const applyDraft = (draft: AssistantTaskDraftCandidate, index: number) => {
    setSelectedCandidateIndex(index);
    setTitle(draft.title);
    setSummary(draft.summary);
    setDescription(draft.description);
    setSteps(draft.steps);
  };

  const addStep = () => {
    const trimmed = newStep.trim();
    if (!trimmed) return;
    setSteps((current) => [...current, trimmed]);
    setNewStep("");
  };

  const submit = async (start: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle || props.busy) return;
    const cleanDescription = description.trim();
    const cleanSummary = summary.trim();
    const pendingStep = newStep.trim();
    const finalSteps = [...steps, ...(pendingStep ? [pendingStep] : [])]
      .map((text) => text.trim())
      .filter((text) => text.length > 0)
      .slice(0, 6);
    const created = await props.onCreate(
      {
        title: cleanTitle,
        ...(cleanSummary ? { summary: cleanSummary } : {}),
        ...(cleanDescription ? { description: cleanDescription } : {}),
        ...(finalSteps.length > 0 ? { steps: finalSteps.map((text) => ({ text })) } : {}),
        ...(props.source.kind === "message" ? { sourceMessageId: props.source.messageId } : {}),
      },
      { start },
    );
    if (created) props.onClose();
  };

  return (
    <DialogPopup className="max-w-xl">
      <DialogHeader>
        <DialogTitle>
          {props.source.kind === "message" ? gt("Add as task") : gt("Add task")}
        </DialogTitle>
        <DialogDescription>
          {props.source.kind === "message"
            ? gt("Save what the Assistant mentioned to your Tasks and Apple Reminders.")
            : gt("Save a task to your Tasks list and Apple Reminders.")}
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        {candidates.length > 0 && parsed ? (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">
              {gt("Items from this message")}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {candidates.map((candidate, index) => (
                <button
                  // oxlint-disable-next-line react/no-array-index-key -- candidate list is static per open
                  key={index}
                  type="button"
                  onClick={() => applyDraft(candidate, index)}
                  className={cn(
                    "max-w-full cursor-pointer truncate rounded-full border px-3 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    selectedCandidateIndex === index
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-muted/40 text-foreground hover:bg-accent",
                  )}
                >
                  {candidate.title}
                </button>
              ))}
              <button
                type="button"
                onClick={() => applyDraft(parsed.defaultDraft, -1)}
                className={cn(
                  "cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  selectedCandidateIndex === -1
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-muted/40 text-foreground hover:bg-accent",
                )}
              >
                {gt("Whole message")}
              </button>
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor={titleId} className="block text-xs font-medium text-muted-foreground">
            {gt("Title")}
          </label>
          <Input
            id={titleId}
            value={title}
            placeholder={gt("What needs to get done?")}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submit(false);
              }
            }}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={notesId} className="block text-xs font-medium text-muted-foreground">
            {gt("Notes")}
          </label>
          <Textarea
            id={notesId}
            rows={3}
            value={description}
            placeholder={gt("Details, context, or links…")}
            onChange={(event) => {
              setDescription(event.target.value);
              setSummary("");
            }}
          />
        </div>

        <div className="space-y-2">
          <label htmlFor={stepInputId} className="block text-xs font-medium text-muted-foreground">
            {gt("Suggested steps")}
          </label>
          {steps.length > 0 ? (
            <ul className="space-y-1.5">
              {steps.map((step, index) => (
                <li
                  // oxlint-disable-next-line react/no-array-index-key -- editable draft list
                  key={index}
                  className="flex items-center gap-2 rounded-xl border border-border/70 bg-muted/30 px-2.5 py-1.5 text-sm"
                >
                  <CircleDashedIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 break-words text-foreground">{step}</span>
                  <button
                    type="button"
                    aria-label={gt("Remove step")}
                    onClick={() =>
                      setSteps((current) => current.filter((_, itemIndex) => itemIndex !== index))
                    }
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {steps.length < 6 ? (
            <div className="flex items-center gap-2">
              <Input
                id={stepInputId}
                size="sm"
                value={newStep}
                placeholder={gt("Add a step…")}
                onChange={(event) => setNewStep(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    addStep();
                  }
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!newStep.trim()}
                onClick={addStep}
              >
                <PlusIcon />
                {gt("Add")}
              </Button>
            </div>
          ) : null}
        </div>
      </DialogPanel>

      <DialogFooter>
        <DialogClose render={<Button variant="outline" size="sm" disabled={props.busy} />}>
          {gt("Cancel")}
        </DialogClose>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!title.trim() || props.busy}
          onClick={() => void submit(true)}
        >
          {gt("Add & start")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!title.trim() || props.busy}
          onClick={() => void submit(false)}
        >
          {gt("Add task")}
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
