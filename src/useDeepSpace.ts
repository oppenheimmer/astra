import { fetchDeepSpace } from "./api";
import type { DeepSpaceData } from "./types";
import { usePolled } from "./usePolled";

/** Horizons positions, fetched once per page and kept while the globe and search come and go. */
let deepSpaceCache: DeepSpaceData | null = null;
const DEEP_SPACE_REFRESH_MS = 6 * 3600000;

/** The published deep-space samples, loaded while `enabled` and refreshed every six hours. */
export function useDeepSpace(enabled: boolean) {
  const { value: data, error } = usePolled(
    (signal) => fetchDeepSpace(signal).then((value) => (deepSpaceCache = value)),
    {
      enabled,
      interval: DEEP_SPACE_REFRESH_MS,
      failure: "Deep-space positions unavailable.",
      initial: deepSpaceCache,
      fresh: () => !!deepSpaceCache && Date.now() - Date.parse(deepSpaceCache.fetchedAt) <= DEEP_SPACE_REFRESH_MS,
    },
  );
  return { data, error };
}
export type DeepSpace = ReturnType<typeof useDeepSpace>;
