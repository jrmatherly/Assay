import { isIP } from "node:net";

/** The address public rate limits key on; the rules are in docs/internal/RATE_LIMITING.md. */
export function clientIp(req: Request): string {
  const forwardedFor = req.headers.get("x-forwarded-for");
  const header = process.env.CLIENT_IP_HEADER?.trim();
  if (!header) return forwardedFor?.split(",")[0]?.trim() ?? "unknown";

  const trusted = req.headers.get(header)?.trim();
  // One IP address only, as better-auth's getIP requires, so the two limiters agree on the bucket.
  if (trusted && isIP(trusted)) return trusted;
  // The rightmost entry is the peer the nearest proxy saw, which a client cannot choose.
  return forwardedFor?.split(",").at(-1)?.trim() || "unknown";
}
