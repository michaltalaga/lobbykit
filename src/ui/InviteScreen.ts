import { codeTyped } from "../direct/code.ts";
import type { Nearby, NearbyGame } from "../direct/Nearby.ts";
import { element, Screen } from "./Screen.ts";
import { INVITE_SCREEN_TEXTS, type InviteScreenTexts } from "./texts.ts";

/**
 * `<lk-invite>`: a game's invite. With a `code` (and a `link`, attributes or properties), it shows them to the one who invites, with
 * "Copy the code" and "Copy the link"; with none, it asks for the code of a game to join, and tells the page the code typed once it is
 * one (`lk-join-code`, `{ code }`: as `codeTyped` reads it — case, dashes and spaces aside), or says it is not. Given the games nearby
 * (`nearby`, a property: a `Nearby` the page has started), it lists those on the player's network above, each joined with a click and
 * told the page the same way, as though its code were typed.
 *
 * Parts: `code`, `link`, `button`, `problem`, `nearby`, `nearby-game`.
 */
export class InviteScreen extends Screen<InviteScreenTexts> {
    private copied: "code" | "link" | null = null;
    private wrong = false;
    private nearbyOf: Nearby | null = null;

    constructor() {
        super(INVITE_SCREEN_TEXTS);
    }

    static get observedAttributes(): string[] { return ["code", "link"]; }

    attributeChangedCallback(): void {
        this.copied = null;
        this.redraw();
    }

    get code(): string | null { return this.getAttribute("code"); }
    set code(code: string | null) {
        if (code === null) this.removeAttribute("code");
        else this.setAttribute("code", code);
    }

    get link(): string | null { return this.getAttribute("link"); }
    set link(link: string | null) {
        if (link === null) this.removeAttribute("link");
        else this.setAttribute("link", link);
    }

    /** The games on the player's network, listed while it asks for a code: the page starts it, and stops it once it is not needed. */
    get nearby(): Nearby | null { return this.nearbyOf; }
    set nearby(nearby: Nearby | null) {
        this.nearbyOf = nearby;
        this.follow(nearby);
    }

    protected draw(): Node {
        const texts = this.texts;
        const code = this.code;
        if (code === null) return this.joining();
        const link = this.link;
        return element("div", { class: "lk" },
            element("span", { class: "lk__note" }, texts.codeLabel),
            element("span", { class: "lk__code", part: "code" }, code),
            link !== null && element("a", { href: link, part: "link" }, link),
            element("div", { class: "lk__row" },
                element("button", { part: "button", onclick: () => void this.copy("code", code) }, this.copied === "code" ? texts.copied : texts.copyCode),
                link !== null && element("button", { class: "lk__quiet", part: "button", onclick: () => void this.copy("link", link) }, this.copied === "link" ? texts.copied : texts.copyLink),
            ),
        );
    }

    private joining(): Node {
        const texts = this.texts;
        const input = element("input", { "aria-label": texts.enterCode, placeholder: texts.codePlaceholder, "data-keep": "code", autocomplete: "off", spellcheck: "false" }) as HTMLInputElement;
        const form = element("form", {
            class: "lk",
            onsubmit: event => {
                event.preventDefault();
                const code = codeTyped(input.value);
                this.wrong = code === null;
                if (code !== null) this.tell("join-code", { code });
                this.redraw();
            },
        },
        element("label", {}, texts.enterCode),
        element("div", { class: "lk__row" }, input, element("button", { type: "submit", part: "button" }, texts.join)),
        this.wrong && element("p", { class: "lk__problem", role: "alert", part: "problem" }, texts.notACode));
        const nearby = this.nearbyGames();
        return nearby === null ? form : element("div", { class: "lk" }, nearby, form);
    }

    /** The games on the player's network, or that they are being looked for — or null: none asked for, or none can be found from here. */
    private nearbyGames(): Node | null {
        const nearby = this.nearbyOf;
        const texts = this.texts;
        if (nearby === null || nearby.trouble !== null) return null;
        const games = nearby.games;
        if (games.length === 0) return element("p", { class: "lk__note", role: "status" }, texts.lookingNearby);
        return element("div", { class: "lk" },
            element("span", { class: "lk__note" }, texts.nearby),
            element("ul", { class: "lk__list", part: "nearby" }, ...games.map(game => this.nearbyGame(game))),
        );
    }

    private nearbyGame(game: NearbyGame): Node {
        return element("li", { class: "lk__card", part: "nearby-game" },
            element("span", {}, this.texts.nearbyGame(game.host)),
            element("span", { class: "lk__mark" }, game.code),
            element("button", { part: "button", onclick: () => this.tell("join-code", { code: game.code }) }, this.texts.join),
        );
    }

    private async copy(what: "code" | "link", text: string): Promise<void> {
        await navigator.clipboard?.writeText(text);
        this.copied = what;
        this.redraw();
    }
}
