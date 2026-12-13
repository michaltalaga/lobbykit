/** Where a browser keeps text between visits: its local storage on a page, a map in the tests. It never fails its caller. */
export interface TextStore {
    get(key: string): string | null;
    set(key: string, value: string): void;
    remove(key: string): void;
    /** Every key it holds. */
    keys(): readonly string[];
}

/** A store that keeps text for as long as it lasts: for the tests, or a page with no storage. */
export class TextInMemory implements TextStore {
    private readonly kept = new Map<string, string>();

    get(key: string): string | null { return this.kept.get(key) ?? null; }
    set(key: string, value: string): void { this.kept.set(key, value); }
    remove(key: string): void { this.kept.delete(key); }
    keys(): readonly string[] { return [...this.kept.keys()]; }
}

/**
 * This browser's local storage, as a store of text: for every tab of the browser and from visit to visit. It never fails its caller:
 * where the storage cannot be read or written (a private window, storage blocked), it holds nothing.
 */
export function browserTexts(): TextStore {
    return textsIn(() => window.localStorage);
}

/** This tab's own storage (sessionStorage), as a store of text: kept through a reload of the tab, and by no other tab. */
export function tabTexts(): TextStore {
    return textsIn(() => window.sessionStorage);
}

function textsIn(storageOf: () => Storage): TextStore {
    const attempt = <T>(work: (kept: Storage) => T, otherwise: T): T => {
        try {
            return typeof window === "undefined" ? otherwise : work(storageOf());
        } catch {
            return otherwise;
        }
    };
    return {
        get: key => attempt(kept => kept.getItem(key), null),
        set: (key, value) => attempt(kept => kept.setItem(key, value), undefined),
        remove: key => attempt(kept => kept.removeItem(key), undefined),
        keys: () => attempt(kept => Array.from({ length: kept.length }, (_, index) => kept.key(index)).filter((key): key is string => key !== null), []),
    };
}
