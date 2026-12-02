import { describe, expect, it } from "vitest";
import { ALL_CITIES_BOUNDS, CITIES, cityAt, citiesBoxText, isCityId, onAnyMap, parseResolution } from "../src/index";

describe("cities", () => {
  it("finds the city a spot is in", () => {
    expect(cityAt(18.9345, 72.8399)?.id).toBe("mumbai"); // Fort
    expect(cityAt(12.9719, 77.6412)?.id).toBe("bangalore"); // Indiranagar
    expect(cityAt(13.1986, 77.7066)?.id).toBe("bangalore"); // Kempegowda airport
    expect(cityAt(28.61, 77.2)).toBeUndefined(); // Delhi
    expect(cityAt(18.52, 73.85)).toBeUndefined(); // Pune
    expect(cityAt("12.97", 77.6)).toBeUndefined();
    expect(onAnyMap(12.97, 77.6)).toBe(true);
  });

  it("knows its city ids and boxes", () => {
    expect(isCityId("bangalore")).toBe(true);
    expect(isCityId("toString")).toBe(false);
    expect(ALL_CITIES_BOUNDS).toEqual([72.75, 12.75, 77.85, 19.35]);
    expect(citiesBoxText()).toBe("Mumbai (lat 18.85 to 19.35, lng 72.75 to 73.15) or Bangalore (lat 12.75 to 13.25, lng 77.35 to 77.85)");
    expect(CITIES.bangalore.mapFile).toBe("bangalore.pmtiles");
  });

  it("lets the resolver answer with a Bangalore place, and a chain there", () => {
    const toit = { name: "Toit", category: "cafe-bar", location: { lat: 12.9791, lng: 77.6408 }, address: "100 Feet Road, Indiranagar, Bangalore" };
    const parsed = parseResolution({ candidates: [toit], chain: { name: "Toit", outlets: [{ ...toit, location: { lat: 12.9352, lng: 77.6245 } }] } });
    expect(parsed.ok && parsed.result.candidates[0]!.location).toEqual({ lat: 12.9791, lng: 77.6408 });
    // Between the two boxes is still off the map.
    expect(parseResolution({ candidates: [{ ...toit, location: { lat: 15.4, lng: 74 } }] })).toEqual({ ok: false, problem: "outside_mumbai" });
  });
});
