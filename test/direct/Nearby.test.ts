import { describe, expect, it } from "vitest";
import { Nearby } from "../../src/direct/Nearby.ts";
import { idle, MeetingPlace } from "../../src/testing/index.ts";

const CODE = "K7QM-2XP9";
const HOME = "203.0.113.7";

/** Lets every message on its way arrive, until the browsers have nothing more to say. */
async function settle(): Promise<void> {
    for (let pass = 0; pass < 20; pass++) await idle();
}

/** A browser seen from `addresses`, gone to the browsers nearby. */
function aBrowserAt(place: MeetingPlace, ...addresses: readonly string[]): Nearby {
    const nearby = new Nearby(place.network, async () => addresses);
    nearby.start();
    return nearby;
}

describe("The games nearby", () => {
    it("lists the game a browser seen from the same address tells, and not one seen from another", async () => {
        const place = new MeetingPlace();
        const anna = aBrowserAt(place, HOME);
        anna.announce({ code: CODE, host: "Anna" });
        const ben = aBrowserAt(place, HOME);
        const carl = aBrowserAt(place, "198.51.100.1");
        await settle();
        expect(ben.games).toEqual([{ code: CODE, host: "Anna" }]);
        expect(carl.games).toEqual([]);
        expect(place.at(`nearby/${HOME}`)).toHaveLength(2);
    });

    it("tells a game announced once the browsers have met, and tells it anew when it changes", async () => {
        const place = new MeetingPlace();
        const anna = aBrowserAt(place, HOME);
        const ben = aBrowserAt(place, HOME);
        await settle();
        anna.announce({ code: CODE, host: "Anna" });
        await settle();
        expect(ben.games).toEqual([{ code: CODE, host: "Anna" }]);
        anna.announce({ code: CODE, host: "Anna", map: "harbour" });
        await settle();
        expect(ben.games).toEqual([{ code: CODE, host: "Anna", map: "harbour" }]);
    });

    it("no longer lists a game its creator withdraws, nor one whose browser leaves", async () => {
        const place = new MeetingPlace();
        const anna = aBrowserAt(place, HOME);
        anna.announce({ code: CODE, host: "Anna" });
        const ben = aBrowserAt(place, HOME);
        await settle();
        anna.announce(null);
        await settle();
        expect(ben.games).toEqual([]);
        anna.announce({ code: CODE, host: "Anna" });
        await settle();
        expect(ben.games).toHaveLength(1);
        anna.stop();
        await settle();
        expect(ben.games).toEqual([]);
    });

    it("lists a game once, though its browser is met both by IPv4 and by its IPv6 network", async () => {
        const place = new MeetingPlace();
        const anna = aBrowserAt(place, HOME, "2001:db8:1:2:aaaa:bbbb:cccc:dddd");
        anna.announce({ code: CODE, host: "Anna" });
        const ben = aBrowserAt(place, "2001:0db8:0001:0002::5", HOME);
        const onlyByIPv6 = aBrowserAt(place, "2001:db8:1:2::9");
        await settle();
        expect(ben.games).toEqual([{ code: CODE, host: "Anna" }]);
        expect(onlyByIPv6.games).toEqual([{ code: CODE, host: "Anna" }]);
    });

    it("says it cannot tell where it is when no address is found, and goes nowhere", async () => {
        const place = new MeetingPlace();
        const lost = aBrowserAt(place);
        const failed = new Nearby(place.network, async () => { throw new Error("no STUN"); });
        failed.start();
        await settle();
        expect(lost.trouble).toBe("noAddress");
        expect(failed.trouble).toBe("noAddress");
    });

    it("says when the meeting place is out of reach, and no longer once it can be reached", async () => {
        const place = new MeetingPlace();
        place.outOfReach = true;
        const ben = aBrowserAt(place, HOME);
        await settle();
        expect(ben.trouble).toBe("noMeetingPlace");
        place.reach();
        expect(ben.trouble).toBeNull();
    });

    it("takes no game that is none, and cuts a name that is too long", async () => {
        const place = new MeetingPlace();
        const ben = aBrowserAt(place, HOME);
        await settle();
        const said: unknown[] = [];
        const stranger = place.network(`nearby/${HOME}`, { met: peer => said.push(peer), parted: () => {}, heard: () => {}, trouble: () => {}, reachable: () => {} });
        await settle();
        const benThere = said[0] as string;
        stranger.say(benThere, { t: "nearby", game: { code: "not a code", host: "Mallory" } });
        stranger.say(benThere, { t: "nearby", game: { code: CODE } });
        stranger.say(benThere, { t: "something else" });
        await settle();
        expect(ben.games).toEqual([]);
        stranger.say(benThere, { t: "nearby", game: { code: "k7qm 2xp9", host: `  ${"M".repeat(40)}` } });
        await settle();
        expect(ben.games).toEqual([{ code: CODE, host: "M".repeat(24) }]);
    });

    it("forgets what it was told once stopped, and lists the games again once started again", async () => {
        const place = new MeetingPlace();
        const anna = aBrowserAt(place, HOME);
        anna.announce({ code: CODE, host: "Anna" });
        const ben = aBrowserAt(place, HOME);
        await settle();
        ben.stop();
        expect(ben.games).toEqual([]);
        expect(place.at(`nearby/${HOME}`)).toHaveLength(1);
        ben.start();
        await settle();
        expect(ben.games).toEqual([{ code: CODE, host: "Anna" }]);
    });

    it("goes nowhere when stopped before it found where it is", async () => {
        const place = new MeetingPlace();
        let found: (addresses: readonly string[]) => void = () => {};
        const ben = new Nearby(place.network, () => new Promise(resolve => { found = resolve; }));
        ben.start();
        ben.stop();
        found([HOME]);
        await settle();
        expect(place.at(`nearby/${HOME}`)).toEqual([]);
    });
});
