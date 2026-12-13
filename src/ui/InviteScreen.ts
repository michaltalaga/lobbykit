import { codeTyped } from "../direct/code.ts";
import { element, Screen } from "./Screen.ts";
import { INVITE_SCREEN_TEXTS, type InviteScreenTexts } from "./texts.ts";

/**
 * `<lk-invite>`: a game's invite. With a `code` (and a `link`, attributes or properties), it shows them to the one who invites, with
 * "Copy the code" and "Copy the link"; with none, it asks for the code of a game to join, and tells the page the code typed once it is
 * one (`lk-join-code`, `{ code }`: as `codeTyped` reads it — case, dashes and spaces aside), or says it is not.
 *
 * Parts: `code`, `link`, `button`, `problem`.
 */
export class InviteScreen extends Screen<InviteScreenTexts> {
    private copied: "code" | "link" | null = null;
    private wrong = false;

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
        return element("form", {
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
    }

    private async copy(what: "code" | "link", text: string): Promise<void> {
        await navigator.clipboard?.writeText(text);
        this.copied = what;
        this.redraw();
    }
}
