import * as Socket from "effect/socket/Socket";

export const layer = Socket.layerWebSocketConstructorGlobal;

/** Effect's global constructor rejects handshake headers, so these sockets carry a ticket. */
export const sendsHandshakeHeaders = false;
