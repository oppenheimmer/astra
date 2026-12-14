import { useMemo } from "react";
import { fetchInactive } from "./api";
import { prepareSatellites } from "./sky";
import type { Satellite } from "./types";
import { usePolled } from "./usePolled";

/** The layer changes no faster than the active feed, so it polls on the same CDN-friendly interval. */
const REFRESH_MS = 600000;
const NONE: Satellite[] = [];

/**
 * Debris, rocket bodies and inactive satellites, downloaded only while the
 * layer is switched on. Loaded objects are kept when it is switched off, so
 * switching it back on shows them at once while a fresh copy loads.
 */
export function useInactiveSatellites(enabled: boolean) {
  const { value, loading, error, retry } = usePolled(fetchInactive, {
    enabled,
    interval: REFRESH_MS,
    failure: "Debris and inactive objects unavailable.",
  });
  const satellites = useMemo(
    () => (value ? prepareSatellites(value).map((s) => ({ ...s, inactive: true })) : NONE),
    [value],
  );
  return { satellites, source: value?.source ?? "", loading, error, retry };
}
