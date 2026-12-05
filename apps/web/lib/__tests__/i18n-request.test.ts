import es from "../../messages/es.json";

const mockCookies = jest.fn();

jest.mock("next-intl/server", () => ({ getRequestConfig: (f: unknown) => f }));
jest.mock("next-intl", () => ({ hasLocale: (list: readonly string[], v: unknown) => list.includes(v as string) }));
jest.mock("next/headers", () => ({ cookies: () => mockCookies() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const getConfig = require("../../i18n/request").default as (params: { locale?: string }) => Promise<{ locale: string; messages: unknown }>;

const cookie = (value?: string) =>
  mockCookies.mockResolvedValue({ get: (name: string) => (name === "NEXT_LOCALE" && value ? { value } : undefined) });

const run = (locale?: string) => getConfig({ locale });

describe("i18n request config", () => {
  beforeEach(() => mockCookies.mockReset());

  it("uses a valid NEXT_LOCALE cookie", async () => {
    cookie("es");
    const config = await run();
    expect(config.locale).toBe("es");
    expect(config.messages).toEqual(es);
  });

  it("falls back to English for an unknown cookie", async () => {
    cookie("xx");
    expect((await run()).locale).toBe("en");
  });

  it("falls back to English when cookies() throws", async () => {
    mockCookies.mockRejectedValue(new Error("no request scope"));
    expect((await run()).locale).toBe("en");
  });

  it("prefers an explicit locale over the cookie", async () => {
    cookie("en");
    expect((await run("es")).locale).toBe("es");
  });
});
