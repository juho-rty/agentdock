import { createFileRoute } from "@tanstack/react-router";

import { AssistantPage } from "../components/assistant/AssistantPage";
import { validateAssistantSearch } from "../components/assistant/assistantPage.logic";

export const Route = createFileRoute("/_chat/assistant")({
  validateSearch: validateAssistantSearch,
  component: AssistantPage,
});
