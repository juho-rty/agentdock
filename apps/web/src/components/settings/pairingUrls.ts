import { setPairingTokenOnUrl } from "@t3tools/shared/remote";

// AgentDock has no hosted web app, so every pairing link opens the machine that issued it.
export function resolveDesktopPairingUrl(endpointUrl: string, credential: string): string {
  const url = new URL(endpointUrl);
  url.pathname = "/pair";
  return setPairingTokenOnUrl(url, credential).toString();
}
