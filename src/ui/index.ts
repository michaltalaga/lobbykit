/**
 * lobbykit's default screens (`lobbykit/ui`, and `dist/browser/lobbykit-ui.js` for a page with no build step): Web Components, so that
 * React and plain JS use them alike — `<lk-lobby>`, `<lk-room>`, `<lk-invite>` —, drawn by CSS variables (`--lk-…`) and parts, every word
 * replaceable (`texts`). A game with screens of its own needs none of it.
 */
import { InviteScreen } from "./InviteScreen.ts";
import { LobbyScreen } from "./LobbyScreen.ts";
import { RoomScreen } from "./RoomScreen.ts";

export { LobbyScreen, type EnterDetail } from "./LobbyScreen.ts";
export { RoomScreen } from "./RoomScreen.ts";
export { InviteScreen } from "./InviteScreen.ts";
export { LOBBY_SCREEN_TEXTS, ROOM_SCREEN_TEXTS, INVITE_SCREEN_TEXTS, type LobbyScreenTexts, type RoomScreenTexts, type InviteScreenTexts } from "./texts.ts";

/** Defines the screens' elements, `lk-lobby`, `lk-room` and `lk-invite` — each once, however often it is called. */
export function defineScreens(registry: CustomElementRegistry = customElements): void {
    for (const [name, screen] of [["lk-lobby", LobbyScreen], ["lk-room", RoomScreen], ["lk-invite", InviteScreen]] as const) {
        if (registry.get(name) === undefined) registry.define(name, screen);
    }
}
