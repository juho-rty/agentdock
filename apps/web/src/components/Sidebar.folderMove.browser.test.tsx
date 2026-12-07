import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// Its own file: the app's stores outlive a test, and another test's folders would leak in.
it("moves a thread into the project folder it is dropped on, and Undo moves it back", async () => {
  await page.viewport(1400, 900);
  const thesis = ProjectId.make("project-thesis");
  const notes = threadWithHistory("notes", 1);
  const results = { ...threadWithHistory("results", 1), projectId: thesis };
  using _environment = installFakeEnvironment([notes, results], {
    acceptCommands: true,
    threadProjectMove: true,
    extraProjects: [{ id: thesis, title: "thesis" }],
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${notes.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const thesisFolder = page.getByRole("button", { name: /^thesis/ });
  const row = page.getByTestId("sidebar-row-folder").filter({ hasText: notes.title });
  await expect.element(thesisFolder).toBeInTheDocument();
  await expect.element(row).toBeInTheDocument();
  const pointer = (type: string, at: { readonly x: number; readonly y: number }) =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: at.x,
      clientY: at.y,
    });
  // The drop target is found under the pointer, so each element is scrolled into view first.
  const centerOf = (element: Element) => {
    element.scrollIntoView({ block: "center" });
    const bounds = element.getBoundingClientRect();
    return { x: bounds.x + Math.min(20, bounds.width / 2), y: bounds.y + bounds.height / 2 };
  };
  using _release = {
    [Symbol.dispose]: () => document.dispatchEvent(pointer("pointerup", { x: -100, y: 100 })),
  };
  const ghost = () =>
    document.querySelector('body > div[aria-hidden="true"].pointer-events-none')?.textContent;
  // The shift guard drops presses on a row the list moved in the last 500ms, so the press is
  // retried until the drag starts. Over its own folder the thread has nowhere to move.
  await vi.waitFor(async () => {
    const from = centerOf(row.element());
    await act(() => {
      document.dispatchEvent(pointer("pointerup", from));
      row.element().dispatchEvent(pointer("pointerdown", from));
      document.dispatchEvent(pointer("pointermove", { x: from.x, y: from.y + 8 }));
    });
    expect(ghost()).toBe(notes.title);
  });
  const to = centerOf(thesisFolder.element());
  await act(() => document.dispatchEvent(pointer("pointermove", to)));
  await vi.waitFor(() => expect(ghost()).toBe(`${notes.title}Move to thesis`));
  expect(thesisFolder.element().className).toContain("ring-primary/70");
  await act(() => document.dispatchEvent(pointer("pointerup", to)));
  const moves = () =>
    dispatchedCommands().filter((command) => command.type === "thread.project.move");
  await vi.waitFor(() =>
    expect(moves()).toEqual([expect.objectContaining({ threadId: notes.id, projectId: thesis })]),
  );
  expect(ghost()).toBeUndefined();
  expect(thesisFolder.element().className).not.toContain("ring-primary/70");
  await page.getByRole("button", { name: "Undo" }).click();
  await vi.waitFor(() =>
    expect(moves()).toEqual([
      expect.objectContaining({ threadId: notes.id, projectId: thesis }),
      expect.objectContaining({ threadId: notes.id, projectId: PROJECT_ID }),
    ]),
  );
});
