import type { Lobby } from "../client/Lobby.ts";
import type { Entering } from "../client/ServerClient.ts";
import type { GameInTheLobby } from "../wire.ts";
import { element, Screen } from "./Screen.ts";
import { LOBBY_SCREEN_TEXTS, type LobbyScreenTexts } from "./texts.ts";

/** What `lk-enter` says: the room to go into, and how — at one's own seat, taking a free one, or to watch. */
export interface EnterDetail {
    readonly id: string;
    readonly entering: Entering;
}

/**
 * `<lk-lobby>`: the lobby as a page shows it, from a `Lobby` (`lobby`): the name the player plays under — asked first, where nobody signs
 * in —, "Create a game", their own game under way to rejoin, and every other game listed, to join or to watch. It goes into no room
 * itself: it tells the page which, and how (`lk-enter`, an `EnterDetail`), once the player picks one — and once a game they created is
 * made (on the version `build`, an attribute or property).
 *
 * Parts: `name-form`, `games`, `game`, `button`, `problem`.
 */
export class LobbyScreen extends Screen<LobbyScreenTexts> {
    private lobbyOf: Lobby<GameInTheLobby> | null = null;
    private renaming = false;
    private creating = false;

    constructor() {
        super(LOBBY_SCREEN_TEXTS);
    }

    static get observedAttributes(): string[] { return ["build"]; }

    attributeChangedCallback(): void {
        this.redraw();
    }

    get lobby(): Lobby<GameInTheLobby> | null { return this.lobbyOf; }
    set lobby(lobby: Lobby<GameInTheLobby> | null) {
        this.lobbyOf = lobby;
        this.follow(lobby);
    }

    /** The version of the game a room created here is set up on (`Lobby.createRoom`). */
    get build(): string { return this.getAttribute("build") ?? ""; }
    set build(build: string) { this.setAttribute("build", build); }

    protected draw(): Node {
        const lobby = this.lobbyOf;
        const texts = this.texts;
        if (lobby === null) return element("div", { class: "lk" });
        const name = lobby.name;
        if (lobby.asksWhoYouAre || name === null || this.renaming) return element("div", { class: "lk" }, this.nameForm(lobby, name), this.problem(lobby));
        if (lobby.me === null) return element("div", { class: "lk" }, lobby.problem === null ? element("p", { class: "lk__note", role: "status" }, texts.finding) : this.problem(lobby));
        const own = lobby.ownGameUnderWay;
        const others = lobby.games.filter(game => game !== own && game.yourSeat === null);
        return element("div", { class: "lk" },
            element("div", { class: "lk__row" },
                element("span", {}, texts.playingAs(name)),
                element("button", { class: "lk__quiet", part: "button", onclick: () => { this.renaming = true; this.redraw(); } }, texts.changeName),
            ),
            this.problem(lobby),
            lobby.connectionState !== "open" && element("p", { class: "lk__note", role: "status" }, texts.connecting),
            own !== null
                ? element("div", { class: "lk__card", part: "game" }, element("span", {}, texts.yourGame), element("button", { part: "button", onclick: () => this.enter(own.id, "seat") }, texts.rejoin))
                : element("div", { class: "lk__row" }, element("button", { part: "button", disabled: this.creating, onclick: () => void this.create(lobby) }, texts.create)),
            others.length === 0
                ? element("p", { class: "lk__note" }, texts.noGames)
                : element("ul", { class: "lk__list", part: "games" }, ...others.map(game => this.listed(game))),
        );
    }

    private nameForm(lobby: Lobby<GameInTheLobby>, name: string | null): Node {
        const texts = this.texts;
        const input = element("input", { "aria-label": texts.whoAreYou, placeholder: texts.namePlaceholder, maxlength: "24", "data-keep": "name", autocomplete: "nickname" }) as HTMLInputElement;
        if (name !== null && input.value === "") input.value = name;
        return element("form", {
            class: "lk", part: "name-form",
            onsubmit: event => {
                event.preventDefault();
                const picked = input.value.trim();
                if (picked === "") return;
                this.renaming = false;
                void lobby.pickName(picked);
                this.redraw();
            },
        }, element("label", {}, texts.whoAreYou), element("div", { class: "lk__row" }, input, element("button", { type: "submit", part: "button" }, texts.play)));
    }

    private listed(game: GameInTheLobby): Node {
        const texts = this.texts;
        const players = game.players.filter((player): player is string => player !== null);
        const free = game.players.some(player => player === null);
        const action = game.status === "open" && free
            ? element("button", { part: "button", onclick: () => this.enter(game.id, "join") }, texts.join(players[0] ?? ""))
            : element("button", { class: "lk__quiet", part: "button", onclick: () => this.enter(game.id, "watch") }, texts.watch(players));
        const state = game.status === "playing" ? texts.playing : game.status === "settingUp" ? texts.settingUp : null;
        return element("li", { class: "lk__card", part: "game" }, element("span", {}, players.join(" · ")), state !== null && element("span", { class: "lk__mark" }, state), action);
    }

    private problem(lobby: Lobby<GameInTheLobby>): Node | null {
        if (lobby.problem === null) return null;
        return element("div", { class: "lk__row" },
            element("p", { class: "lk__problem", role: "alert", part: "problem" }, lobby.problem),
            element("button", { class: "lk__quiet", part: "button", onclick: () => void lobby.start() }, this.texts.retry),
        );
    }

    private async create(lobby: Lobby<GameInTheLobby>): Promise<void> {
        this.creating = true;
        this.redraw();
        try {
            const id = await lobby.createRoom(this.build);
            if (id !== null) this.enter(id, "seat");
        } finally {
            this.creating = false;
            this.redraw();
        }
    }

    private enter(id: string, entering: Entering): void {
        this.tell("enter", { id, entering } satisfies EnterDetail);
    }
}
