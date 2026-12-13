/**
 * lobbykit: the multiplayer before and around a web game's match — who you are, a lobby, rooms with seats, choices and Ready, invite
 * codes, rejoin — whoever keeps the room: a Cloudflare Durable Object (`lobbykit/server`), or the browser of a direct game's creator
 * (`lobbykit/direct`). The game is handed a session — its seats, who is host, and a transport with a reliable and an unreliable lane —
 * and plays the match itself.
 */
export * from "./wire.ts";
export type { Timer } from "./timer.ts";
export { realTime } from "./timer.ts";
export { Listeners } from "./listeners.ts";
export { type TextStore, TextInMemory, browserTexts, tabTexts } from "./texts.ts";
export { type LocalIdentity, type TypedNameOptions, typedName } from "./identity.ts";
export type { Channel, Closed, ConnectionState, RoomDoor } from "./client/Channel.ts";
export { Connection, browserSockets, type ConnectionOptions, type SocketLike, type SocketMaker } from "./client/Connection.ts";
export { ServerClient, OnlineProblem, type ServerClientOptions, type Entering, type AdminView } from "./client/ServerClient.ts";
export { Lobby } from "./client/Lobby.ts";
export { Room, ROOM_TEXTS, type RoomTexts, type From, type Transport, type GameSession } from "./client/Room.ts";
export { RoomCore, isOver, type Entrant, type Asking, type Admission, type RoomCoreOptions } from "./room/RoomCore.ts";
export type { RoomRules, RoomControl, RoomHost, RoomLog, Run, Line, Listing, KeptRoom, KeptSeat, RoomTimes } from "./room/rules.ts";
