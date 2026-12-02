/**
 * The cities the diary has a map for. Each has its own offline map file (PMTiles, served from
 * R2) and a box that place coordinates must fall inside. A person picks one city on their device;
 * the map and list then show that city. Shared by the web app, the Worker and the resolver checks.
 */

export type CityId = "mumbai" | "bangalore";

/** [west, south, east, north] */
export type Bounds = readonly [number, number, number, number];

export interface City {
  id: CityId;
  name: string;
  /** The area covered by the city's map file; places must be inside it. */
  bounds: Bounds;
  /** Where the map opens: [lng, lat]. */
  center: readonly [number, number];
  /** The map file's name in R2 and on the device. */
  mapFile: string;
  /** Neighbouring places a chain's outlets may be in, for the resolver's instructions. */
  area: string;
}

export const CITIES: Readonly<Record<CityId, City>> = {
  mumbai: {
    id: "mumbai",
    name: "Mumbai",
    bounds: [72.75, 18.85, 73.15, 19.35],
    center: [72.86, 19.05],
    mapFile: "mumbai.pmtiles",
    area: "Mumbai, Thane and Navi Mumbai",
  },
  bangalore: {
    id: "bangalore",
    name: "Bangalore",
    // Bengaluru with Whitefield, Electronic City, Kengeri, Yelahanka and the airport.
    bounds: [77.35, 12.75, 77.85, 13.25],
    center: [77.59, 12.97],
    mapFile: "bangalore.pmtiles",
    area: "Bangalore (Bengaluru), including Whitefield, Electronic City and the airport",
  },
};

export const CITY_IDS = Object.keys(CITIES) as CityId[];
export const DEFAULT_CITY: CityId = "mumbai";

export function isCityId(v: unknown): v is CityId {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(CITIES, v);
}

function inside(bounds: Bounds, lat: number, lng: number): boolean {
  const [west, south, east, north] = bounds;
  return lng >= west && lng <= east && lat >= south && lat <= north;
}

/** The city whose map covers a spot, if any. */
export function cityAt(lat: unknown, lng: unknown): City | undefined {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  return Object.values(CITIES).find((c) => inside(c.bounds, lat, lng));
}

/** Whether a spot is on one of the diary's maps. */
export function onAnyMap(lat: unknown, lng: unknown): boolean {
  return cityAt(lat, lng) !== undefined;
}

/** "Mumbai (lat 18.85 to 19.35, lng 72.75 to 73.15) or Bangalore (…)", for tool instructions. */
export function citiesBoxText(): string {
  return Object.values(CITIES)
    .map(({ name, bounds: [w, s, e, n] }) => `${name} (lat ${s} to ${n}, lng ${w} to ${e})`)
    .join(" or ");
}

/** "Mumbai or Bangalore" */
export function cityNamesText(joiner = "or"): string {
  const names = Object.values(CITIES).map((c) => c.name);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} ${joiner} ${names[names.length - 1]}` : (names[0] ?? "");
}

/** The smallest box holding every city's box, for JSON schemas; the real check is per city. */
export const ALL_CITIES_BOUNDS: Bounds = (() => {
  const boxes = Object.values(CITIES).map((c) => c.bounds);
  return [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ] as const;
})();
