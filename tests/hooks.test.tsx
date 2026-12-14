// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHorizonProfile } from "../src/useHorizonProfile";
import { useObservingClock } from "../src/useObservingClock";
import { usePolled } from "../src/usePolled";
import { useSelection } from "../src/useSelection";
import type { SkyObject, Star } from "../src/types";

afterEach(() => {
  // Unmount first: the clock's interval would otherwise keep updating React until jsdom is torn down.
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Observing clock", () => {
  it("previews, shifts, plays back and returns to live time", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-06T20:00:00Z"));
    const { result } = renderHook(() => useObservingClock());
    expect(result.current).toMatchObject({ live: true, running: true, rate: 1, time: Date.now() });
    const instant = Date.parse("2026-09-07T01:00:00Z");
    act(() => result.current.preview(instant));
    expect(result.current).toMatchObject({ time: instant, live: false, running: false });
    act(() => result.current.shift(3600000));
    expect(result.current.time).toBe(instant + 3600000);
    act(() => result.current.setSpeed(60));
    expect(result.current).toMatchObject({ rate: 60, running: true, live: false });
    act(() => result.current.pause());
    expect(result.current.running).toBe(false);
    act(() => result.current.play());
    expect(result.current).toMatchObject({ running: true, live: false });
    act(() => result.current.now());
    expect(result.current).toMatchObject({ time: Date.now(), live: true, running: true, rate: 1 });
  });
});

describe("Mountain skyline requests", () => {
  const site = { name: "Bern", lat: 46.948, lon: 7.4474, elevation: 540 };
  const profile = {
    lat: 46.948, lon: 7.4474, heightAboveGround: 1.5, groundElevation: 540, step: 0.25,
    altitudes: Array(1440).fill(2), rangeKm: 200, source: "test", approximate: true,
  };
  it("requests only while active, keys profiles by site, and offers a retry after failures", async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => profile });
    vi.stubGlobal("fetch", fetch);
    const { result, rerender } = renderHook(
      ({ site, active }) => useHorizonProfile(site, active),
      { initialProps: { site, active: false } },
    );
    expect(fetch).not.toHaveBeenCalled();
    rerender({ site, active: true });
    await waitFor(() => expect(result.current.profile).toEqual(profile));
    expect(fetch.mock.calls[0][0]).toBe("/api/horizon?lat=46.94800&lon=7.44740&height=1.5");

    fetch.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ detail: "Terrain is busy. Try again shortly." }) });
    const raised = { ...site, heightAboveGround: 20 };
    rerender({ site: raised, active: true });
    expect(result.current.profile).toBeNull();
    await waitFor(() => expect(result.current.message).toBe("Terrain is busy. Try again shortly."));
    expect(fetch.mock.calls[1][0]).toBe("/api/horizon?lat=46.94800&lon=7.44740&height=20.0");

    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ...profile, heightAboveGround: 20 }) });
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.profile?.heightAboveGround).toBe(20));
    expect(result.current.message).toBe("");

    rerender({ site, active: false });
    expect(result.current.profile).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("Selection", () => {
  const object = (id: string, star?: Partial<Star>) =>
    ({ id, name: id, kind: "star", ...(star ? { star: star as Star } : {}) }) as SkyObject;

  it("holds one thing at a time: an object or a craft, never both", () => {
    const { result } = renderHook(() => useSelection());
    expect(result.current).toMatchObject({ objectId: null, craftId: null, pinnedStar: null });
    act(() => result.current.selectObject(object("vega")));
    expect(result.current).toMatchObject({ objectId: "vega", craftId: null });
    act(() => result.current.selectCraft("-170"));
    expect(result.current).toMatchObject({ objectId: null, craftId: "-170" });
    act(() => result.current.selectObject(object("deneb")));
    expect(result.current).toMatchObject({ objectId: "deneb", craftId: null });
    act(() => result.current.clear());
    expect(result.current).toMatchObject({ objectId: null, craftId: null, pinnedStar: null });
  });

  it("pins a Gaia star to the chart only while it is the selection", () => {
    const gaia = { source: "Gaia DR3", id: "gaia-1" };
    const { result } = renderHook(() => useSelection());
    act(() => result.current.selectObject(object("gaia-1", gaia)));
    expect(result.current.pinnedStar).toEqual(gaia);
    act(() => result.current.selectObject(object("vega", { hip: 91262 })));
    expect(result.current.pinnedStar).toBeNull();
    act(() => result.current.selectObject(object("gaia-1", gaia)));
    act(() => result.current.selectCraft("-211"));
    expect(result.current.pinnedStar).toBeNull();
  });
});

describe("Polled values", () => {
  /** A fetcher whose calls resolve or reject only when the test says so. */
  const remote = () => {
    const calls: { signal: AbortSignal; resolve: (v: number) => void; reject: (e: unknown) => void }[] = [];
    const load = vi.fn((signal: AbortSignal) => new Promise<number>((resolve, reject) => calls.push({ signal, resolve, reject })));
    return { load, calls };
  };
  const settle = () => act(async () => { await Promise.resolve(); });

  it("fetches at once and on every interval, keeping the last value when a poll fails", async () => {
    vi.useFakeTimers();
    const { load, calls } = remote();
    const { result } = renderHook(() => usePolled(load, { interval: 1000, failure: "Unavailable." }));
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ value: null, loading: true, error: "" });
    calls[0].resolve(1);
    await settle();
    expect(result.current).toMatchObject({ value: 1, loading: false });
    act(() => vi.advanceTimersByTime(1000));
    expect(load).toHaveBeenCalledTimes(2);
    calls[1].reject(new Error("Feed down."));
    await settle();
    expect(result.current).toMatchObject({ value: 1, error: "Feed down.", loading: false });
    // Retry polls again at once; a failure without a message gets the stated one.
    act(() => result.current.retry());
    expect(load).toHaveBeenCalledTimes(3);
    calls[2].reject("boom");
    await settle();
    expect(result.current).toMatchObject({ value: 1, error: "Unavailable." });
    act(() => vi.advanceTimersByTime(1000));
    calls[3].resolve(2);
    await settle();
    expect(result.current).toMatchObject({ value: 2, error: "" });
  });

  it("polls only while enabled, cancelling a poll in flight and keeping what it has", async () => {
    vi.useFakeTimers();
    const { load, calls } = remote();
    const { result, rerender } = renderHook(({ enabled }) => usePolled(load, { enabled, interval: 1000, failure: "" }), {
      initialProps: { enabled: false },
    });
    act(() => vi.advanceTimersByTime(5000));
    expect(load).not.toHaveBeenCalled();
    rerender({ enabled: true });
    calls[0].resolve(7);
    await settle();
    act(() => vi.advanceTimersByTime(1000));
    rerender({ enabled: false });
    expect(calls[1].signal.aborted).toBe(true);
    calls[1].resolve(8);
    await settle();
    act(() => vi.advanceTimersByTime(5000));
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.value).toBe(7);
  });

  it("starts from a kept value and skips the first poll while it is fresh", () => {
    vi.useFakeTimers();
    const { load } = remote();
    const { result } = renderHook(() => usePolled(load, { interval: 1000, failure: "", initial: 5, fresh: () => true }));
    expect(result.current.value).toBe(5);
    expect(load).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1000));
    expect(load).toHaveBeenCalledTimes(1);
  });
});
