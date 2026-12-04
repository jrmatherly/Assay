import { clientIp } from "../client-ip";
import { applyRateLimit } from "../rate-limit";

function request(headers: Record<string, string>): Request {
  return new Request("http://localhost:8443/api/jobs/search", { headers });
}

describe("clientIp", () => {
  const original = process.env.CLIENT_IP_HEADER;

  afterEach(() => {
    if (original === undefined) delete process.env.CLIENT_IP_HEADER;
    else process.env.CLIENT_IP_HEADER = original;
  });

  describe("with CLIENT_IP_HEADER set", () => {
    beforeEach(() => {
      process.env.CLIENT_IP_HEADER = "cf-connecting-ip";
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
    });

    it("keys on the first X-Forwarded-For entry, as before", () => {
      expect(clientIp(request({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": " 6.6.6.6 , 10.0.0.9" }))).toBe("6.6.6.6");
    });

    it("returns unknown without X-Forwarded-For", () => {
      expect(clientIp(request({}))).toBe("unknown");
    });
  });
});
