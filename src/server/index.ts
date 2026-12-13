/**
 * Online play's server on Cloudflare: a Worker's routes and two Durable Object classes — a lobby for each game, a room for each room —
 * that a game's Worker re-exports. Identity, records and replays are the game's: hooks, not the package's.
 */
export { multiplayerServer, json, type MultiplayerServer, type MultiplayerServerOptions, type Caller, type NameStore, type Namespace } from "./multiplayerServer.ts";
export { LobbyObject, RoomObject, gamesFor, type GameServer } from "./objects.ts";
export { emailOf, identityFromVars, typedNameOf, isAdmin, keptName, LONGEST_NAME, NoIdentity, type Identify, type IdentityConfig, type AccessKeys } from "./identity.ts";
export { LIMITS, TokenBucket, HourlyCount, type Limits } from "./limits.ts";
export { mintTurnCredentials, turnKeyFromVars, type TurnKey, type IceServer } from "./turn.ts";
export { RoomCore, isOver } from "../room/RoomCore.ts";
export type { RoomRules, RoomControl, RoomLog, Run, Line, Listing, KeptRoom, KeptSeat, RoomTimes } from "../room/rules.ts";
export { ROOM_CLOSES, type Me, type GameInTheLobby, type FromTheLobby, type RoomView, type InTheRoom } from "../wire.ts";
