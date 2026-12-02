"use client";

import { CITIES, DEFAULT_CITY, cityAt, isCityId, type City, type CityId } from "@map-diary/crypto";
import { useSyncExternalStore } from "react";
import type { LngLat } from "../places/types";

/**
 * The city this device shows: which map file it keeps, where the map opens and which places
 * the map and list show. Kept on this device only (like a remembered tab), never sent anywhere,
 * so each device picks its own; Mumbai until someone picks another.
 */

const KEY = "map-diary:city";
const listeners = new Set<() => void>();
/** Used only where storage is blocked. */
let memory: CityId | undefined;

export function currentCityId(): CityId {
  if (memory) return memory;
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return isCityId(v) ? v : DEFAULT_CITY;
  } catch {
    return DEFAULT_CITY;
  }
}

export function currentCity(): City {
  return CITIES[currentCityId()];
}

export function setCity(id: CityId): void {
  try {
    if (!globalThis.localStorage) throw new Error("no storage");
    globalThis.localStorage.setItem(KEY, id);
  } catch {
    // Private mode or blocked storage: the choice lasts until the page closes.
    memory = id;
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

/** The city this device shows, kept up to date when it is changed (also from another tab). */
export function useCity(): City {
  const id = useSyncExternalStore(subscribe, currentCityId, () => DEFAULT_CITY);
  return CITIES[id];
}

/** The city a spot is in, if any city map covers it. */
export function cityOf({ lat, lng }: LngLat): City | undefined {
  return cityAt(lat, lng);
}

/**
 * Whether a place (any of a chain's outlets) belongs on a city's list and map. Places outside
 * every city map (the owner's one-time import) show in every city's list, with no pin.
 */
export function inCity(locations: readonly LngLat[], city: City): boolean {
  const cities = locations.map(cityOf);
  return cities.some((c) => c?.id === city.id) || cities.every((c) => c === undefined);
}
