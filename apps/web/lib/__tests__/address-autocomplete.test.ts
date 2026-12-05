/**
 * AddressAutocomplete suggests regions through Places API (New)
 * (AutocompleteSuggestion.fetchAutocompleteSuggestions), because Places API (Legacy)
 * can't be enabled on Google Cloud projects created since October 2026. When the call
 * fails (for example the key lacks Places API (New)) the input stays plain text.
 *
 * Jest runs in Node here (no DOM), so the component is rendered to static markup with
 * its dropdown state seeded through React.useState, and a click calls the onClick the
 * suggestion's <button> received (recorded through the JSX runtime).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type Props = Record<string, unknown>;

const mockButtons: Props[] = [];
jest.mock("react/jsx-runtime", () => {
  const actual = jest.requireActual<typeof import("react/jsx-runtime")>("react/jsx-runtime");
  const record =
    (fn: typeof actual.jsx) =>
    (type: unknown, props: Props, key?: string) => {
      if (type === "button") mockButtons.push(props);
      return fn(type as never, props, key);
    };
  return { ...actual, jsx: record(actual.jsx), jsxs: record(actual.jsxs) };
});
// lucide-react's CJS build can't be require()d by this CJS Jest on Linux CI.
jest.mock("lucide-react", () => ({ MapPin: () => null }));
jest.mock("@ever-hust/ui/input", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return { Input: (props: Props) => h("input", props) };
});
jest.mock("@/hooks/use-google-maps", () => ({ useGoogleMaps: () => ({ isLoaded: true }) }));

import {
  AddressAutocomplete,
  fetchRegionSuggestions,
} from "@/components/canvas/address-autocomplete";

const fetchAutocompleteSuggestions = jest.fn();
class FakeSessionToken {}

function prediction(placeId: string, text: string) {
  return { placePrediction: { placeId, text: { toString: () => text } } };
}

beforeEach(() => {
  fetchAutocompleteSuggestions.mockReset();
  mockButtons.length = 0;
  (globalThis as Record<string, unknown>).google = {
    maps: {
      places: {
        AutocompleteSuggestion: { fetchAutocompleteSuggestions },
        AutocompleteSessionToken: FakeSessionToken,
      },
    },
  };
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).google;
  jest.restoreAllMocks();
});

describe("fetchRegionSuggestions", () => {
  it("asks Places API (New) for regions with the session token and returns their text", async () => {
    fetchAutocompleteSuggestions.mockResolvedValue({
      suggestions: [prediction("p1", "Paris, France"), { placePrediction: null }, prediction("p2", "Paris, TX, USA")],
    });
    const token = new FakeSessionToken() as google.maps.places.AutocompleteSessionToken;

    await expect(fetchRegionSuggestions("Par", token)).resolves.toEqual([
      { placeId: "p1", text: "Paris, France" },
      { placeId: "p2", text: "Paris, TX, USA" },
    ]);
    expect(fetchAutocompleteSuggestions).toHaveBeenCalledWith({
      input: "Par",
      includedPrimaryTypes: ["(regions)"],
      sessionToken: token,
    });
  });

  it("returns no suggestions when the call fails, e.g. Places API (New) is not enabled", async () => {
    fetchAutocompleteSuggestions.mockRejectedValue(new Error("PERMISSION_DENIED"));
    await expect(fetchRegionSuggestions("Par", new FakeSessionToken())).resolves.toEqual([]);
  });

  it("returns no suggestions when the places library did not load", async () => {
    (globalThis as Record<string, unknown>).google = { maps: {} };
    await expect(fetchRegionSuggestions("Par", new FakeSessionToken())).resolves.toEqual([]);
    expect(fetchAutocompleteSuggestions).not.toHaveBeenCalled();
  });
});

describe("AddressAutocomplete", () => {
  const ReactModule = jest.requireActual<typeof import("react")>("react");

  // The component's first useState([]) is its suggestions and first useState(false) its dropdown flag.
  function seedDropdown(suggestions: unknown[]) {
    const realUseState = ReactModule.useState;
    const seeds = new Map<unknown, unknown>([["[]", suggestions], [false, true]]);
    jest.spyOn(ReactModule, "useState").mockImplementation(((init: unknown) => {
      const key = Array.isArray(init) && init.length === 0 ? "[]" : init;
      if (!seeds.has(key)) return realUseState(init);
      const value = seeds.get(key);
      seeds.delete(key);
      return [value, jest.fn()];
    }) as typeof ReactModule.useState);
  }

  it("renders the suggestions with the Google Maps attribution and selects one by its text", () => {
    seedDropdown([{ placeId: "p1", text: "Paris, France" }]);
    const onChange = jest.fn();

    const html = renderToStaticMarkup(createElement(AddressAutocomplete, { value: "Par", onChange }));

    expect(html).toContain("Paris, France");
    expect(html).toMatch(/<p translate="no"[^>]*>Google Maps<\/p>/);
    const option = mockButtons.find((b) => typeof b.onClick === "function");
    (option!.onClick as () => void)();
    expect(onChange).toHaveBeenCalledWith("Paris, France");
  });

  it("renders a plain input with no dropdown when there are no suggestions", () => {
    const html = renderToStaticMarkup(
      createElement(AddressAutocomplete, { value: "Par", onChange: jest.fn() })
    );

    expect(html).toContain("<input");
    expect(html).not.toContain("<ul");
    expect(html).not.toContain("Google Maps");
  });
});
