import type { TextStore } from "./texts.ts";

/**
 * Who a page says it is to the server, where nobody signs in (the server's `typedNameIdentity`): the name its player typed, which the
 * page keeps. Behind a login (Cloudflare Access: `cloudflareAccessIdentity`) the server goes by the login instead, and the name is only
 * the one they play under; a page there has no local identity (null).
 */
export interface LocalIdentity {
    /** The name the player typed, or null before they have. */
    readonly current: string | null;
    /** The player says who they are: the name they play under. */
    take(name: string): void;
}

export interface TypedNameOptions {
    /** The key the name is kept under, in the tab's storage and the browser's. */
    readonly key: string;
    /** The name the page's address gives (`?devUser=Anna`), for this tab alone — or null. */
    readonly given: string | null;
    /** The tab's own storage (sessionStorage: `tabTexts`). */
    readonly tab: TextStore;
    /** The browser's storage (localStorage: `browserTexts`). */
    readonly browser: TextStore;
}

/**
 * Who a tab is, where nobody signs in: the name its address gives (`given`), else the one the tab kept, else the one the browser
 * remembers. The browser remembers the name typed last, so that a new tab or a visit another day is the same player without asking; the
 * tab keeps its own too, so that a tab where another name was typed stays that player through a reload. A name given by the address
 * is the tab's alone: the browser goes on remembering the name typed.
 */
export function typedName({ key, given, tab, browser }: TypedNameOptions): LocalIdentity {
    let current: string | null = tab.get(key) ?? browser.get(key);
    if (given !== null && given.trim() !== "") {
        tab.set(key, given);
        current = given;
    }
    return {
        get current() { return current; },
        take(name: string) {
            tab.set(key, name);
            browser.set(key, name);
            current = name;
        },
    };
}
