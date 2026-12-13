/** A Cloudflare Realtime TURN key: its id, and the API token that mints credentials for it. Kept in the Worker's secrets: never sent to a page. */
export interface TurnKey {
    readonly keyId: string;
    readonly token: string;
}

/** An ICE server as a page's `RTCPeerConnection` takes it. */
export interface IceServer {
    readonly urls: string | readonly string[];
    readonly username?: string;
    readonly credential?: string;
}

/** The TURN key the Worker's secrets hold (TURN_KEY_ID and TURN_KEY_API_TOKEN), or null: there is none, and no TURN is offered. */
export function turnKeyFromVars(env: { readonly TURN_KEY_ID?: string; readonly TURN_KEY_API_TOKEN?: string }): TurnKey | null {
    const keyId = env.TURN_KEY_ID ?? "";
    const token = env.TURN_KEY_API_TOKEN ?? "";
    return keyId === "" || token === "" ? null : { keyId, token };
}

/**
 * Short-lived credentials for Cloudflare's TURN servers, minted with the key for `ttl` seconds: what a page hands its peer connections, so
 * that two browsers that cannot reach each other directly talk through a relay. The addresses on port 53 are left out: browsers time out on them.
 */
export async function mintTurnCredentials(key: TurnKey, ttl: number, fetcher: typeof fetch = fetch): Promise<IceServer[]> {
    const response = await fetcher(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(key.keyId)}/credentials/generate-ice-servers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl }),
    });
    if (!response.ok) throw new Error(`Cloudflare would not mint TURN credentials: ${response.status}`);
    const { iceServers } = await response.json<{ iceServers: IceServer | IceServer[] }>();
    const servers = Array.isArray(iceServers) ? iceServers : [iceServers];
    return servers.map(server => ({ ...server, urls: (typeof server.urls === "string" ? [server.urls] : server.urls).filter(url => !/:53(\?|$)/.test(url)) })).filter(server => server.urls.length > 0);
}
