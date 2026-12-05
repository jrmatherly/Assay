"use client";

import { useState, useEffect } from "react";
import { setOptions, importLibrary } from "@googlemaps/js-api-loader";

/**
 * Lazily loads the Google Maps JavaScript API using @googlemaps/js-api-loader v2.
 *
 * The key and Map ID come from `GET /api/config/maps` (runtime env), fetched once per page.
 * Returns `{ isLoaded, loadError, configured, mapId }`:
 * - `configured` is `null` until the config arrives, then `false` when no key is set (no error,
 *   the map degrades) or `true`.
 * - `mapId` enables `AdvancedMarkerElement`; without it consumers fall back to classic markers.
 * - Loads the `maps`, `places` and `marker` libraries before `isLoaded` flips true.
 */

interface MapsConfig {
  apiKey: string | null;
  mapId: string | null;
}

let configPromise: Promise<MapsConfig> | null = null;
let libsPromise: Promise<unknown> | null = null;

function loadConfig(): Promise<MapsConfig> {
  configPromise ??= fetch("/api/config/maps")
    .then((res) => (res.ok ? (res.json() as Promise<MapsConfig>) : { apiKey: null, mapId: null }))
    .catch(() => {
      configPromise = null; // let a later mount retry a network failure
      return { apiKey: null, mapId: null };
    });
  return configPromise;
}

function loadLibraries(apiKey: string): Promise<unknown> {
  if (!libsPromise) {
    setOptions({ key: apiKey, v: "weekly" });
    // If any library is missing, consumers throw on first access (`google.maps.marker`
    // undefined previously crashed the jobs page in split/map view).
    libsPromise = Promise.all([importLibrary("maps"), importLibrary("places"), importLibrary("marker")]);
  }
  return libsPromise;
}

export function useGoogleMaps() {
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [mapId, setMapId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadConfig()
      .then(async (config) => {
        if (!active) return;
        setConfigured(Boolean(config.apiKey));
        setMapId(config.mapId);
        if (!config.apiKey) return; // Gracefully degrade — no map available
        await loadLibraries(config.apiKey);
        if (active) setIsLoaded(true);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : "Failed to load Google Maps";
        if (active) setLoadError(message);
        console.error("[useGoogleMaps]", message);
      });
    return () => {
      active = false;
    };
  }, []);

  return { isLoaded, loadError, configured, mapId } as const;
}
