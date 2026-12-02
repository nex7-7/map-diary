import { CITIES } from "@map-diary/crypto";
import { afterEach, describe, expect, it } from "vitest";
import { currentCityId, inCity, setCity } from "../lib/map/city";

const fort = { lat: 18.9345, lng: 72.8399 };
const indiranagar = { lat: 12.9719, lng: 77.6412 };
const amritsar = { lat: 31.62, lng: 74.876 };

describe("city", () => {
  afterEach(() => setCity("mumbai"));

  it("shows a place in its own city only, and a place on no map in every city", () => {
    expect(inCity([fort], CITIES.mumbai)).toBe(true);
    expect(inCity([fort], CITIES.bangalore)).toBe(false);
    expect(inCity([indiranagar], CITIES.bangalore)).toBe(true);
    // A chain with an outlet in each city is on both lists.
    expect(inCity([fort, indiranagar], CITIES.bangalore)).toBe(true);
    expect(inCity([amritsar], CITIES.mumbai)).toBe(true);
    expect(inCity([amritsar], CITIES.bangalore)).toBe(true);
  });

  it("is Mumbai until another city is picked", () => {
    expect(currentCityId()).toBe("mumbai");
    setCity("bangalore");
    expect(currentCityId()).toBe("bangalore");
  });
});
