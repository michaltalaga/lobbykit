# lobbykit

The multiplayer around a web game's match: who you are, a lobby, rooms with seats, a choice and Ready for each seat, watching, invite
codes and links, rejoining. The room is kept by a Cloudflare Durable Object, or by the browser of a direct game's creator, with WebRTC
browser to browser. When the game starts, lobbykit hands it a **session**: the seats, which seat is host, and a transport with two lanes,
reliable and ordered, or unreliable and unordered. The game plays the match itself.

It is written for two kinds of game and no more: turn-based lockstep games, where only the players' answers cross the wire, and real-time
games where one browser is host. It reads nothing of a game's own. A seat's choice is a value it keeps and hands back, and whatever else a
room needs is the game's **rules**, given as hooks.

- `lobbykit`: the client, with no UI and no framework. `ServerClient`, `Lobby`, `Room` (state, events and the session), `Connection`
  (a WebSocket that reconnects), identity (`typedName`), text stores and the room's core (`RoomCore`).
- `lobbykit/direct`: direct games. `BrowserHost` keeps the room in its creator's browser; the friend reaches it through `GuestLine`.
  Invite codes, the games a browser keeps (`DirectGames`) and Trystero over Nostr behind `PeerNetwork` (`trysteroNetwork`) are here too.
- `lobbykit/server`: the Worker's handler and the two Durable Object classes a game's Worker re-exports (`multiplayerServer`).
- `lobbykit/ui`: optional default screens as Web Components, `<lk-lobby>`, `<lk-room>` and `<lk-invite>`.
- `lobbykit/testing`: an in-memory meeting place and room, a fake WebSocket and a timer driven by hand.
- `dist/browser/lobbykit.js` and `dist/browser/lobbykit-ui.js`: bundled ES modules for a page with no build step.

Trystero is loaded only when a direct game starts, so a game that plays only through the server never fetches it.

## A game through the server

The Worker:

```ts
import { multiplayerServer } from "lobbykit/server";

const server = multiplayerServer<Env>({
    games: { mygame: { rules: { seats: 2 } } },
    lobbies: env => env.LOBBY,
    rooms: env => env.ROOM,
});

export class Lobby extends server.Lobby {}
export class Room extends server.Room {}
export default { fetch: async (request: Request, env: Env) => await server.fetch(request, env) ?? env.ASSETS.fetch(request) };
```

`wrangler.jsonc` binds `LOBBY` and `ROOM` to the classes `Lobby` and `Room` (both `new_sqlite_classes`) and sets `IDENTITY`. With
`"name"`, a player is the name the page types; with `"access"`, the email Cloudflare Access signed in, with `ACCESS_TEAM_DOMAIN` and
`ACCESS_AUD`. `ADMIN_EMAILS` names the admins. The server's routes are:

| Route | What it does |
| --- | --- |
| `GET`/`PUT /api/me` | Who you are, and the name you play under. |
| `POST /api/games {build, game?}` | Creates a room with you in its first seat. |
| `GET /api/lobby?game=` | WebSocket: the rooms listed, as they change. |
| `GET /api/rooms/:id?build=…&join=1` / `&watch=1` | WebSocket: a room. |
| `GET /api/turn` | Short-lived TURN credentials, where the Worker holds a key. |
| `GET /api/admin/games`, `POST /api/admin/games/:id/close` | For admins only. |

The game's own routes go in `routes`. Each game has its own rooms and lobby, and players are rate-limited (`limits`).

A room set up on one `build` asks a table on another to update. The build is the game's id plus its protocol version, or whatever the
game counts as "the same version". A game's records are hooks, not lobbykit's: `ended(room, log, env)` keeps them,
`live(room, log, connected)` shows a game in the admin's view while it is played, and `endedList(env, search)` lists the games that ended.

The page:

```ts
import { browserSockets, Lobby, realTime, Room, ServerClient, typedName, browserTexts, tabTexts } from "lobbykit";

const identity = typedName({ key: "mygame.name", given: new URLSearchParams(location.search).get("devUser"), tab: tabTexts(), browser: browserTexts() });
const server = new ServerClient({ origin: location.origin, game: "mygame", fetch: (...call) => fetch(...call), sockets: browserSockets, timer: realTime, identity });
const lobby = new Lobby(server);
lobby.subscribe(() => draw(lobby));
await lobby.start();

const id = await lobby.createRoom("mygame@1");
const room = new Room((heard, opened) => server.room(id!, "seat", "mygame@1", heard, opened), id!);
room.onRoom(view => { if (view.status === "playing") play(room.session); });
room.enter();
room.choose({ colour: "red" });
room.ready();
```

