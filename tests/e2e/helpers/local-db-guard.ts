const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
// A test database's name: e2e_local (scripts/e2e-local.sh), hust_test (CI). A localhost tunnel to a real
// database passes the host check, so the name must say test too.
const TEST_DB_NAME = /(?:^|_)(?:test|e2e|local|it)(?:_|$)/i;

/** True when the URL parses, its host is this machine and its database is named as a test one. */
export function isLocalDatabase(url: string | undefined): boolean {
  if (!URL.canParse(url ?? "")) return false;
  const { hostname, pathname } = new URL(url!);
  let name: string;
  try {
    name = decodeURIComponent(pathname.slice(1));
  } catch {
    return false; // a malformed escape: fail closed, never throw from the setup's soft skip
  }
  return LOCAL_HOSTS.has(hostname) && TEST_DB_NAME.test(name);
}

/** Throws unless the URL passes `isLocalDatabase`: admin E2E code writes roles. */
export function assertLocalDatabase(url: string | undefined): void {
  if (!isLocalDatabase(url)) {
    throw new Error("Admin E2E setup writes only to a test database (e2e_local, hust_test) on localhost or 127.0.0.1");
  }
}
