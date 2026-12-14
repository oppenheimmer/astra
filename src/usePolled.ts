import { useEffect, useState } from "react";

interface Options<T> {
  /** Poll only while true; the last value is kept while it is false. */
  enabled?: boolean;
  /** Milliseconds between polls. */
  interval: number;
  /** The error to show when a failure carries no message of its own. */
  failure: string;
  /** A value kept from an earlier mount, to start from. */
  initial?: T | null;
  /** True when the starting value is recent enough to skip the first poll. */
  fresh?: () => boolean;
}

/**
 * A remote value, fetched once enabled and again every `interval` while it stays enabled. A failed
 * poll keeps the last value and says why; disabling cancels a poll in flight; `retry` polls at once.
 */
export function usePolled<T>(load: (signal: AbortSignal) => Promise<T>, options: Options<T>) {
  const enabled = options.enabled ?? true;
  const [value, setValue] = useState<T | null>(options.initial ?? null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const poll = () => {
      setLoading(true);
      load(controller.signal)
        .then((next) => {
          if (controller.signal.aborted) return;
          setError("");
          setValue(next);
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : options.failure);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    };
    if (!options.fresh?.()) poll();
    const timer = setInterval(poll, options.interval);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [enabled, attempt]);
  return { value, error, loading, retry: () => setAttempt((n) => n + 1) };
}
