import { useEffect, useState } from "react";
import { fetchDeepSpace } from "./api";
import type { DeepSpaceData } from "./types";

/** Horizons positions, fetched once per page and kept while the globe and search come and go. */
let deepSpaceCache: DeepSpaceData | null = null;
const DEEP_SPACE_REFRESH_MS = 6 * 3600000;

/** The published deep-space samples, loaded while `enabled` and refreshed every six hours. */
export function useDeepSpace(enabled: boolean) {
  const [data, setData] = useState(deepSpaceCache);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const load = () =>
      fetchDeepSpace(controller.signal)
        .then((value) => {
          deepSpaceCache = value;
          setData(value);
          setError("");
        })
        .catch((reason) => {
          if (!controller.signal.aborted)
            setError(reason instanceof Error ? reason.message : "Deep-space positions unavailable.");
        });
    if (!deepSpaceCache || Date.now() - Date.parse(deepSpaceCache.fetchedAt) > DEEP_SPACE_REFRESH_MS) void load();
    const timer = setInterval(load, DEEP_SPACE_REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [enabled]);
  return { data, error };
}
export type DeepSpace = ReturnType<typeof useDeepSpace>;
