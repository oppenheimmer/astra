// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  frameFits, satelliteFrameWorker, unpackSatelliteFrame, type CatalogueMessage, type FrameMessage, type FrameRequest,
} from "../src/satellite-frame";
import { createSky, prepareSatellites } from "../src/sky";
import type { Catalogue, SatelliteData } from "../src/types";
import { useSatelliteSky } from "../src/useSatelliteSky";

// jsdom rewrites import.meta.url, so the fixture is addressed from the repository root.
const data: SatelliteData = JSON.parse(readFileSync(join(process.cwd(), "public/data/satellites.json"), "utf8"));
const satellites = prepareSatellites(data);
const site = { name: "Tokyo", lat: 35.676, lon: 139.65, elevation: 40 };
const t0 = Date.parse(data.fetchedAt);
const empty: Catalogue = { stars: [], messier: { features: [] }, lines: { features: [] }, constellations: { features: [] } };
/** What the page builds without a worker: the reference every frame must reproduce. */
const reference = (time: number) =>
  createSky(empty, satellites, new Date(time), site, false).objects.filter((o) => o.satellite);
const catalogue: CatalogueMessage = { type: "catalogue", elements: satellites.map((s) => s.elements) };
const request = (time: number): FrameRequest => ({ time, site, siteKey: "tokyo" });

/** A Worker that runs the real frame handler in-process, answering on a later task as a thread would. */
class InProcessWorker {
  static last: InProcessWorker;
  onmessage: ((event: MessageEvent<FrameMessage>) => void) | null = null;
  onerror: (() => void) | null = null;
  received: (CatalogueMessage | FrameRequest)[] = [];
  terminated = false;
  reply = (frame: FrameMessage) =>
    setTimeout(() => !this.terminated && this.onmessage?.({ data: frame } as MessageEvent<FrameMessage>));
  private handle = satelliteFrameWorker((frame) => this.reply(frame));
  constructor() {
    InProcessWorker.last = this;
  }
  postMessage(message: CatalogueMessage | FrameRequest) {
    this.received.push(message);
    this.handle(message);
  }
  terminate() {
    this.terminated = true;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("Satellite worker frames", () => {
  it("unpack into exactly the objects the page builds without a worker", () => {
    const frames: FrameMessage[] = [];
    const handle = satelliteFrameWorker((frame) => frames.push(frame));
    handle(catalogue);
    handle(request(t0));
    const [frame] = frames;
    expect(frame).toMatchObject({ time: t0, siteKey: "tokyo" });
    expect(frameFits(frame.values, satellites)).toBe(true);
    const expected = reference(t0);
    expect(expected.length).toBeGreaterThan(100);
    expect(unpackSatelliteFrame(frame.values, satellites)).toEqual(expected);
  });

  it("leave out satellites with no position, and do not fit another catalogue", () => {
    const frames: FrameMessage[] = [];
    const handle = satelliteFrameWorker((frame) => frames.push(frame));
    handle(catalogue);
    // Long past every epoch, no satellite is propagated.
    handle(request(t0 + 30 * 86400000));
    expect(unpackSatelliteFrame(frames[0].values, satellites)).toEqual([]);
    expect(frameFits(frames[0].values, satellites.slice(1))).toBe(false);
  });

  it("drive the hook: the catalogue first, then a frame for each time, matching the page's own sky", async () => {
    vi.stubGlobal("Worker", InProcessWorker);
    const { result, rerender } = renderHook(({ time }) => useSatelliteSky(satellites, time, site), {
      initialProps: { time: t0 },
    });
    await waitFor(() => expect(result.current.objects.length).toBeGreaterThan(0));
    expect(result.current).toMatchObject({ time: t0, failed: false });
    expect(result.current.objects).toEqual(reference(t0));
    expect(InProcessWorker.last.received[0]).toEqual(catalogue);

    // While a frame is computed, later times queue up and only the newest is asked for.
    const worker = InProcessWorker.last;
    const asked = worker.received.length;
    rerender({ time: t0 + 1000 });
    rerender({ time: t0 + 2000 });
    rerender({ time: t0 + 60000 });
    await waitFor(() => expect(result.current.time).toBe(t0 + 60000));
    expect(worker.received.slice(asked).map((m) => (m as FrameRequest).time)).toEqual([t0 + 1000, t0 + 60000]);
    expect(result.current.objects).toEqual(reference(t0 + 60000));
  });

  it("fall back to the page's own propagation when a frame does not fit the catalogue", async () => {
    vi.stubGlobal("Worker", class extends InProcessWorker {
      reply = (frame: FrameMessage) =>
        setTimeout(() => this.onmessage?.({ data: { ...frame, values: frame.values.subarray(11) } } as MessageEvent<FrameMessage>));
    });
    const { result } = renderHook(() => useSatelliteSky(satellites, t0, site));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(InProcessWorker.last.terminated).toBe(true);
    expect(result.current.objects).toEqual([]);
  });
});
