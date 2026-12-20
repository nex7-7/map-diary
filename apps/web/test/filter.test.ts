import { describe, expect, it } from "vitest";
import { authorsOf, EMPTY_FILTERS, filterPlaces, withCategories } from "../lib/places/filter";
import { fixtureSnapshot } from "../lib/places/fixtures";
import type { Category, Opinion, PlaceView, StatusOpinion } from "../lib/places/types";

describe("authorsOf", () => {
  it("offers only me and people with a visible status", () => {
    const snapshot = fixtureSnapshot();
    // Someone who left the app: their profile is still known, but they have nothing on any place.
    snapshot.people.push({ id: "u-gone", name: "Gone" });
    const ids = authorsOf(snapshot, []).map((p) => p.id);
    expect(ids).toContain(snapshot.me.id);
    expect(ids).not.toContain("u-gone");
    for (const id of ids) {
      if (id === snapshot.me.id) continue;
      expect(snapshot.places.some((p) => p.opinions.some((o) => o.kind === "status" && o.authorId === id))).toBe(true);
    }
  });

  it("keeps someone already picked, so they can be unpicked", () => {
    const snapshot = fixtureSnapshot();
    snapshot.people.push({ id: "u-gone", name: "Gone" });
    expect(authorsOf(snapshot, ["u-gone"]).map((p) => p.id)).toContain("u-gone");
  });
});

describe("filterPlaces with Added by", () => {
  const ME = "u-me";
  const FRIEND = "u-friend";
  const status = (id: string, authorId: string, s: "visited" | "want"): StatusOpinion => ({
    id, kind: "status", status: s, authorId, placeId: "p-1", boards: ["group:a"], shownOn: ["group:a"],
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  });
  const place = (opinions: StatusOpinion[]): PlaceView => ({
    id: "p-1", name: "Chantilly", category: "desserts", location: { lng: 72.83, lat: 19.06 },
    sourceLinks: [], isPrivate: false, boards: ["master"], opinions,
  });

  it("keeps my own Visited on a place listed for a friend's Visited", () => {
    const [row] = filterPlaces([place([status("a", ME, "visited"), status("b", FRIEND, "visited")])], { ...EMPTY_FILTERS, statuses: ["visited"], authorIds: [FRIEND] }, ME);
    expect(row).toMatchObject({ status: "visited", mine: false });
    expect(row!.myStatus?.id).toBe("a");
  });

  it("keeps my own Visited when the filter asks for a friend's Want to", () => {
    const [row] = filterPlaces([place([status("a", ME, "visited"), status("b", FRIEND, "want")])], { ...EMPTY_FILTERS, statuses: ["want"] , authorIds: [FRIEND] }, ME);
    expect(row).toMatchObject({ status: "want", mine: false });
    expect(row!.myStatus?.status).toBe("visited");
  });

  it("has no own status when I have none", () => {
    const [row] = filterPlaces([place([status("b", FRIEND, "visited")])], { ...EMPTY_FILTERS, authorIds: [FRIEND] }, ME);
    expect(row!.myStatus).toBeUndefined();
  });
});

describe("filterPlaces: Added by scopes tags", () => {
  const ME = "u-me";
  const FRIEND = "u-friend";
  const base = { boards: ["group:a"], shownOn: ["group:a"], createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
  const status = (id: string, placeId: string, authorId: string): Opinion =>
    ({ ...base, id, kind: "status", status: "visited", authorId, placeId }) as Opinion;
  const tag = (id: string, placeId: string, authorId: string): Opinion =>
    ({ ...base, id, kind: "tag", tagId: "t-cosy", authorId, placeId }) as Opinion;
  const place = (id: string, opinions: Opinion[], category: Category = "desserts", cuisine?: string): PlaceView => ({
    id, name: id, category, location: { lng: 72.83, lat: 19.06 }, sourceLinks: [], isPrivate: false, boards: ["master"], opinions,
    ...(cuisine ? { cuisine } : {}),
  });
  // Both visited both places; I tagged p-1, my friend tagged p-2.
  const places = [
    place("p-1", [status("s1", "p-1", ME), status("s2", "p-1", FRIEND), tag("t1", "p-1", ME)]),
    place("p-2", [status("s3", "p-2", ME), status("s4", "p-2", FRIEND), tag("t2", "p-2", FRIEND)]),
  ];
  const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterPlaces(places, { ...EMPTY_FILTERS, ...f }, ME).map((l) => l.place.id);

  it("without Added by, anyone's tag counts", () => {
    expect(ids({ tagIds: ["t-cosy"] })).toEqual(["p-1", "p-2"]);
  });

  it("with Added by, only their tags count", () => {
    expect(ids({ tagIds: ["t-cosy"], authorIds: [FRIEND] })).toEqual(["p-2"]);
    expect(ids({ tagIds: ["t-cosy"], authorIds: [ME] })).toEqual(["p-1"]);
    expect(ids({ tagIds: ["t-cosy"], authorIds: [ME, FRIEND] })).toEqual(["p-1", "p-2"]);
  });
});

describe("cuisine filter and categories", () => {
  const ME = "u-me";
  const st = (placeId: string): Opinion =>
    ({ id: `s-${placeId}`, kind: "status", status: "want", authorId: ME, placeId, boards: ["personal"], shownOn: ["personal"],
      createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }) as Opinion;
  const place = (id: string, category: Category, cuisine?: string): PlaceView => ({
    id, name: id, category, location: { lng: 72.83, lat: 19.06 }, sourceLinks: [], isPrivate: false, boards: ["master"], opinions: [st(id)],
    ...(cuisine ? { cuisine } : {}),
  });
  const places = [place("chinese", "restaurant", "Chinese"), place("italian", "restaurant", "Italian"), place("beach", "beach")];
  const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterPlaces(places, { ...EMPTY_FILTERS, ...f }, ME).map((l) => l.place.id);

  it("drops the cuisine pick when only non-food categories are left", () => {
    const f = withCategories({ ...EMPTY_FILTERS, cuisines: ["Chinese"] }, ["beach"]);
    expect(f.cuisines).toEqual([]);
    expect(withCategories({ ...EMPTY_FILTERS, cuisines: ["Chinese"] }, ["restaurant", "beach"]).cuisines).toEqual(["Chinese"]);
  });

  it("drops and ignores the price pick with only non-food categories", () => {
    expect(withCategories({ ...EMPTY_FILTERS, maxPriceInr: 500 }, ["beach"]).maxPriceInr).toBeNull();
    expect(withCategories({ ...EMPTY_FILTERS, maxPriceInr: 500 }, ["desserts"]).maxPriceInr).toBe(500);
    expect(ids({ categories: ["beach"], maxPriceInr: 500 })).toEqual(["beach"]);
    // Restaurants without a price drop out; the picked beach stays.
    expect(ids({ categories: ["restaurant", "beach"], maxPriceInr: 500 })).toEqual(["beach"]);
  });

  it("ignores a cuisine pick with only non-food categories", () => {
    expect(ids({ categories: ["beach"], cuisines: ["Chinese"] })).toEqual(["beach"]);
  });

  it("filters food places by cuisine but keeps a picked non-food category", () => {
    expect(ids({ categories: ["restaurant", "beach"], cuisines: ["Chinese"] })).toEqual(["chinese", "beach"]);
    expect(ids({ cuisines: ["Chinese"] })).toEqual(["chinese"]);
  });
});
