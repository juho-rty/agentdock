import { type WorkspacePageTab } from "./navigation-tab-order";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AssistantWorkspaceScreen } from "../../assistant/AssistantScreen";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";

export function WorkspaceExtraTab(props: { tab: WorkspacePageTab }) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "assistant" ? <AssistantWorkspaceScreen /> : <UsageRouteScreen workspace />}
    </>
  );
}
