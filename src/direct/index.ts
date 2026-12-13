/**
 * Direct games: browser to browser, with no server of the game's. The creator's browser keeps the room (`BrowserHost`), a friend's
 * finds it by its code (`GuestLine`), and the two meet through a `PeerNetwork` — Trystero over public Nostr relays (`trysteroNetwork`),
 * loaded only once a meeting starts. The games on a browser's own network are listed with no code to type (`Nearby`).
 */
export type { PeerNetwork, Meeting, MeetingHandlers, MeetingTrouble } from "./PeerNetwork.ts";
export { trysteroNetwork, type TrysteroNetworkOptions } from "./trysteroNetwork.ts";
export { BrowserHost, type HostedGame } from "./BrowserHost.ts";
export { GuestLine, FIND_WAIT } from "./GuestLine.ts";
export { TableLine } from "./TableLine.ts";
export { DirectGames, type KeptDirectGame, type HostedRoom, type HostedSeat } from "./DirectGames.ts";
export type { DirectGame, DirectTrouble } from "./DirectGame.ts";
export type { Hello, ToTheHost, FromTheHost, LineClosed } from "./directWire.ts";
export { CODE_BYTES, codeFrom, freshCode, codeTyped, freshKey, inviteLink, codeInLink } from "./code.ts";
export { Nearby, type NearbyGame, type NearbyTrouble } from "./Nearby.ts";
export { publicAddresses, neighbourhoodOf, type PublicAddressOptions } from "./publicAddresses.ts";
