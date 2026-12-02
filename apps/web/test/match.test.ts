import { describe, expect, it } from "vitest";
import type { JsonValue } from "@map-diary/crypto";
import { setStatus } from "../lib/entries/actions";
import { listingKey, parseEntry } from "../lib/entries/parse-input";
import { branchOf, knownByName, knownPlaces } from "../lib/places/chains";
import { nameMatch } from "../lib/places/match";
import type { PlacePayload } from "../lib/places/payloads";
import { FakeDiary } from "./fake-diary";

const place = (name: string, lat: number, address = "Bandra West, Mumbai", sourceLinks: string[] = []): PlacePayload => ({
  name,
  category: "restaurant",
  location: { lat, lng: 72.83 },
  address,
  sourceLinks,
});

async function diaryWith(...payloads: PlacePayload[]) {
  const diary = new FakeDiary();
  const ids: string[] = [];
  for (const p of payloads) ids.push((await diary.write({ type: "place", placeId: null, payload: p as unknown as JsonValue })).id);
  return { diary, ids, items: () => [...diary.items.values()] };
}

describe("nameMatch", () => {
  const name = "East 7th Pizza & Deli";
  it("finds a name typed in part, in another case, or with a typo", () => {
    expect(nameMatch("East 7th Pizza & Deli", name)).toBe(0);
    expect(nameMatch("east 7th pizza and deli", name)).toBe(0);
    expect(nameMatch("east 7th", name)).not.toBeNull();
    expect(nameMatch("East 7th Piza", name)).not.toBeNull();
    expect(nameMatch("east7th", name)).not.toBeNull();
    expect(nameMatch("7th pizza deli", name)).not.toBeNull();
  });

  it("finds the name with an area after it, as read off a link", () => {
    expect(nameMatch("East 7th Pizza Deli Bandra West", name)).not.toBeNull();
    expect(nameMatch("East 7th Pizza & Deli, Hill Road, Bandra", name)).not.toBeNull();
  });

  it("takes words from the address", () => {
    expect(nameMatch("East 7th Bandra", name, ["hill", "road", "bandra", "west"])).not.toBeNull();
  });

  it("ranks a closer match first", () => {
    expect(nameMatch("East 7th Pizza Deli", name)!).toBeLessThan(nameMatch("east 7th", name)!);
  });

  it("does not match another place that only shares a word or two", () => {
    expect(nameMatch("Pizza Express", name)).toBeNull();
    expect(nameMatch("West Coast Deli", name)).toBeNull();
    expect(nameMatch("The Bombay Canteen", "The Bombay Cartel")).toBeNull();
    expect(nameMatch("Cafe Madras Matunga", "Cafe Mondegar")).toBeNull();
    expect(nameMatch("ea", name)).toBeNull();
    expect(nameMatch("East 7th Pizza Deli Bandra West", "Deli")).toBeNull();
  });
});

describe("knownPlaces", () => {
  it("finds a place by part of its name, best first, with the one on my list ahead", async () => {
    const { diary, ids, items } = await diaryWith(place("East 7th Pizza & Deli", 19.06), place("Pizza By The Bay", 18.93, "Marine Drive"), place("Gajalee", 19.1));
    expect(knownByName(items(), "east 7th", "acct-me")).toEqual({ placeId: ids[0], name: "East 7th Pizza & Deli" });
    // The one whose name is more nearly just "pizza" comes first.
    expect(knownPlaces(items(), "pizza", "acct-me").map((k) => k.name)).toEqual(["Pizza By The Bay", "East 7th Pizza & Deli"]);
    await setStatus(diary, ids[0]!, "want");
    expect(knownPlaces(items(), "east 7th", "acct-me")[0]).toMatchObject({ name: "East 7th Pizza & Deli", status: "want" });
    expect(knownPlaces(items(), "Bastian", "acct-me")).toEqual([]);
  });

  it("finds the place a Zomato or District link is for by the name in the link", async () => {
    const { ids, items } = await diaryWith(place("East 7th Pizza & Deli", 19.06));
    for (const link of [
      "https://www.zomato.com/mumbai/east-7th-pizza-deli-bandra-west/info",
      "https://www.district.in/restaurants/east-7th-pizza-deli-bandra-west-mumbai",
    ]) {
      const name = parseEntry(link).name!;
      expect(knownByName(items(), name, "acct-me")?.placeId).toBe(ids[0]);
    }
  });
});

describe("branchOf with a loosely matching name", () => {
  it("counts a place right here with nearly the same name as the same place", async () => {
    const { ids, items } = await diaryWith(place("East 7th Pizza & Deli", 19.06));
    expect(branchOf(items(), { name: "East 7th - Pizza and Deli", location: { lat: 19.0601, lng: 72.83 } })).toEqual({
      kind: "same",
      placeId: ids[0],
      name: "East 7th Pizza & Deli",
    });
    // Far away, a different name is not another branch.
    expect(branchOf(items(), { name: "East 7th Pizza Co", location: { lat: 19.2, lng: 72.83 } })).toBeUndefined();
  });
});

describe("listingKey", () => {
  it("reads one key for every link to the same Zomato or District page", () => {
    const key = listingKey("https://www.zomato.com/mumbai/east-7th-pizza-deli-bandra-west/info");
    expect(key).toBe("z:east-7th-pizza-deli-bandra-west");
    expect(listingKey("https://zomato.com/mumbai/east-7th-pizza-deli-bandra-west/order?utm_source=x")).toBe(key);
    expect(listingKey("https://www.zomato.com/mumbai/east-7th-pizza-deli-bandra-west")).toBe(key);
    expect(listingKey("https://www.zomato.com/mumbai/restaurants")).toBeUndefined();
    expect(listingKey("https://www.district.in/restaurants/east-7th-pizza-deli-mumbai/menu")).toBe(listingKey("https://district.in/restaurants/east-7th-pizza-deli-mumbai"));
    expect(listingKey("https://maps.app.goo.gl/abc")).toBeUndefined();
  });
});
