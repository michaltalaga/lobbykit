import { describe, expect, it } from "vitest";
import { typedName } from "../src/identity.ts";
import { TextInMemory } from "../src/texts.ts";

describe("A typed name", () => {
    it("is the one the address gives, for that tab alone, else the tab's, else the one the browser remembers", () => {
        const browser = new TextInMemory();
        const tab = new TextInMemory();
        const asked = typedName({ key: "who", given: null, tab, browser });
        expect(asked.current).toBeNull();
        asked.take("Anna");
        expect(typedName({ key: "who", given: null, tab: new TextInMemory(), browser }).current).toBe("Anna");
        const given = typedName({ key: "who", given: "Ben", tab: new TextInMemory(), browser });
        expect(given.current).toBe("Ben");
        expect(browser.get("who")).toBe("Anna");
    });

    it("is kept by a tab where another one was typed, through a reload, while a new tab takes the one typed last", () => {
        const browser = new TextInMemory();
        const first = new TextInMemory();
        typedName({ key: "who", given: null, tab: first, browser }).take("Anna");
        const second = new TextInMemory();
        typedName({ key: "who", given: null, tab: second, browser }).take("Ben");
        expect(typedName({ key: "who", given: null, tab: first, browser }).current).toBe("Anna");
        expect(typedName({ key: "who", given: null, tab: new TextInMemory(), browser }).current).toBe("Ben");
    });
});
