import { useMemo } from "react";
import { fetchSatellites } from "./api";
import { prepareSatellites } from "./sky";
import type { Satellite } from "./types";
import { usePolled } from "./usePolled";

/**
 * Ten minutes is well inside the window in which elements stay usable, and the
 * scheduled upstream refresh is far slower than this, so most polls are a CDN hit.
 */
const REFRESH_MS = 600000;
const NONE: Satellite[] = [];

/**
 * Orbital elements for the chart.
 *
 * The payload arrives already de-duplicated from the CelesTrak active group, with
 * non-payloads removed, so nothing is combined here. Earlier versions eagerly loaded
 * the bundled snapshots from `/data/` as well; they are no longer fetched,
 * because `fetchSatellites` already falls back to the server's copy of exactly
 * those files, and skipping them saves several megabytes on first load.
 * A failed poll keeps whatever is already plotted: it must not blank the sky.
 */
export function useSatelliteFeed() {
  const { value: data, error, retry } = usePolled(fetchSatellites, {
    interval: REFRESH_MS,
    failure: "Orbital data unavailable.",
  });
  const satellites = useMemo(() => (data ? prepareSatellites(data) : NONE), [data]);
  return { satellites, data, error, retry };
}
