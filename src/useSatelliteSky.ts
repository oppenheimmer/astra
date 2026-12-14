import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { frameFits, unpackSatelliteFrame, type CatalogueMessage, type FrameMessage, type FrameRequest } from "./satellite-frame";
import type { Satellite, Site, SkyObject } from "./types";

type Frame = FrameMessage & { catalogue: Satellite[] };
const EMPTY: SkyObject[] = [];

/** Exact SGP4 positions run off the UI thread. Every plotted object shares the returned time. */
export function useSatelliteSky(satellites: Satellite[], time: number, site: Site) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [failed, setFailed] = useState(false);
  const send = useRef<((request: FrameRequest) => void) | null>(null);
  const latest = useRef<FrameRequest>({ time, site, siteKey: "" });
  const siteKey = `${site.lat},${site.lon},${site.elevation}`;
  latest.current = { time, site, siteKey };
  useEffect(() => {
    if (!satellites.length) return;
    if (typeof Worker === "undefined") { setFailed(true); return; }
    let worker: Worker;
    try { worker = new Worker(new URL("./satellite-worker.ts", import.meta.url), { type: "module" }); }
    catch { setFailed(true); return; }
    let busy = false, pending: FrameRequest | null = null;
    setFailed(false);
    const dispatch = (request: FrameRequest) => {
      if (busy) { pending = request; return; }
      busy = true;
      worker.postMessage(request);
    };
    worker.onmessage = (event: MessageEvent<FrameMessage>) => {
      busy = false;
      if (!frameFits(event.data.values, satellites)) { setFailed(true); worker.terminate(); send.current = null; return; }
      startTransition(() => setFrame({ ...event.data, catalogue: satellites }));
      if (pending) { const request = pending; pending = null; dispatch(request); }
    };
    worker.onerror = () => { setFailed(true); worker.terminate(); send.current = null; };
    worker.postMessage({ type: "catalogue", elements: satellites.map(s => s.elements) } satisfies CatalogueMessage);
    send.current = dispatch;
    dispatch(latest.current);
    return () => { send.current = null; worker.terminate(); };
  }, [satellites]);
  useEffect(() => { send.current?.({ time, site, siteKey }); }, [time, site, siteKey]);
  // A changed catalogue starts a new worker. Until its first frame arrives, keep drawing the
  // previous frame: it is complete in itself, with its own catalogue and time, so switching a
  // layer on or off never blanks the sky for the seconds a large first propagation takes.
  const current = frame?.siteKey === siteKey ? frame : null;
  const objects = useMemo(() => (current ? unpackSatelliteFrame(current.values, current.catalogue) : EMPTY), [current]);
  return { objects, time: failed ? time : current?.time ?? time, failed };
}
