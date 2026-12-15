import {
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type EnvironmentId,
  type ProjectId,
  type UploadChatAttachment,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import {
  ArrowUpIcon,
  AudioLinesIcon,
  CheckIcon,
  EllipsisIcon,
  MicIcon,
  PlusIcon,
  SquareIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";

import { TextFieldSpeechSetup, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { prepareImageForAttachment, readFileAsDataUrl } from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";
import { ComposerSpeechButton, ComposerSpeechRecordingPill } from "../chat/ComposerSpeechButton";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { setAssistantDraftText, useAssistantDraftText } from "./assistantDraftStore";
import type { AssistantFeedRow, AssistantViewTab } from "./assistantPage.logic";
import { useAssistantVoiceMode } from "./useAssistantVoiceMode";

const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif";

function countNewlines(value: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) === 10) count++;
  }
  return count;
}

interface ComposerImage {
  readonly id: string;
  readonly upload: UploadChatAttachment;
}

/**
 * The Assistant's bottom pill: attachments, the message field, dictation, and one filled
 * button that sends, stops, or starts voice mode.
 */
export const AssistantComposer = memo(function AssistantComposer(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly view: AssistantViewTab;
  readonly preserveScrollDuring: (change: () => void) => void;
  readonly draftKey: string;
  readonly placeholder: string;
  readonly busy: boolean;
  readonly waitingOnUser: boolean;
  readonly rows: ReadonlyArray<AssistantFeedRow>;
  /** Resolves true once sent; attachments are only offered in the chat view. */
  readonly onSend: (
    text: string,
    attachments: ReadonlyArray<UploadChatAttachment>,
  ) => Promise<boolean>;
  readonly onVoiceSend: (text: string) => Promise<boolean>;
  readonly onVoiceStart: () => void;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<ReadonlyArray<ComposerImage>>([]);
  const draftText = useAssistantDraftText(props.draftKey);
  const onDraftChange = (text: string) => setAssistantDraftText(props.draftKey, text);
  const { preserveScrollDuring } = props;
  const previousDraftRef = useRef<{ key: string; text: string }>({
    key: props.draftKey,
    text: "",
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sizes the textarea to its value, without forcing `height: auto` layout on single-line typing
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const prev = previousDraftRef.current;
    previousDraftRef.current = { key: props.draftKey, text: draftText };
    if (!textarea || textarea.value !== draftText) return;
    if (draftText.length === 0) {
      if (textarea.style.height !== "") {
        preserveScrollDuring(() => {
          textarea.style.height = "";
        });
      }
      return;
    }
    const mayHaveShrunk =
      prev.key !== props.draftKey ||
      draftText.length < prev.text.length ||
      countNewlines(draftText) < countNewlines(prev.text);
    if (!mayHaveShrunk) {
      const scrollHeight = textarea.scrollHeight;
      if (scrollHeight > textarea.clientHeight && textarea.clientHeight < 160) {
        preserveScrollDuring(() => {
          textarea.style.height = `${Math.min(scrollHeight, 160)}px`;
        });
      }
      return;
    }
    preserveScrollDuring(() => {
      textarea.style.height = "auto";
      textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
    });
  }, [draftText, preserveScrollDuring, props.draftKey]);

  const speech = useTextFieldSpeech({
    environmentId: props.environmentId,
    projectId: props.projectId,
    ownerKey: JSON.stringify(["assistant-composer", props.environmentId]),
    text: draftText,
    textareaRef,
    onTextChange: onDraftChange,
    offerSetup: true,
  });
  const voice = useAssistantVoiceMode({
    speech,
    rows: props.rows,
    busy: props.busy,
    waitingOnUser: props.waitingOnUser,
    locale,
    onSend: props.onVoiceSend,
  });
  const canAttach = props.view === "chat";

  const send = async (text: string) => {
    const attached = canAttach ? images : [];
    if (!text.trim() && attached.length === 0) return;
    setImages([]);
    const sent = await props.onSend(
      text,
      attached.map((image) => image.upload),
    );
    if (sent) textareaRef.current?.focus();
    else if (attached.length > 0) setImages((current) => [...attached, ...current]);
  };
  const submit = () => speech.submitAfterDictation((text) => void send(text));

  const addImages = async (files: ReadonlyArray<File>) => {
    for (const file of files) {
      const prepared = await prepareImageForAttachment(
        file,
        PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
      ).catch(() => ({ ok: false, reason: "unreadable" }) as const);
      const dataUrl =
        prepared.ok && isProviderSendTurnSupportedImageMimeType(prepared.file.type)
          ? await readFileAsDataUrl(prepared.file).catch(() => null)
          : null;
      if (!prepared.ok || dataUrl === null) {
        toastManager.add({
          type: "error",
          title:
            !prepared.ok && prepared.reason === "too-large"
              ? gt("''{name}'' is too large to attach, even after compression.", {
                  name: file.name,
                })
              : gt("''{name}'' could not be read as an image.", { name: file.name }),
        });
        continue;
      }
      const upload: UploadChatAttachment = {
        type: "image",
        name: file.name || "image",
        mimeType: prepared.file.type,
        sizeBytes: prepared.file.size,
        dataUrl,
      };
      setImages((current) => [...current, { id: randomUUID(), upload }]);
    }
  };

  const hasContent = draftText.trim().length > 0 || (canAttach && images.length > 0);
  const mode = voice.active
    ? "end"
    : hasContent || speech.blocksSubmission
      ? "send"
      : props.busy
        ? "stop"
        : speech.available
          ? "voice"
          : "send";
  const primaryLabel =
    mode === "end"
      ? gt("End voice mode")
      : mode === "stop"
        ? gt("Stop response")
        : mode === "voice"
          ? gt("Start voice mode")
          : gt("Send message");

  const voiceStatus = (() => {
    switch (voice.voice.phase) {
      case "listening": {
        if (!voice.recording) return { icon: MicIcon, label: gt("Starting…") };
        const heard = speech.preview
          ? `${speech.preview.committed}${speech.preview.tentative}`.trim()
          : "";
        return { icon: MicIcon, label: heard || gt("Listening…") };
      }
      case "sending":
        return { icon: EllipsisIcon, label: gt("Transcribing…") };
      case "waiting":
        return { icon: EllipsisIcon, label: gt("Thinking…") };
      case "speaking":
        return { icon: Volume2Icon, label: gt("Speaking…") };
      case "off":
        return null;
    }
  })();

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (mode === "send") submit();
      }}
      className="flex w-full min-w-0 flex-col rounded-3xl border border-border/70 bg-card shadow-sm focus-within:border-ring/70"
    >
      {speech.preview && !voice.active ? (
        <p
          role="status"
          className="mx-2 mt-2 max-h-24 overflow-y-auto rounded-2xl bg-muted/60 px-3 py-1.5 text-sm break-words whitespace-pre-wrap"
        >
          {speech.preview.committed}
          <span className="text-muted-foreground">{speech.preview.tentative}</span>
        </p>
      ) : null}
      {canAttach && images.length > 0 && !voice.active ? (
        <div className="flex flex-wrap gap-2 px-3 pt-3">
          {images.map((image) => (
            <div key={image.id} className="relative">
              <img
                src={image.upload.dataUrl}
                alt={image.upload.name}
                className="size-14 rounded-xl border border-border/60 object-cover"
              />
              <button
                type="button"
                aria-label={gt("Remove {name}", { name: image.upload.name })}
                onClick={() =>
                  setImages((current) => current.filter((entry) => entry.id !== image.id))
                }
                className="absolute -top-1.5 -right-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full bg-foreground text-background shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex min-h-11 items-end gap-1 p-1">
        {voiceStatus ? (
          <>
            <div
              role="status"
              aria-live="polite"
              className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-2.5 text-sm text-muted-foreground"
            >
              <voiceStatus.icon aria-hidden className="size-4 shrink-0" />
              <span className="truncate">{voiceStatus.label}</span>
            </div>
            {voice.recording ? (
              <Button
                size="icon-sm-pill"
                variant="ghost"
                aria-label={gt("Send now")}
                onClick={voice.sendNow}
              >
                <CheckIcon />
              </Button>
            ) : null}
            <TextFieldSpeechSetup speech={speech} />
          </>
        ) : (
          <>
            {canAttach ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={IMAGE_ACCEPT}
                  multiple
                  hidden
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    event.target.value = "";
                    void addImages(files);
                  }}
                />
                <Button
                  size="icon-sm-pill"
                  variant="ghost"
                  aria-label={gt("Attach images")}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <PlusIcon />
                </Button>
              </>
            ) : null}
            <textarea
              ref={textareaRef}
              rows={1}
              value={draftText}
              aria-label={gt("Message Assistant")}
              readOnly={speech.freezesEditor}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!event.repeat && mode === "send") submit();
                }
              }}
              placeholder={props.placeholder}
              className="max-h-40 min-h-9 min-w-0 flex-1 resize-none self-center bg-transparent px-2 py-1.5 text-base leading-6 text-foreground outline-none placeholder:text-muted-foreground sm:text-sm"
            />
            <div className="flex h-9 shrink-0 items-center gap-1">
              <ComposerSpeechRecordingPill
                size="compact"
                state={speech.state}
                progress={null}
                level={speech.level}
                finishShortcutLabel={speech.shortcutLabel}
                cancelShortcutLabel="Esc"
                onStart={() => void speech.start()}
                onStop={() => void speech.stop()}
                onCancel={speech.cancel}
                onSkipPostProcessing={speech.skipPostProcessing}
              />
              {speech.available ? (
                <ComposerSpeechButton
                  state={speech.state}
                  shortcutLabel={speech.shortcutLabel}
                  onStart={() => void speech.start()}
                />
              ) : null}
            </div>
            <TextFieldSpeechSetup speech={speech} />
          </>
        )}
        <button
          type={mode === "send" ? "submit" : "button"}
          aria-label={primaryLabel}
          disabled={
            mode === "send" && (speech.preparing || (!hasContent && !speech.blocksSubmission))
          }
          onClick={
            mode === "end"
              ? voice.end
              : mode === "stop"
                ? props.onStop
                : mode === "voice"
                  ? () => {
                      props.onVoiceStart();
                      voice.start();
                    }
                  : undefined
          }
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-35 [&_svg]:size-4.5"
        >
          {mode === "end" ? (
            <XIcon />
          ) : mode === "stop" ? (
            <SquareIcon className="size-3.5! fill-current" />
          ) : mode === "voice" ? (
            <AudioLinesIcon />
          ) : (
            <ArrowUpIcon />
          )}
        </button>
      </div>
    </form>
  );
});
