/** Extra connect-src sources for a Supabase that is not on *.supabase.co. Empty when none is needed. */
export function supabaseConnectSources(url: string | undefined): string[] {
  const text = url?.trim();
  // new URL percent-encodes or accepts these, so reject them before parsing. `*` would add a wildcard source.
  if (!text || /[\s;,*']/.test(text)) return [];
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return [];
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
  if (parsed.hostname.endsWith(".supabase.co")) return [];
  const host = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  const ws = parsed.protocol === "https:" ? "wss:" : "ws:";
  return [`${parsed.protocol}//${host}`, `${ws}//${host}`];
}
