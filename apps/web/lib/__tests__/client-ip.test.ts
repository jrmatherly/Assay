import { clientIp } from "../client-ip";
import { applyRateLimit } from "../rate-limit";

function request(headers: Record<string, string>): Request {
  return new Request("http://localhost:8443/api/jobs/search", { headers });
}

describe("clientIp", () => {
  const original = { header: process.env.CLIENT_IP_HEADER, proxies: process.env.CLIENT_IP_TRUSTED_PROXIES };

  afterEach(() => {
    if (original.header === undefined) delete process.env.CLIENT_IP_HEADER;
    else process.env.CLIENT_IP_HEADER = original.header;
    if (original.proxies === undefined) delete process.env.CLIENT_IP_TRUSTED_PROXIES;
    else process.env.CLIENT_IP_TRUSTED_PROXIES = original.proxies;
  });

  // The same chains packages/auth/src/auth-options.test.ts sends to better-auth's getIP.
  describe("with CLIENT_IP_TRUSTED_PROXIES set", () => {
    beforeEach(() => {
      delete process.env.CLIENT_IP_HEADER;
      process.env.CLIENT_IP_TRUSTED_PROXIES = "10.42.0.0/16, 2001:db8:42::/48";
    });

    it.each([
      ["a LAN client behind the gateway", "client-sent, 192.168.1.5", "192.168.1.5"],
      ["a public client behind two proxies", "forged, 203.0.113.9, 10.42.3.4", "203.0.113.9"],
      ["an IPv6 client, kept to its /64 as better-auth does", "2001:db8:1:2::9, 10.42.3.4", "2001:0db8:0001:0002:0000:0000:0000:0000"],
      ["an IPv4-mapped IPv6 client", "::ffff:203.0.113.9, 10.42.3.4", "203.0.113.9"],
      ["a client behind an IPv6 proxy", "203.0.113.9, 2001:db8:42::7", "203.0.113.9"],
    ])("keys %s on the rightmost untrusted entry", (_case, forwardedFor, expected) => {
      expect(clientIp(request({ "x-forwarded-for": forwardedFor }))).toBe(expected);
    });

    it.each([
      ["every entry is a trusted proxy", "10.42.1.1, 10.42.3.4"],
      ["the walk meets an entry that is not an address", "203.0.113.9, garbage, 10.42.3.4"],
      ["the walk meets an address with a port", "203.0.113.9:443, 10.42.3.4"],
    ])("returns unknown when %s", (_case, forwardedFor) => {
      expect(clientIp(request({ "x-forwarded-for": forwardedFor }))).toBe("unknown");
    });

    it("returns unknown without X-Forwarded-For, as an in-cluster caller sends", () => {
      expect(clientIp(request({}))).toBe("unknown");
    });

    it("ignores a client-sent cf-connecting-ip when CLIENT_IP_HEADER is unset", () => {
      const req = request({ "cf-connecting-ip": "6.6.6.6", "x-forwarded-for": "192.168.1.5" });
      expect(clientIp(req)).toBe("192.168.1.5");
    });

    it("refuses the 21st public request from one client whatever it puts in X-Forwarded-For", () => {
      const statuses: number[] = [];
      for (let i = 0; i < 21; i++) {
        const req = request({ "x-forwarded-for": `192.0.2.${i}, 198.51.100.77, 10.42.0.3` });
        statuses.push(applyRateLimit(clientIp(req), "public")?.status ?? 200);
      }
      expect(statuses.slice(0, 20)).toEqual(Array(20).fill(200));
      expect(statuses[20]).toBe(429);
    });

    describe("and CLIENT_IP_HEADER set", () => {
      beforeEach(() => {
        process.env.CLIENT_IP_HEADER = "cf-connecting-ip";
      });

      it("reads the header first", () => {
        const req = request({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1, 10.42.3.4" });
        expect(clientIp(req)).toBe("203.0.113.7");
      });

      it("walks X-Forwarded-For when the header is absent or names a trusted proxy", () => {
        const xff = { "x-forwarded-for": "198.51.100.1, 10.42.3.4" };
        expect(clientIp(request(xff))).toBe("198.51.100.1");
        expect(clientIp(request({ ...xff, "cf-connecting-ip": "10.42.9.9" }))).toBe("198.51.100.1");
      });
    });
  });

  describe("with CLIENT_IP_HEADER set", () => {
    beforeEach(() => {
      process.env.CLIENT_IP_HEADER = "cf-connecting-ip";
      delete process.env.CLIENT_IP_TRUSTED_PROXIES;
    });

    it("keys on the trusted header and ignores X-Forwarded-For", () => {
      const a = clientIp(request({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1, 10.0.0.1" }));
      const b = clientIp(request({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "2.2.2.2, 10.0.0.1" }));
      expect(a).toBe("203.0.113.7");
      expect(b).toBe(a);
    });

    it("refuses the 21st public request even when X-Forwarded-For changes every time", () => {
      const statuses: number[] = [];
      for (let i = 0; i < 21; i++) {
        const req = request({ "cf-connecting-ip": "198.51.100.21", "x-forwarded-for": `192.0.2.${i}, 10.0.0.1` });
        statuses.push(applyRateLimit(clientIp(req), "public")?.status ?? 200);
      }
      expect(statuses.slice(0, 20)).toEqual(Array(20).fill(200));
      expect(statuses[20]).toBe(429);
    });

    it("falls back to the rightmost X-Forwarded-For entry when the header is absent", () => {
      expect(clientIp(request({ "x-forwarded-for": "6.6.6.6, 10.0.0.9" }))).toBe("10.0.0.9");
    });

    it("returns unknown when neither header is present", () => {
      expect(clientIp(request({}))).toBe("unknown");
    });

    // better-auth's getIP refuses the same values, so the two limiters agree on the bucket.
    it.each(["1.1.1.1, 2.2.2.2", "203.0.113.7:443", "not-an-address"])(
      "falls back when the trusted header is not one IP address (%s)",
      (value) => {
        expect(clientIp(request({ "cf-connecting-ip": value, "x-forwarded-for": "6.6.6.6, 10.0.0.9" }))).toBe("10.0.0.9");
      },
    );

    it("accepts an IPv6 address", () => {
      expect(clientIp(request({ "cf-connecting-ip": "2001:db8::1" }))).toBe("2001:db8::1");
    });
  });

  describe("with CLIENT_IP_HEADER unset", () => {
    beforeEach(() => {
      delete process.env.CLIENT_IP_HEADER;
      delete process.env.CLIENT_IP_TRUSTED_PROXIES;
    });

    it("keys on the first X-Forwarded-For entry, as before", () => {
      expect(clientIp(request({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": " 6.6.6.6 , 10.0.0.9" }))).toBe("6.6.6.6");
    });

    it("returns unknown without X-Forwarded-For", () => {
      expect(clientIp(request({}))).toBe("unknown");
    });
  });
});
