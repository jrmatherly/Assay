const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** True when the URL parses and its host is this machine. */
export function isLocalDatabase(url: string | undefined): boolean {
  if (!URL.canParse(url ?? "")) return false;
  return LOCAL_HOSTS.has(new URL(url!).hostname);
}

/** Throws unless the URL's host is `localhost` or `127.0.0.1`: admin E2E code writes roles. */
export function assertLocalDatabase(url: string | undefined): void {
  if (!isLocalDatabase(url)) throw new Error("Admin E2E setup writes only to a database on localhost or 127.0.0.1");
}
