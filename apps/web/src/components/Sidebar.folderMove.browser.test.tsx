import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { type LocalApi, ProjectId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import * as localApi from "~/localApi";
import { getRouter } from "~/router";
import { useThreadSelectionStore } from "~/threadSelectionStore";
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

vi.mock("~/localApi", { spy: true });

// Its own file: the app's stores outlive a test, and another test's folders would leak in.
it("moves a thread into the project folder it is dropped on, and Undo moves it back", async () => {
  await page.viewport(1400, 900);
  const thesis = ProjectId.make("project-thesis");
  const archive = ProjectId.make("project-archive");
  const notes = threadWithHistory("notes", 1);
  const draftNotes = threadWithHistory("draft-notes", 1);
  const results = { ...threadWithHistory("results", 1), projectId: thesis };
  using _environment = installFakeEnvironment([notes, draftNotes, results], {
    acceptCommands: true,
    threadProjectMove: true,
    extraProjects: [
      { id: thesis, title: "thesis" },
      { id: archive, title: "archive" },
    ],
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
  const renderFolder = page.getByRole("button", { name: /^render/ });
  const thesisFolder = page.getByRole("button", { name: /^thesis/ });
  const archiveFolder = page.getByRole("button", { name: /^archive/ });
  const row = page.getByTestId("sidebar-row-folder").filter({ hasText: notes.title });
  await expect.element(renderFolder).toBeInTheDocument();
  await expect.element(thesisFolder).toBeInTheDocument();
  // Empty unarchived project stays visible as a drop target folder.
  await expect.element(archiveFolder).toBeInTheDocument();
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

  // Dragging back up above the first folder clears the sticky folder highlight.
  const firstFolderBounds = renderFolder.element().getBoundingClientRect();
  await act(() =>
    document.dispatchEvent(
      pointer("pointermove", { x: to.x, y: Math.max(4, firstFolderBounds.top - 6) }),
    ),
  );
  await vi.waitFor(() => expect(thesisFolder.element().className).not.toContain("ring-primary/70"));

  await act(() => document.dispatchEvent(pointer("pointermove", to)));
  await vi.waitFor(() => expect(thesisFolder.element().className).toContain("ring-primary/70"));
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

  // Collapse render folder so draftNotes is hidden while open route thread notes stays visible.
  await renderFolder.click();
  await expect
    .element(page.getByTestId("sidebar-row-folder").filter({ hasText: draftNotes.title }))
    .not.toBeInTheDocument();

  const keyOf = (threadId: typeof notes.id) =>
    scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, threadId));
  await act(() => {
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    selection.toggleThread(keyOf(notes.id));
    selection.toggleThread(keyOf(draftNotes.id));
    selection.toggleThread(keyOf(results.id));
  });
  expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(3);

  // Drag multi-selection onto thesis: results is already in thesis, so ghost shows 2 moving threads (+1, not +2).
  await vi.waitFor(async () => {
    const from = centerOf(row.element());
    await act(() => {
      document.dispatchEvent(pointer("pointerup", from));
      row.element().dispatchEvent(pointer("pointerdown", from));
      document.dispatchEvent(pointer("pointermove", { x: from.x, y: from.y + 8 }));
    });
    expect(ghost()).toContain(notes.title);
  });
  const thesisPoint = centerOf(thesisFolder.element());
  await act(() => document.dispatchEvent(pointer("pointermove", thesisPoint)));
  await vi.waitFor(() => expect(ghost()).toContain("Move to thesis"));
  expect(ghost()).not.toContain("+2");
  expect(ghost()).not.toContain("3 threads");
  await act(() => document.dispatchEvent(pointer("pointerup", thesisPoint)));

  await vi.waitFor(() => expect(moves()).toHaveLength(4));
  expect(moves().slice(2)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ threadId: notes.id, projectId: thesis }),
      expect.objectContaining({ threadId: draftNotes.id, projectId: thesis }),
    ]),
  );
  // Multi-selection is cleared after dropping onto a folder.
  expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(0);
  await expect.element(page.getByText("Moved 2 threads to thesis")).toBeVisible();

  // Multi-select right-click "Move to project" moves selected threads to archive and clears selection.
  await act(() => {
    const selection = useThreadSelectionStore.getState();
    selection.toggleThread(keyOf(notes.id));
    selection.toggleThread(keyOf(results.id));
  });
  type MenuEntry = {
    readonly id: string;
    readonly label: string;
    readonly children?: ReadonlyArray<MenuEntry>;
  };
  let capturedMenu: ReadonlyArray<MenuEntry> = [];
  using _localApiSpy = vi.spyOn(localApi, "readLocalApi").mockReturnValue({
    contextMenu: {
      show: vi.fn(async (items: ReadonlyArray<MenuEntry>) => {
        capturedMenu = items;
        const moveSubmenu = items.find((item) => item.id === "move-to-project");
        const archiveChoice = moveSubmenu?.children?.find((child) => child.label === "archive");
        return archiveChoice?.id ?? null;
      }),
    },
  } as unknown as LocalApi);
  await userEvent.click(row, { button: "right" });
  await vi.waitFor(() => expect(moves()).toHaveLength(6));
  const moveSubmenu = capturedMenu.find((item) => item.id === "move-to-project");
  expect(moveSubmenu?.label).toBe("Move to project");
  expect(moveSubmenu?.children?.map((child) => child.label)).toEqual(["archive", "render"]);
  expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(0);
  expect(moves().slice(4)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ threadId: notes.id, projectId: archive }),
      expect.objectContaining({ threadId: results.id, projectId: archive }),
    ]),
  );

  // Safe Undo on the earlier "Moved 2 threads to thesis" toast skips notes (already moved to archive)
  // and only moves draftNotes back to render, surfacing a warning toast.
  const thesisToastUndo = [...document.querySelectorAll("button")].find(
    (btn) =>
      btn.textContent === "Undo" &&
      btn
        .closest('[data-slot="toast"], li, [role="dialog"], div[data-type]')
        ?.textContent?.includes("Moved 2 threads to thesis"),
  );
  expect(thesisToastUndo).toBeDefined();
  await act(() => thesisToastUndo!.click());
  await vi.waitFor(() => expect(moves()).toHaveLength(7));
  expect(moves()[6]).toEqual(
    expect.objectContaining({ threadId: draftNotes.id, projectId: PROJECT_ID }),
  );
  await expect.element(page.getByText("Could not undo 1 thread")).toBeVisible();
});
