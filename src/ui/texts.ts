/**
 * Every word the default screens say, each replaceable: a screen takes a part of its texts (`texts`) and keeps the rest of these. A text
 * that names somebody or something is a function of it. A game in another language gives them all (HugoGame1's are Polish).
 */
export interface LobbyScreenTexts {
    readonly whoAreYou: string;
    readonly namePlaceholder: string;
    readonly play: string;
    readonly playingAs: (name: string) => string;
    readonly changeName: string;
    readonly create: string;
    readonly finding: string;
    readonly connecting: string;
    readonly retry: string;
    readonly yourGame: string;
    readonly rejoin: string;
    readonly join: (host: string) => string;
    readonly watch: (players: readonly string[]) => string;
    readonly noGames: string;
    readonly settingUp: string;
    readonly playing: string;
}

export interface RoomScreenTexts {
    readonly waitingForPlayer: string;
    readonly you: string;
    readonly ready: string;
    readonly notReady: string;
    readonly choosing: string;
    readonly away: string;
    readonly getReady: string;
    readonly unready: string;
    readonly leave: string;
    readonly watching: string;
    readonly connecting: string;
    readonly update: string;
    readonly reload: string;
    readonly over: string;
    readonly abandoned: (because: string | null) => string;
}

export interface InviteScreenTexts {
    readonly codeLabel: string;
    readonly copyCode: string;
    readonly copyLink: string;
    readonly copied: string;
    readonly enterCode: string;
    readonly codePlaceholder: string;
    readonly join: string;
    readonly notACode: string;
    readonly nearby: string;
    readonly lookingNearby: string;
    readonly nearbyGame: (host: string) => string;
}

export const LOBBY_SCREEN_TEXTS: LobbyScreenTexts = {
    whoAreYou: "What name do you play under?",
    namePlaceholder: "Your name",
    play: "Play",
    playingAs: name => `Playing as ${name}`,
    changeName: "Change your name",
    create: "Create a game",
    finding: "Finding the server…",
    connecting: "Connecting to the lobby…",
    retry: "Try again",
    yourGame: "Your game in progress",
    rejoin: "Rejoin",
    join: host => `Join ${host}'s game`,
    watch: players => `Watch ${players.join(" against ")}`,
    noGames: "No games yet: create one, and a friend can join it.",
    settingUp: "Setting up",
    playing: "Being played",
};

export const ROOM_SCREEN_TEXTS: RoomScreenTexts = {
    waitingForPlayer: "Waiting for a player…",
    you: "you",
    ready: "Ready",
    notReady: "Not ready",
    choosing: "Choosing",
    away: "Away",
    getReady: "Ready",
    unready: "Not ready yet",
    leave: "Leave the game",
    watching: "You are watching.",
    connecting: "Connecting…",
    update: "This game was set up on another version: reload the page to update yours.",
    reload: "Reload",
    over: "The game is over.",
    abandoned: because => because === null ? "The game was abandoned." : `The game was abandoned: ${because}.`,
};

export const INVITE_SCREEN_TEXTS: InviteScreenTexts = {
    codeLabel: "Give your friend this code",
    copyCode: "Copy the code",
    copyLink: "Copy the link",
    copied: "Copied",
    enterCode: "The code of a game",
    codePlaceholder: "ABCD-EFGH",
    join: "Join the game",
    notACode: "That is not a game's code.",
    nearby: "Games on your network",
    lookingNearby: "Looking for games on your network…",
    nearbyGame: host => `${host}'s game`,
};
