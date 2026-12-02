import type { City } from "@map-diary/crypto";

/**
 * A city's map file (Mumbai, Bangalore), kept whole on the device.
 *
 * Each is downloaded once in full, only when that city is first shown, and then read only from Cache Storage, so the
 * server never sees which tiles are on screen. Range requests are used only to
 * resume an interrupted download.
 */

/**
 * Where a city's map file is served. NEXT_PUBLIC_MAP_FILE_URL (local development) points at the
 * Mumbai file; the other cities' files sit next to it.
 */
export function mapFileUrl(city: City): string {
  const dev = process.env.NEXT_PUBLIC_MAP_FILE_URL;
  if (dev) return dev.replace(/mumbai\.pmtiles$/, city.mapFile);
  return `/api/tiles/${city.mapFile}`;
}

const CACHE_NAME = "map-file-v1";
const MAX_ATTEMPTS = 4;

export type Progress = (loaded: number, total: number | undefined) => void;

export async function loadMapFile(city: City, onProgress?: Progress, signal?: AbortSignal): Promise<File> {
  const url = mapFileUrl(city);
  const cache = await openCache();
  const cached = await cache?.match(url);
  if (cached) return toFile(await cached.blob(), city);

  const blob = await download(url, onProgress, signal);
  await assertPmtiles(blob);
  try {
    await cache?.put(url, new Response(blob, { headers: { "content-type": "application/vnd.pmtiles" } }));
    // Ask the browser not to evict it (and the rest of the app's storage).
    await navigator.storage?.persist?.();
  } catch {
    // Quota or private mode: the map still works for this visit.
  }
  return toFile(blob, city);
}

/** Drops the stored copy, so the next load downloads a fresh one. */
export async function forgetMapFile(): Promise<void> {
  if (typeof caches !== "undefined") await caches.delete(CACHE_NAME);
}

async function openCache(): Promise<Cache | undefined> {
  // Cache Storage needs a secure context (https or localhost).
  if (typeof caches === "undefined") return undefined;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return undefined;
  }
}

async function download(url: string, onProgress: Progress | undefined, signal: AbortSignal | undefined): Promise<Blob> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  let total: number | undefined;

  for (let attempt = 1; ; attempt++) {
    try {
      const headers: HeadersInit = loaded > 0 ? { range: `bytes=${loaded}-` } : {};
      const res = await fetch(url, { headers, signal: signal ?? null, cache: "no-store" });
      if (loaded > 0 && res.status !== 206) {
        // The server ignored the range; start over.
        chunks.length = 0;
        loaded = 0;
      }
      if (!res.ok || !res.body) throw new MapFileError(`Map file request failed (${res.status})`);
      total ??= totalSize(res, loaded);

      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.(loaded, total);
      }
      if (total === undefined || loaded >= total) return new Blob(chunks, { type: "application/vnd.pmtiles" });
    } catch (err) {
      if (signal?.aborted || err instanceof MapFileError || attempt >= MAX_ATTEMPTS) throw err;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
  }
}

function totalSize(res: Response, offset: number): number | undefined {
  const range = res.headers.get("content-range")?.match(/\/(\d+)$/);
  if (range) return Number(range[1]);
  const length = Number(res.headers.get("content-length"));
  return Number.isFinite(length) && length > 0 ? length + offset : undefined;
}

async function assertPmtiles(blob: Blob): Promise<void> {
  const magic = new TextDecoder().decode(await blob.slice(0, 7).arrayBuffer());
  if (magic !== "PMTiles") throw new MapFileError("The downloaded map file is not a PMTiles archive");
}

function toFile(blob: Blob, city: City): File {
  // FileSource keys tiles by file name; the style refers to it as pmtiles://<city>.pmtiles.
  return new File([blob], city.mapFile, { type: "application/vnd.pmtiles" });
}

export class MapFileError extends Error {
  override name = "MapFileError";
}
