import { describe, expect, it } from "vitest";
import { neighbourhoodOf, publicAddresses, reflexiveAddress } from "../../src/direct/publicAddresses.ts";

describe("A neighbourhood", () => {
    it("is an IPv4 address as it is", () => {
        expect(neighbourhoodOf("203.0.113.7")).toBe("nearby/203.0.113.7");
        expect(neighbourhoodOf("::ffff:203.0.113.7")).toBe("nearby/203.0.113.7");
        expect(neighbourhoodOf("203.000.113.007")).toBe("nearby/203.0.113.7");
    });

    it("is an IPv6 address's first 64 bits, however it is written", () => {
        expect(neighbourhoodOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("nearby/2001:db8:1:2::/64");
        expect(neighbourhoodOf("2001:0DB8:0001:0002::5")).toBe("nearby/2001:db8:1:2::/64");
        expect(neighbourhoodOf("[2001:db8::1]")).toBe("nearby/2001:db8:0:0::/64");
        expect(neighbourhoodOf("::1")).toBe("nearby/0:0:0:0::/64");
    });

    it("is none for what is no address", () => {
        for (const address of ["", "256.1.1.1", "1.2.3", "host.local", "2001:db8::1::2", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "fe80::1%eth0", "12345::1"]) {
            expect(neighbourhoodOf(address)).toBeNull();
        }
    });
});

describe("A browser's public address", () => {
    it("is read from the candidates a STUN server answers, and from no other", () => {
        expect(reflexiveAddress("candidate:3098175849 1 udp 1686052607 203.0.113.7 61665 typ srflx raddr 0.0.0.0 rport 0 generation 0 ufrag aB3d network-id 1")).toBe("203.0.113.7");
        expect(reflexiveAddress("candidate:1 1 udp 2122260223 9b36eaac-bb2e-49bb-bb78-21c41c499900.local 54400 typ host generation 0")).toBeNull();
        expect(reflexiveAddress("candidate:2 1 udp 41885439 198.51.100.4 3478 typ relay raddr 203.0.113.7 rport 61665")).toBeNull();
        expect(reflexiveAddress("")).toBeNull();
    });

    it("is what the STUN servers answered, each once, and the connection asked is closed", async () => {
        const made: FakeConnection[] = [];
        class FakeConnection {
            onicecandidate: ((event: { candidate: { candidate: string } | null }) => void) | null = null;
            onicegatheringstatechange: (() => void) | null = null;
            iceGatheringState = "new";
            closed = false;
            constructor(readonly configuration: RTCConfiguration) { made.push(this); }
            createDataChannel(): void {}
            async createOffer(): Promise<object> { return {}; }
            async setLocalDescription(): Promise<void> {
                const candidate = (text: string) => this.onicecandidate?.({ candidate: { candidate: text } });
                candidate("candidate:1 1 udp 2122260223 9b36eaac.local 54400 typ host");
                candidate("candidate:2 1 udp 1686052607 203.0.113.7 61665 typ srflx raddr 0.0.0.0 rport 0");
                candidate("candidate:3 1 udp 1686052607 203.0.113.7 61666 typ srflx raddr 0.0.0.0 rport 0");
                candidate("candidate:4 1 udp 1686052351 2001:db8:1:2::5 61667 typ srflx raddr :: rport 0");
                candidate("");
                this.onicecandidate?.({ candidate: null });
            }
            close(): void { this.closed = true; }
        }
        const addresses = await publicAddresses({ peerConnection: FakeConnection as unknown as typeof RTCPeerConnection, stunServers: ["stun:stun.example:3478"] });
        expect(addresses).toEqual(["203.0.113.7", "2001:db8:1:2::5"]);
        expect(made[0]!.configuration.iceServers).toEqual([{ urls: ["stun:stun.example:3478"] }]);
        expect(made[0]!.closed).toBe(true);
    });

    it("is none where the page has no WebRTC, or the STUN servers do not answer in time", async () => {
        expect(await publicAddresses({ peerConnection: undefined })).toEqual([]);
        class Silent {
            onicecandidate = null;
            onicegatheringstatechange = null;
            iceGatheringState = "gathering";
            closed = false;
            createDataChannel(): void {}
            async createOffer(): Promise<object> { return {}; }
            async setLocalDescription(): Promise<void> {}
            close(): void { this.closed = true; }
        }
        expect(await publicAddresses({ peerConnection: Silent as unknown as typeof RTCPeerConnection, wait: 10 })).toEqual([]);
    });
});
