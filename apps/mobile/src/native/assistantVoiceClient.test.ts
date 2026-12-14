import { describe, expect, it, vi } from "vite-plus/test";

import {
  createAssistantVoice,
  speakableText,
  type NativeAssistantVoice,
} from "./assistantVoiceClient";

type PartialListener = (event: { readonly id: number; readonly text: string }) => void;

function fakeNative() {
  const permission = Promise.withResolvers<"granted" | "denied">();
  const started = Promise.withResolvers<number>();
  const sessions = new Map<number, PromiseWithResolvers<string>>();
  const listeners = new Set<PartialListener>();
  const native = {
    isAvailable: () => true,
    requestPermissions: () => permission.promise,
    startDictation: vi.fn((id: number) => {
      const session = Promise.withResolvers<string>();
      sessions.set(id, session);
      started.resolve(id);
      return session.promise;
    }),
    stopDictation: vi.fn(),
    cancelDictation: vi.fn(),
    speak: vi.fn(async () => {}),
    stopSpeaking: vi.fn(),
    addListener: (_event: "onDictationPartial", listener: PartialListener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  } satisfies NativeAssistantVoice;
  return {
    native,
    permission,
    started: started.promise,
    finish: (id: number, text: string) => sessions.get(id)?.resolve(text),
    emit: (id: number, text: string) => {
      for (const listener of listeners) listener({ id, text });
    },
  };
}

describe("startAssistantDictation", () => {
  it("never opens the microphone when cancelled during the permission prompt", async () => {
    const fake = fakeNative();
    const dictation = createAssistantVoice(fake.native).startAssistantDictation({
      onPartial: vi.fn(),
    });
    dictation.cancel();
    fake.permission.resolve("granted");
    await expect(dictation.done).resolves.toBe("");
    expect(fake.native.startDictation).not.toHaveBeenCalled();
  });

  it("reports only its own session's transcript, ending with the final text", async () => {
    const fake = fakeNative();
    const onPartial = vi.fn();
    const dictation = createAssistantVoice(fake.native).startAssistantDictation({
      onPartial,
      endOnSilenceMs: 1500,
    });
    fake.permission.resolve("granted");
    const id = await fake.started;
    fake.emit(id, "Hello");
    fake.emit(id + 1, "Someone else");
    fake.emit(id, "Hello");
    fake.emit(id, "Hello world");
    fake.finish(id, "Hello world.");
    await expect(dictation.done).resolves.toBe("Hello world.");
    fake.emit(id, "Late");
    expect(onPartial.mock.calls).toEqual([["Hello"], ["Hello world"], ["Hello world."]]);
  });

  it("discards what was heard once cancelled", async () => {
    const fake = fakeNative();
    const onPartial = vi.fn();
    const dictation = createAssistantVoice(fake.native).startAssistantDictation({ onPartial });
    fake.permission.resolve("granted");
    const id = await fake.started;
    dictation.cancel();
    fake.emit(id, "Too late");
    fake.finish(id, "Too late");
    await expect(dictation.done).resolves.toBe("");
    expect(onPartial).not.toHaveBeenCalled();
  });
});

describe("speakableText", () => {
  it.each([
    [
      "drops code blocks, including briefing data",
      'Here is the plan.\n\n```agentdock-briefing\n{"summary":"Two tasks"}\n```\n\nDone.',
      "Here is the plan.\n\nDone.",
    ],
    [
      "reads link text and only the host of bare links",
      "See [the docs](https://example.com/docs) or https://github.com/org/repo now.",
      "See the docs or github.com now.",
    ],
    ["drops images", "Before ![shot](/tmp/shot.png) after", "Before after"],
    [
      "strips headings, list markers, quotes and emphasis",
      "## Next steps\n- **Ship** the _fix_\n> Run `vp test`",
      "Next steps\nShip the fix\nRun vp test",
    ],
    [
      "keeps identifiers and arithmetic",
      "Set snake_case_name to 2*3*4",
      "Set snake_case_name to 2*3*4",
    ],
    [
      "reads table cells",
      "| Task | Owner |\n| --- | --- |\n| Deploy | Alex |",
      "Task, Owner\nDeploy, Alex",
    ],
  ])("%s", (_name, markdown, expected) => {
    expect(speakableText(markdown)).toBe(expected);
  });
});
