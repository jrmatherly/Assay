/**
 * How a request's client address is chosen, shared by better-auth (index.ts) and the app's own
 * public rate limits (apps/web/lib/client-ip.ts) so both key on the same address. The rules are in
 * docs/internal/RATE_LIMITING.md.
 */
import { findInvalidTrustedProxies, getIPFromHeader } from "@better-auth/core/utils/ip";

type Env = Record<string, string | undefined>;

/** better-auth's `advanced.ipAddress` options. */
export type IpAddressOptions = { ipAddressHeaders: string[]; trustedProxies?: string[] };

/** CLIENT_IP_TRUSTED_PROXIES: the addresses or CIDR ranges of the proxies that append to X-Forwarded-For. */
export function getTrustedProxies(env: Env = process.env): string[] {
  return (env.CLIENT_IP_TRUSTED_PROXIES ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
}

/** The CLIENT_IP_TRUSTED_PROXIES entries that are not an IP address or CIDR range. better-auth only warns and skips them. */
export function getInvalidTrustedProxies(env: Env = process.env): string[] {
  return findInvalidTrustedProxies(getTrustedProxies(env));
}

/**
 * better-auth's `advanced.ipAddress` from CLIENT_IP_HEADER and CLIENT_IP_TRUSTED_PROXIES, or
 * undefined to keep its default (a single-entry X-Forwarded-For only).
 */
export function getIpAddressOptions(env: Env = process.env): IpAddressOptions | undefined {
  const header = env.CLIENT_IP_HEADER?.trim();
  const trustedProxies = getTrustedProxies(env);
  if (trustedProxies.length === 0) return header ? { ipAddressHeaders: [header] } : undefined;
  return { ipAddressHeaders: [...(header ? [header] : []), "x-forwarded-for"], trustedProxies };
}

/**
 * The address better-auth's getIP resolves under these options: the first header that yields one,
 * each walked right to left past the trusted proxies. Null where getIP falls back to its shared
 * bucket (localhost in development and test). getIP also passes `ipv6Subnet`; Assay never sets it, so
 * add it here too if it is ever set, or the two limiters key IPv6 clients differently.
 */
export function resolveClientIp(headers: Headers, { ipAddressHeaders, trustedProxies }: IpAddressOptions): string | null {
  for (const name of ipAddressHeaders) {
    const value = headers.get(name);
    const ip = value === null ? null : getIPFromHeader(value, { trustedProxies });
    if (ip) return ip;
  }
  return null;
}