## A direct game

```ts
import { BrowserHost, DirectGames, freshCode, freshKey, GuestLine, inviteLink, trysteroNetwork } from "lobbykit/direct";

const network = trysteroNetwork({ appId: "mygame/direct", iceServers: await server.iceServers() ?? undefined });
const games = new DirectGames(browserTexts(), Date.now, "mygame.direct.");

// The creator: the room lives in their browser.
const game = BrowserHost.newGame(rules, freshCode(), "Anna", freshKey(), "mygame@1");
games.keep(game);
const host = new BrowserHost(game, network, games, rules);
const room = new Room(host.door, game.code);
room.enter();
host.start();
share(inviteLink(location.href, game.code));

// The friend: by the code.
const theirs = new Room((heard, opened) => new GuestLine(code, { t: "hello", name: "Ben", key: freshKey(), build: "mygame@1", join: true }, network, realTime, heard, opened), code);
theirs.enter();
```

The browsers are introduced over public Nostr relays, encrypted with a key drawn from the code, and then talk on WebRTC data channels; no
game data touches a relay. The unreliable lane is a data channel of lobbykit's own on Trystero's peer connection (`negotiated`, unordered,
no retransmits). `unreliable: false` opens none, and then everything goes on the reliable lane.

When the creator's browser goes, the game waits for it; when the creator leaves for good, the game ends. A room's host is a field of the
session (`host`), not a constant, so moving the host to another seat (host migration) can be added later without changing the API.

**TURN** is optional and off by default. Two browsers that are both behind strict networks need a relay. If the Worker holds
`TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (a Cloudflare Realtime TURN key, kept as secrets), `/api/turn` mints credentials that last a few
hours. The page passes them on as `iceServers`. The key itself never reaches the page.

### Games on the same network

A friend on the same network can pick the game from a list instead of typing its code:

```ts
import { Nearby, trysteroNetwork } from "lobbykit/direct";

const nearby = new Nearby(trysteroNetwork({ appId: "mygame/direct", unreliable: false }));
nearby.start();

// The creator, if they choose: their game, told while it has a free seat.
room.onRoom(view => nearby.announce(view.status === "open" && view.seats.includes(null) ? { code: game.code, host: "Anna" } : null));

// The friend: nearby.games, or listed by <lk-invite> above its field for a code. A click there is told as `lk-join-code`, as a code typed is.
invite.nearby = nearby;
```

A page cannot see its local network: it has no broadcast and no mDNS, and the browser hides its local addresses. So "the same network"
means seen from the same public address. Each browser asks public STUN servers how it is seen (`publicAddresses`). The browsers behind
one router share its IPv4 address. Under IPv6 they share their network's first 64 bits. The browsers that share an address meet at a
meeting named after it (`neighbourhoodOf`), on the same relays as direct games, and the creator's browser tells the others its game there.

That is not the same as one room. On a mobile network or a campus, strangers can share an address too, and the code goes with the game,
so anybody seen from that address can join it. Announcing is the creator's choice. It still needs the internet, for the STUN servers and
the relays. Where STUN is blocked, nothing is listed (`trouble`: `"noAddress"`) and the code is typed as before.

## Rules

A room's rules (`RoomRules`) are a value: how many `seats` it has, the steps of the game's own between Ready and playing (`phases`), how a
choice is read (`choice`), what getting Ready carries (`ready`), what to do once all are Ready (`allReady`) and with each message of the
game's own (`heard`), the fields of the game's own shown for a seat, a room and a listing, and whether players' messages are relayed
(`relay`). The rules are written once and run wherever the room is kept: the Durable Object, the creator's browser, or memory in tests.
A lockstep game's commit-reveal seed and answer log are rules of this kind, for example.

## The session

```ts
session.you;        // the seat played here, or null when watching
session.host;       // the host's seat (0)
session.transport.send({ t: "input", keys }, { lane: "unreliable" });
session.transport.send({ t: "died", who: 2 });        // reliable, to everybody else
session.transport.send({ t: "welcome" }, { to: 1 });  // to one seat
session.transport.onMessage((message, from) => { /* from: a seat, or "room" */ });
session.transport.unreliable;  // false over the server's WebSocket: the unreliable lane goes reliably there
```

## The default screens

```html
<script type="module">
  import { Lobby, ServerClient /* … */ } from "./vendor/lobbykit/lobbykit.js";
  import { defineScreens } from "./vendor/lobbykit/lobbykit-ui.js";
  defineScreens();
  const screen = document.querySelector("lk-lobby");
  screen.lobby = lobby;
  screen.build = "mygame@1";
  screen.texts = { create: "Utwórz grę", join: host => `Dołącz do gry ${host}` };
  screen.addEventListener("lk-enter", event => enter(event.detail.id, event.detail.entering));
