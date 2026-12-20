import { describe, expect, it } from "vitest";
import { authorsOf, EMPTY_FILTERS, filterPlaces } from "../lib/places/filter";
import { fixtureSnapshot } from "../lib/places/fixtures";
import type { PlaceView, StatusOpinion } from "../lib/places/types";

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
