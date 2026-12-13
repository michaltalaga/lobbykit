import type { Unsubscribe } from "../wire.ts";
import { SCREEN_STYLES } from "./styles.ts";

/** HTMLElement where there is one; a stand-in where there is none (a server, a test with no DOM), so that importing a screen never fails. */
const Element: typeof HTMLElement = typeof HTMLElement === "undefined" ? (class {} as unknown as typeof HTMLElement) : HTMLElement;

/** Something a screen follows: it is drawn again each time it changes. */
export interface Followed {
    subscribe(listener: () => void): Unsubscribe;
}

/**
 * What every default screen is: a custom element with a shadow root of its own, drawn from what it follows (`follow`) and its texts, again
 * each time either changes; what it does is told the page as events (`lk-…`, bubbling out of the shadow root).
 */
export abstract class Screen<Texts extends object> extends Element {
    private textsOf: Texts;
    private unfollow: Unsubscribe = () => {};
    private drawing = false;
    protected readonly root: ShadowRoot;

    constructor(private readonly defaultTexts: Texts) {
        super();
        this.textsOf = defaultTexts;
        this.root = this.attachShadow({ mode: "open" });
    }

    /** The words the screen says: those given, the rest its defaults. */
    get texts(): Texts { return this.textsOf; }
    set texts(given: Partial<Texts>) {
        this.textsOf = { ...this.defaultTexts, ...given };
        this.redraw();
    }

    connectedCallback(): void {
        this.redraw();
    }

    disconnectedCallback(): void {
        this.unfollow();
        this.unfollow = () => {};
    }

    /** Follows `followed` (or nothing): the screen is drawn again each time it changes. */
    protected follow(followed: Followed | null): void {
        this.unfollow();
        this.unfollow = followed?.subscribe(() => this.redraw()) ?? (() => {});
        this.redraw();
    }

    /** Draws the screen again, at the next microtask: changes that come together are drawn once. */
    protected redraw(): void {
        if (this.drawing) return;
        this.drawing = true;
        queueMicrotask(() => {
            this.drawing = false;
            const focused = this.root.activeElement as HTMLElement | null;
            const keep = focused?.dataset.keep;
            const typed = focused instanceof HTMLInputElement ? focused.value : null;
            const style = document.createElement("style");
            style.textContent = SCREEN_STYLES;
            this.root.replaceChildren(style, this.draw());
            // What was being typed in, and where, is kept through a drawing.
            if (keep === undefined) return;
            const again = this.root.querySelector<HTMLElement>(`[data-keep="${keep}"]`);
            if (again instanceof HTMLInputElement && typed !== null) again.value = typed;
            again?.focus();
        });
    }

    /** Tells the page what was done: `lk-<what>`, bubbling and composed. False: the page prevented it (`preventDefault`). */
    protected tell(what: string, detail: unknown = null): boolean {
        return this.dispatchEvent(new CustomEvent(`lk-${what}`, { detail, bubbles: true, composed: true, cancelable: true }));
    }

    protected abstract draw(): Node;
}

type Child = Node | string | null | false | undefined;

/** An element, its attributes (an `on…` one a listener) and its children: text is set as text, never as markup. */
export function element(tag: string, attributes: Readonly<Record<string, string | boolean | ((event: Event) => void) | undefined>> = {}, ...children: readonly Child[]): HTMLElement {
    const made = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
        if (value === undefined || value === false) continue;
        if (typeof value === "function") made.addEventListener(name.slice(2), value);
        else if (value === true) made.setAttribute(name, "");
        else made.setAttribute(name, value);
    }
    for (const child of children) if (child !== null && child !== false && child !== undefined) made.append(child);
    return made;
}
