import { craftPosition } from "./deep-space";
import type { DeepSpaceCraft, DeepSpaceData, Sky, SkyObject } from "./types";

/** A search match: a sky object, or a deep-space craft with its position now, if Horizons has one. */
export type SearchResult =
  | { object: SkyObject; craft?: undefined }
  | { craft: DeepSpaceCraft; position: [number, number, number] | null; object?: undefined };

const norm = (s: string) => s.toLowerCase().replace(/\s/g, "");

/** How well any of `names` matches: whole 100, start 80, anywhere 20, not at all 0. Case and spaces are ignored. */
function rank(names: string[], query: string) {
  const n = names.map(norm);
  return n.some((x) => x === query) ? 100 : n.some((x) => x.startsWith(query)) ? 80 : n.some((x) => x.includes(query)) ? 20 : 0;
}

/**
 * Sky objects by name, ID, catalogue number or HIP number, and deep-space craft by name or
 * Horizons ID: best match first, and among equal matches the brightest. Craft have no magnitude,
 * so they follow the sky objects that match as well.
 */
export function searchSky(sky: Sky, deep: DeepSpaceData | null, query: string, limit = 12): SearchResult[] {
  const q = norm(query);
  if (!q) return [];
  return [
    ...sky.objects.map((o) => ({
      result: { object: o } as SearchResult,
      score: rank([o.name, o.id, o.catalogue || "", o.star?.hip ? "HIP " + o.star.hip : ""], q),
      mag: o.mag,
    })),
    ...(deep?.craft ?? []).map((craft, i) => ({
      result: { craft, position: craftPosition(deep!, i, sky.time.getTime()) } as SearchResult,
      score: rank([craft.name, craft.id], q),
      mag: Infinity,
    })),
  ]
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (a.mag === b.mag ? 0 : a.mag < b.mag ? -1 : 1))
    .slice(0, limit)
    .map((x) => x.result);
}
