"use client";

import { CITIES, CITY_IDS, type CityId } from "@map-diary/crypto";
import { setCity, useCity } from "@/lib/map/city";
import { Picker } from "@/lib/ui";

const OPTIONS = CITY_IDS.map((id) => ({ value: id, label: CITIES[id].name }));

/**
 * Picks the city this device shows (Mumbai, Bangalore): the map, its offline map file and the
 * places on the list. Kept on this device only.
 */
export function CityPicker({ className, align }: { className?: string; align?: "left" | "right" }) {
  const city = useCity();
  return <Picker<CityId> label="City" value={city.id} options={OPTIONS} onChange={setCity} {...(className ? { className } : {})} {...(align ? { align } : {})} />;
}
