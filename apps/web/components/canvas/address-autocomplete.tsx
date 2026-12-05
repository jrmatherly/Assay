"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { MapPin } from "lucide-react";
import { Input } from "@ever-hust/ui/input";
import { useGoogleMaps } from "@/hooks/use-google-maps";

interface AddressAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

let warnedPlacesFailure = false;

export interface RegionSuggestion {
  placeId: string;
  text: string;
}

/**
 * Region suggestions from Places API (New) (`AutocompleteSuggestion`), which the project's key
 * must have enabled. Legacy `AutocompleteService` can't be enabled on projects created since
 * October 2026. Returns [] when the places library is missing or the call fails.
 */
export async function fetchRegionSuggestions(
  input: string,
  sessionToken: google.maps.places.AutocompleteSessionToken
): Promise<RegionSuggestion[]> {
  if (typeof google === "undefined" || !google.maps?.places?.AutocompleteSuggestion) return [];
  try {
    const { suggestions } = await google.maps.places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input,
      includedPrimaryTypes: ["(regions)"], // Cities, states, countries only
      sessionToken,
    });
    return suggestions.flatMap(({ placePrediction: p }) =>
      p ? [{ placeId: p.placeId, text: p.text.toString() }] : []
    );
  } catch (err) {
    // Once per page: a key without Places API (New) fails every keystroke.
    if (!warnedPlacesFailure) {
      warnedPlacesFailure = true;
      console.warn("[AddressAutocomplete] Places autocomplete failed; using plain text:", err);
    }
    return [];
  }
}

/**
 * Google Places Autocomplete input for location filtering.
 * Falls back to a plain text input if the Google Maps API is not loaded or Places fails.
 */
export function AddressAutocomplete({
  value,
  onChange,
  placeholder = "City, state, or country...",
  className,
}: AddressAutocompleteProps) {
  const { isLoaded } = useGoogleMaps();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [suggestions, setSuggestions] = useState<RegionSuggestion[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  // Bumped per request and on selection, so a slower earlier response can't overwrite a newer one.
  const requestIdRef = useRef(0);

  // Fetch suggestions when input changes
  const fetchSuggestions = useCallback(
    async (input: string) => {
      const requestId = ++requestIdRef.current;
      if (!isLoaded || typeof google === "undefined" || !google.maps?.places?.AutocompleteSessionToken || input.length < 2) {
        setSuggestions([]);
        setShowDropdown(false);
        return;
      }
      // One token per session: created on the first keystroke, dropped after a selection.
      sessionTokenRef.current ??= new google.maps.places.AutocompleteSessionToken();
      const result = await fetchRegionSuggestions(input, sessionTokenRef.current);
      if (requestId !== requestIdRef.current) return;
      setSuggestions(result);
      setShowDropdown(result.length > 0);
    },
    [isLoaded]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const newValue = e.target.value;
      onChange(newValue);
      fetchSuggestions(newValue);
    },
    [onChange, fetchSuggestions]
  );

  const handleSelect = useCallback(
    (suggestion: RegionSuggestion) => {
      requestIdRef.current++;
      onChange(suggestion.text);
      setShowDropdown(false);
      setSuggestions([]);
      // The session ends at a selection; the next keystroke starts a new one.
      sessionTokenRef.current = null;
    },
    [onChange]
  );

  // Close dropdown on outside click. Check against the whole component root
  // (which contains BOTH the input and the dropdown) — checking against the
  // input's parent alone closed the dropdown on mousedown before a suggestion's
  // click could register, so selections never applied.
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <MapPin className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="text"
          value={value}
          onChange={handleInputChange}
          onFocus={() => suggestions.length > 0 && setShowDropdown(true)}
          placeholder={placeholder}
          className={`pl-8 h-8 text-xs ${className ?? ""}`}
          autoComplete="off"
        />
      </div>

      {/* Autocomplete dropdown */}
      {showDropdown && suggestions.length > 0 && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md">
          <ul className="max-h-48 overflow-auto py-1">
            {suggestions.map((suggestion) => (
              <li key={suggestion.placeId}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent transition-colors"
                  onClick={() => handleSelect(suggestion)}
                >
                  <MapPin className="h-3 w-3 shrink-0 text-muted-foreground" />
                  <span className="truncate">{suggestion.text}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t px-3 py-1">
            {/* Google Maps text attribution rules: exact text, untranslated, 12-16px, #5E5E5E or white. */}
            <p translate="no" className="whitespace-nowrap text-xs font-normal text-[#5E5E5E] [.dark_&]:text-white">
              Google Maps
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
