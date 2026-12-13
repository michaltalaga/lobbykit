/**
 * The code of a direct game: what its creator gives a friend, read out or typed, and the only thing the friend needs to find the game.
 * Eight characters in two fours, "K7QM-2XP9": Crockford's base 32 — digits and capitals with no I, L, O or U — so that none is
 * mistaken for another, read aloud or typed. Read back, case and dashes and spaces do not matter, and O is taken for 0, I and L for 1.
 * Forty bits: a code is not guessed, and with it the game's introduction is encrypted (`trysteroNetwork`).
 */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** How many characters a code has, and the bytes of chance it is drawn from: 8 × 5 bits. */
const LENGTH = 8;
export const CODE_BYTES = 5;

/** A code from five bytes of chance — the browser's, `crypto.getRandomValues`, on a page. */
export function codeFrom(bytes: Uint8Array): string {
    if (bytes.length !== CODE_BYTES) throw new Error(`A code is drawn from ${CODE_BYTES} bytes`);
    let bits = 0n;
    for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
    let code = "";
    for (let place = LENGTH - 1; place >= 0; place--) code += ALPHABET[Number((bits >> BigInt(place * 5)) & 31n)];
    return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** A new code, drawn from the browser's cryptographic random numbers. */
export function freshCode(): string {
    return codeFrom(crypto.getRandomValues(new Uint8Array(CODE_BYTES)));
}

/** The code a player typed, as a game names it ("K7QM-2XP9") — or null where what they typed is no code. */
export function codeTyped(typed: string): string | null {
    const characters = typed.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
    if (characters.length !== LENGTH || [...characters].some(character => !ALPHABET.includes(character))) return null;
    return `${characters.slice(0, 4)}-${characters.slice(4)}`;
}

/** The key a player is known by in a direct game they create or join (`Hello.key`): 32 hexadecimal digits, kept with the game in their browser. */
export function freshKey(): string {
    return [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** The link that joins the direct game `code` on the page at `base`: the page's address with `#<hash>/<code>` ("#direct/K7QM-2XP9"). */
export function inviteLink(base: string, code: string, hash = "direct"): string {
    return `${base.split("#")[0]}#${hash}/${code}`;
}

/** The code of the direct game a link joins (`inviteLink`), or null where it joins none. */
export function codeInLink(url: string, hash = "direct"): string | null {
    const at = url.indexOf("#");
    if (at < 0) return null;
    const fragment = url.slice(at + 1);
    return fragment.startsWith(`${hash}/`) ? codeTyped(decodeURIComponent(fragment.slice(hash.length + 1))) : null;
}
