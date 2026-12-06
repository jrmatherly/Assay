/**
 * The "Connect with Google" button follows the server's Gmail OAuth settings at request time.
 * It was gated by a build-time NEXT_PUBLIC flag, which the published image builds empty, so a
 * server with the client id and secret set never showed it.
 */
import { createElement } from "react";

// lucide-react ships ESM that Jest cannot require; the icons do not matter here.
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { InboxConnect } from "../../components/inbox/inbox-connect";
import InboxPage, { dynamic } from "../../app/(dashboard)/inbox/page";

const ENV = ["GMAIL_INBOX_CLIENT_ID", "GMAIL_INBOX_CLIENT_SECRET"] as const;
const saved = ENV.map((k) => process.env[k]);
afterEach(() => ENV.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i]))));

function render(gmailOAuth: boolean): string {
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() }, createElement(InboxConnect, { gmailOAuth, onConnected: () => {} })),
  );
}

describe("Gmail one-click connect", () => {
  it("shows the button only when the server has Gmail OAuth set up", () => {
    expect(render(true)).toContain("Connect with Google");
    expect(render(false)).not.toContain("Connect with Google");
    expect(render(false)).toContain("Email address");
  });

  it("the inbox page passes the server's settings, read per request", () => {
    expect(dynamic).toBe("force-dynamic");
    process.env.GMAIL_INBOX_CLIENT_ID = "id";
    process.env.GMAIL_INBOX_CLIENT_SECRET = "secret";
    expect(InboxPage().props.gmailOAuth).toBe(true);
    delete process.env.GMAIL_INBOX_CLIENT_SECRET;
    expect(InboxPage().props.gmailOAuth).toBe(false);
  });
});