</script>
<lk-lobby></lk-lobby>
```

Each screen is styled by CSS variables (`--lk-font`, `--lk-text`, `--lk-muted`, `--lk-surface`, `--lk-border`, `--lk-accent`,
`--lk-accent-text`, `--lk-danger`, `--lk-radius` and `--lk-gap`) and by its parts (`::part(button)` and others). Every word a screen shows
can be replaced through its `texts`.

- `<lk-room>` has a `choice` slot for the game's picker and an `invite` slot. Ready calls `room.ready()` unless the page prevents `lk-ready`.
- `<lk-invite>` shows a code and a link, or reads a code that is typed in (`lk-join-code`).

To copy the bundles to a page with no build step, use `node_modules/lobbykit/dist/browser/` (all of it, its `chunks/` folder included).

## Tests

```powershell
npm ci
npm run check
```

This type-checks the browser side and the server side separately (their runtimes' types clash) and runs the tests:

- the room's core, in memory;
- direct games, browsers meeting in memory with both lanes and a lossy unreliable lane;
- codes and names;
- the screens, in jsdom;
- the server in Cloudflare's own runtime, with a stand-in game: two games kept apart, rate limits, the admin's view and TURN minting;
- the release's version script (`scripts/ci/`).

npm 11.5 crashes resolving vitest's optional peers; `.npmrc` sets `legacy-peer-deps` until it is fixed.

CI (`.github/workflows/ci.yml`) runs the same check on every pull request and every push to `main`, then builds and packs the package.
What passes on `main` goes to the branch `live` (below).

## Releasing

There are two branches. Work goes into `main`; `live` holds what has passed CI on `main`, and is what gets released. Every move of `live`
releases what changed of what lobbykit ships, and nothing is done by hand.

- **`live`.** When CI passes on a push to `main`, its last job moves `live` to that commit: forwards only, never by force (the first run
  makes the branch). If `live` holds commits that `main` doesn't, it fails and says so: bring them into `main`, or move `live` back by hand.
  Nothing else should push to `live`; a rule that only GitHub Actions may push to it, and never by force, keeps it so.
- **When.** The end of CI's run on `main` starts `release.yml` (by hand: Actions → Release → Run workflow, on `live`). It releases what
  `live` holds, once CI has passed on it, if anything shipped changed since the last
  release (`scripts/ci/versions.mjs`): the sources, the build's scripts and configuration, `package.json` and its lock file, this README,
  the licence or `version.txt`. A change to the tests, CI or the type-checking alone releases nothing.
- **As which version.** The two numbers in `version.txt` and the next patch after the last release: `0.1` gives 0.1.1, then 0.1.2, and so on.
  A change that breaks lobbykit's users raises those numbers in the same commit (`0.1` to `0.2` before 1.0, `1.4` to `2.0` after), and is
  released as `0.2.0`. The repository's `package.json` says 0.0.0; the release sets the version for its build alone.
- **How.** The release tags the commit `v1.2.3` before anything is published, so a version is never two commits, then builds the package and
  publishes it with provenance. A failed job can be run again on its own; a version npm has already is skipped. Tags `v…` are the release's
  to make: one pushed by hand would count as a release.
- **Publishing is trusted.** npm takes GitHub's word for the repository and the workflow, so CI holds no npm token. Set up once on
  npmjs.com, in the package's Settings:
  1. Trusted publishing → GitHub Actions: organization or user `michaltalaga`, repository `lobbykit`, workflow filename `release.yml`,
     environment name empty, and `npm publish` ticked among the allowed actions (without it a trusted publisher may only
     `npm stage publish`). A new trusted publisher expires unless it publishes within 2 days.
  2. Once a release has gone through: Publishing access → Require two-factor authentication and disallow tokens.

## Licence

MIT.
