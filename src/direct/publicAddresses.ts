/**
 * Where a browser is, as near as a page can tell. A page cannot look at its own network: it has no broadcast and no mDNS, and the browser
 * hides its local addresses. What it can learn is the address it is seen from on the internet — what a public STUN server sees, read from
 * the candidates WebRTC gathers ("srflx") —, and the browsers seen from the same address are taken to be on one network (`Nearby`): those
 * behind one router share its IPv4 address, and an IPv6 network gives each device an address of its own under one prefix.
 */

export interface PublicAddressOptions {
    /** The STUN servers asked: Google's and Cloudflare's, which trystero asks too, unless given. */
    readonly stunServers?: readonly string[];
    /** How long the answers are waited for, at most, in milliseconds: a STUN server out of reach is not waited for longer. */
    readonly wait?: number;
    /** The browser's `RTCPeerConnection`, unless given: a test's stand-in. */
    readonly peerConnection?: typeof RTCPeerConnection;
}

const STUN_SERVERS = ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"];
const WAIT = 3_000;

/**
 * The addresses this browser is seen from on the internet, as the STUN servers answer — none where they cannot be reached (a network that
 * keeps them out, no network at all), or where the browser does not tell them (some privacy settings).
 */
export async function publicAddresses(options: PublicAddressOptions = {}): Promise<readonly string[]> {
    const Connection = options.peerConnection ?? globalThis.RTCPeerConnection;
    if (Connection === undefined) return [];
    let connection: RTCPeerConnection;
    try {
        connection = new Connection({ iceServers: [{ urls: [...(options.stunServers ?? STUN_SERVERS)] }] });
    } catch {
        return [];
    }
    const found = new Set<string>();
    try {
        await new Promise<void>(resolve => {
            const waited = setTimeout(resolve, options.wait ?? WAIT);
            const done = () => {
                clearTimeout(waited);
                resolve();
            };
            connection.onicecandidate = event => {
                if (event.candidate === null) return done();
                const address = reflexiveAddress(event.candidate.candidate);
                if (address !== null) found.add(address);
            };
            connection.onicegatheringstatechange = () => {
                if (connection.iceGatheringState === "complete") done();
            };
            // Nothing is gathered for a connection that carries nothing: a data channel, never opened, is enough.
            connection.createDataChannel("lobbykit-address");
            connection.createOffer().then(offer => connection.setLocalDescription(offer)).catch(done);
        });
    } finally {
        connection.close();
    }
    return [...found];
}

/** The address a candidate says a STUN server saw ("candidate:… udp … 203.0.113.7 61665 typ srflx …"), or null where it says none. */
export function reflexiveAddress(candidate: string): string | null {
    const parts = candidate.trim().split(/\s+/);
    const type = parts.indexOf("typ");
    return type >= 0 && parts[type + 1] === "srflx" && parts[4] !== undefined ? parts[4] : null;
}

/**
 * The neighbourhood of an address — the name of the meeting the browsers seen from it go to (`Nearby`): an IPv4 address as it is
 * ("nearby/203.0.113.7"), an IPv6 one by its first 64 bits, its network's ("nearby/2001:db8:1:2::/64"). Null where it is no address.
 */
export function neighbourhoodOf(address: string): string | null {
    const lower = address.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1");
    const ipv4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)?.[1] ?? lower;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ipv4)) return ipv4.split(".").every(part => Number(part) <= 255) ? `nearby/${ipv4.split(".").map(Number).join(".")}` : null;
    const groups = ipv6Groups(lower);
    return groups === null ? null : `nearby/${groups.slice(0, 4).join(":")}::/64`;
}

/** The eight groups of an IPv6 address, each with no leading zeros — or null where it is none (or has a zone or an IPv4 tail). */
function ipv6Groups(address: string): readonly string[] | null {
    if (!/^[0-9a-f:]+$/.test(address)) return null;
    const halves = address.split("::");
    if (halves.length > 2) return null;
    const [front = "", back = ""] = halves;
    const head = front === "" ? [] : front.split(":");
    const tail = back === "" ? [] : back.split(":");
    const missing = 8 - head.length - tail.length;
    if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
    const groups = [...head, ...Array.from({ length: halves.length === 1 ? 0 : missing }, () => "0"), ...tail];
    return groups.every(group => /^[0-9a-f]{1,4}$/.test(group)) ? groups.map(group => group.replace(/^0+(?=.)/, "")) : null;
}
