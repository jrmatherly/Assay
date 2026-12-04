import { supabaseConnectSources } from "../supabase-hosts";

const sources: [string | undefined, string[]][] = [
  [undefined, []],
  ["", []],
  ["   ", []],
  ["not a url", []],
  ["https://abc.supabase.co", []],
  ["https://sb.example.com", ["https://sb.example.com", "wss://sb.example.com"]],
  ["https://sb.example.com/", ["https://sb.example.com", "wss://sb.example.com"]],
  ["https://sb.example.com/storage/v1", ["https://sb.example.com", "wss://sb.example.com"]],
  ["http://127.0.0.1:54321", ["http://127.0.0.1:54321", "ws://127.0.0.1:54321"]],
  ["https://sb.example.com; script-src *", []],
  ["https://sb.example.com evil.example", []],
  ["javascript:alert(1)", []],
  ["https://*.example.com", []],
  ["https://*", []],
  ["https://user:secret@sb.example.com", ["https://sb.example.com", "wss://sb.example.com"]],
  ["ftp://sb.example.com", []],
];

describe("supabaseConnectSources", () => {
  it.each(sources)("%p adds %p", (url, expected) => {
    expect(supabaseConnectSources(url)).toEqual(expected);
  });

  it("never returns a source that could break out of the directive", () => {
    for (const [url] of sources) {
      for (const source of supabaseConnectSources(url)) {
        expect(source).not.toMatch(/[\s;,]/);
      }
    }
  });
});
