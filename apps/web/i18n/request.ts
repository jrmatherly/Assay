import { getRequestConfig } from "next-intl/server";
import { hasLocale } from "next-intl";
import { cookies } from "next/headers";
import { locales, defaultLocale } from "./config";

export default getRequestConfig(async ({ locale: explicit }) => {
  // No locale routing: the NEXT_LOCALE cookie set by the LanguageSwitcher
  // picks the language unless a caller passes one explicitly.
  const requested = explicit ?? (await cookieLocale());
  const locale = hasLocale(locales, requested) ? requested : defaultLocale;

  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});

async function cookieLocale(): Promise<string | undefined> {
  try {
    return (await cookies()).get("NEXT_LOCALE")?.value;
  } catch {
    // cookies() may not be available in all contexts (e.g. build time)
    return undefined;
  }
}
