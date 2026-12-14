import type { AppBarAction } from "../../components/ui/AppBar.types";

/** Android only (AssistantInlineBar.android.tsx): iOS puts these buttons in the native bar. */
export function AssistantInlineBar(_props: {
  readonly leading: ReadonlyArray<AppBarAction>;
  readonly trailing: ReadonlyArray<AppBarAction>;
}) {
  return null;
}
