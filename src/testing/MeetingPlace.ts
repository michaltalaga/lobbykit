import type { Meeting, MeetingHandlers, PeerNetwork } from "../direct/PeerNetwork.ts";
import type { Lane } from "../wire.ts";

interface Member {
    readonly peer: string;
    readonly code: string;
    readonly handlers: MeetingHandlers;
}

/**
 * A meeting place in memory, for the tests: the browsers that come with the same code meet, each told of the others, and what one says
 * to another reaches it in order, as a value sent over the wire — a copy —, even when said just before leaving. Each meeting is a
 * browser of its own, named "peer-1", "peer-2"… in the order they came.
 *
 * What is said reaches its browser after what is under way has run (a microtask) — or, while `holding`, only when the test passes it on
 * (`pass`), so that a game played with no pause can be stopped halfway. With `cannotConnect` the browsers find each other but cannot
 * connect: they are told so instead of meeting. While `outOfReach`, a browser that comes is told that no meeting place can be reached,
 * and meets nobody until the test makes it reachable (`reach`).
 *
 * The unreliable lane is unreliable here only where the test says so (`unreliable`): then what is said on it is dropped while
 * `dropping`, and comes unheld, ahead of what is held.
 */
export class MeetingPlace {
    private readonly members: Member[] = [];
    private readonly held: (() => void)[] = [];
    private count = 0;
    holding = false;
    cannotConnect = false;
    outOfReach = false;
    /** Whether the browsers have an unreliable lane between them: if not, what is said on it goes reliably. */
    unreliable = false;
    /** While the unreliable lane is unreliable: what is said on it is lost. */
    dropping = false;

    readonly network: PeerNetwork = (code, handlers) => {
        const member: Member = { peer: `peer-${++this.count}`, code, handlers };
        const others = this.members.filter(other => other.code === code);
        this.members.push(member);
        const outOfReach = this.outOfReach;
        queueMicrotask(() => {
            if (!this.members.includes(member)) return;
            if (outOfReach) member.handlers.trouble("noMeetingPlace");
            else this.introduce(member, others);
        });
        const meeting: Meeting = {
            say: (peer, message, lane: Lane = "reliable") => {
                const to = this.members.find(other => other.peer === peer && other.code === code);
                if (to === undefined || !this.members.includes(member) || this.cannotConnect) return;
                const copy: unknown = JSON.parse(JSON.stringify(message));
                const unreliably = lane === "unreliable" && this.unreliable;
                if (unreliably && this.dropping) return;
                const deliver = () => { if (this.members.includes(to)) to.handlers.heard(member.peer, copy, unreliably ? "unreliable" : "reliable"); };
                if (unreliably) queueMicrotask(deliver);
                else this.send(deliver);
            },
            unreliable: () => this.unreliable,
            leave: () => this.leave(member),
        };
        return meeting;
    };

    /** The browsers at `code` now. */
    at(code: string): readonly string[] {
        return this.members.filter(member => member.code === code).map(member => member.peer);
    }

    /** The meeting place out of reach can be reached now: each browser there is told so, and those with the same code meet. */
    reach(): void {
        this.outOfReach = false;
        const members = [...this.members];
        for (const member of members) member.handlers.reachable();
        members.forEach((member, index) => this.introduce(member, members.slice(0, index).filter(other => other.code === member.code)));
    }

    /** While holding: passes on what has been said so far, in order — what that makes the browsers say waits for the next pass. How many it passed. */
    pass(): number {
        const now = this.held.splice(0);
        for (const deliver of now) deliver();
        return now.length;
    }

    /** `member` meets each of `others` there before it — or, where they cannot connect, both are told so. */
    private introduce(member: Member, others: readonly Member[]): void {
        for (const other of others) {
            if (!this.members.includes(other)) continue;
            if (this.cannotConnect) {
                member.handlers.trouble("cannotConnect");
                other.handlers.trouble("cannotConnect");
                continue;
            }
            member.handlers.met(other.peer);
            other.handlers.met(member.peer);
        }
    }

    private send(deliver: () => void): void {
        if (this.holding) this.held.push(deliver);
        else queueMicrotask(deliver);
    }

    /** A browser leaves: what it said is still on its way, and the others are told it has gone after it. */
    private leave(member: Member): void {
        const index = this.members.indexOf(member);
        if (index < 0) return;
        this.members.splice(index, 1);
        for (const other of this.members) if (other.code === member.code) this.send(() => { if (this.members.includes(other)) other.handlers.parted(member.peer); });
    }
}
