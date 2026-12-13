import { describe, expect, it } from "vitest";
import { CODE_BYTES, codeFrom, codeInLink, codeTyped, inviteLink } from "../../src/direct/code.ts";

describe("The code of a direct game", () => {
    it("is eight characters in two fours, from the bits of the bytes it is drawn from", () => {
        expect(codeFrom(new Uint8Array(CODE_BYTES))).toBe("0000-0000");
        expect(codeFrom(new Uint8Array(CODE_BYTES).fill(255))).toBe("ZZZZ-ZZZZ");
        // 00001 00010 00011 … : each five bits a character, the first of the first byte first.
        expect(codeFrom(new Uint8Array([0b00001000, 0b10000110, 0b01000010, 0b10011000, 0b11101000]))).toBe("1234-5678");
    });

    it("is read back whatever the case, the dashes and the spaces, O taken for 0 and I and L for 1", () => {
        expect(codeTyped("k7qm-2xp9")).toBe("K7QM-2XP9");
        expect(codeTyped(" K7QM 2XP9 ")).toBe("K7QM-2XP9");
        expect(codeTyped("k7qm2xp9")).toBe("K7QM-2XP9");
        expect(codeTyped("O1IL-ABCD")).toBe("0111-ABCD");
    });

    it("is no code with too few or too many characters, or one it never has", () => {
        expect(codeTyped("K7QM-2XP")).toBeNull();
        expect(codeTyped("K7QM-2XP9A")).toBeNull();
        expect(codeTyped("K7QM-2XPU")).toBeNull();
        expect(codeTyped("")).toBeNull();
    });

    it("goes in a link after its hash, which the server that serves the page never sees, and is read back out of it", () => {
        const link = inviteLink("https://game.example/play?x=1#lobby", "K7QM-2XP9");
        expect(link).toBe("https://game.example/play?x=1#direct/K7QM-2XP9");
        expect(codeInLink(new URL(link).hash)).toBe("K7QM-2XP9");
        expect(codeInLink("#lobby")).toBeNull();
    });
});
