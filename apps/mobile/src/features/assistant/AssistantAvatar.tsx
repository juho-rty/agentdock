import { AgentDockMark } from "../../components/AgentDockMark";

/** The Assistant's face: the colorless AgentDock mark, tinted like the bar's other icons. */
export function AssistantAvatar(props: { readonly size: number }) {
  return <AgentDockMark size={props.size} colorClassName="accent-icon" />;
}
