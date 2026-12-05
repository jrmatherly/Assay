import { NextResponse } from "next/server";

/**
 * GET /api/config/maps — public. The Google Maps browser key and Map ID, read per request from the
 * runtime env so neither is baked into the image. The browser key is not a secret (every visitor's
 * browser loads it); Google's HTTP-referrer and API restrictions protect it. The server geocoding
 * key (`GOOGLE_MAPS_SERVER_KEY`) is never returned.
 */
export const dynamic = "force-dynamic";

function setting(name: string): string | null {
  return process.env[name]?.trim() || null;
}

export function GET() {
  return NextResponse.json(
    { apiKey: setting("GOOGLE_MAPS_BROWSER_KEY"), mapId: setting("GOOGLE_MAPS_MAP_ID") },
    { headers: { "Cache-Control": "no-store" } },
  );
}
