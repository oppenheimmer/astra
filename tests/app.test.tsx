// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { STORAGE_KEYS } from "../src/preferences";
import { DEEP_SPACE_DATA_URL, INACTIVE_DATA_URL, SATELLITE_DATA_URL } from "../src/api";
import { monospaceFamily } from "../src/fonts";
import { SATELLITE_MAX_DAYS } from "../src/sky";

vi.setConfig({ testTimeout: 30000 });

// jsdom rewrites import.meta.url, so fixtures are addressed from the repository root.
const load = (name: string) => JSON.parse(readFileSync(join(process.cwd(), "public/data", name), "utf8"));
// Starlink is left out so the UI-thread SGP4 fallback stays quick; the visual group still loads.
const bundled: Record<string, unknown> = Object.fromEntries(
  ["stars.json", "messier.json", "constellations.lines.json", "constellations.json", "satellites.json", "satellite-catalogue.json"]
    .map((name) => [name, load(name)]),
);
const issRadio = { ...load("satnogs.json").objects["25544"], orbitSource: "" };
const respond = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
const OFFLINE = "Service unavailable in this test.";

/** The merged payload the scheduled refresh publishes, assembled from the same bundled groups. */
const published = () => {
  const visual = bundled["satellites.json"] as { fetchedAt: string; elements: Record<string, unknown>[] };
  return {
    fetchedAt: visual.fetchedAt,
    source: "CelesTrak visual groups",
    elements: visual.elements,
    catalogue: bundled["satellite-catalogue.json"],
    // As published: CelesTrak supplies the ISS orbit, SatNOGS its radio details.
    satnogs: { fetchedAt: "2026-09-05T20:00:00Z", source: "SatNOGS DB", objects: { "25544": issRadio } },
    groups: { visual: visual.fetchedAt },
    cached: false,
  };
};

/**
 * Static catalogue files load. The published snapshot loads unless a test turns
 * it off, and the origin's API is always unreachable, so the fallback path is
 * exercised the moment `offline.snapshot` is cleared.
 */
const offline = { snapshot: true };
/** The optional layer: a debris fragment and a rocket body, sharing the visual group's epochs. */
const inactiveLayer = () => {
  const visual = bundled["satellites.json"] as { fetchedAt: string; elements: Record<string, unknown>[] };
  const entry = (objectType: string) => ({ objectType, owner: "", launchDate: "", internationalId: "" });
  return {
    fetchedAt: visual.fetchedAt,
    source: "CelesTrak debris groups",
    elements: [
      { ...visual.elements[0], NORAD_CAT_ID: 29001, OBJECT_NAME: "FENGYUN 1C DEB" },
      { ...visual.elements[1], NORAD_CAT_ID: 29002, OBJECT_NAME: "SL-8 R/B" },
    ],
    catalogue: { fetchedAt: visual.fetchedAt, source: "CelesTrak debris groups", objects: { "29001": entry("DEB"), "29002": entry("R/B") } },
  };
};
function offlineFetch(url: string) {
  if (url === SATELLITE_DATA_URL)
    return Promise.resolve(offline.snapshot ? respond(200, published()) : respond(503, { detail: OFFLINE }));
  if (url === INACTIVE_DATA_URL) return Promise.resolve(respond(200, inactiveLayer()));
  const file = url.match(/^\/data\/(.+)$/)?.[1];
  if (file) return Promise.resolve(file in bundled ? respond(200, bundled[file]) : respond(404, { detail: "Not found" }));
  return Promise.resolve(respond(503, { detail: OFFLINE }));
}

const noop = () => { };
class ResizeObserverStub { observe = noop; unobserve = noop; disconnect = noop; }
class Path2DStub { addPath = noop; arc = noop; rect = noop; moveTo = noop; lineTo = noop; closePath = noop; }
beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) as unknown as MediaQueryList;
  // A permissive 2D context: drawing calls are no-ops, measurements return fixed values, properties stick.
  const context = () =>
    new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, key) =>
        key in target ? target[key]
          : key === "measureText" ? () => ({ width: 8 })
            : key === "isPointInPath" ? () => false
              : key === "createLinearGradient" || key === "createRadialGradient" ? () => ({ addColorStop: noop })
                : noop,
      set: (target, key, value) => ((target[key] = value), true),
    });
  HTMLCanvasElement.prototype.getContext = (() => context()) as typeof HTMLCanvasElement.prototype.getContext;
});
/** Node's own experimental localStorage global shadows jsdom's, so tests use a plain in-memory store. */
class MemoryStorage {
  store = new Map<string, string>();
  getItem(key: string) { return this.store.get(key) ?? null; }
  setItem(key: string, value: string) { this.store.set(key, String(value)); }
  removeItem(key: string) { this.store.delete(key); }
  clear() { this.store.clear(); }
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-05T21:00:00Z"));
  offline.snapshot = true;
  vi.stubGlobal("fetch", vi.fn(offlineFetch));
  vi.stubGlobal("localStorage", new MemoryStorage());
  // Stubs are cleared after every test, so browser-only observers are re-registered here.
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.stubGlobal("Path2D", Path2DStub);
  document.documentElement.dataset.theme = "light";
  document.documentElement.style.removeProperty("--font-mono");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const heading = () => screen.getByRole("heading", { level: 2 }).textContent;
/** Render and wait for the catalogue to load and the opening selection (a bright named star) to appear. */
async function mount() {
  render(<App />);
  await waitFor(() => expect(screen.queryByText("Mapping the stars…")).toBeNull(), { timeout: 20000 });
  await waitFor(() => expect(heading()).toBeTruthy());
}

describe("Starmap desk", () => {
  it("remembers the font dropdown and redraws paused canvas labels when the face loads", async () => {
    localStorage.setItem(STORAGE_KEYS.font, "courier");
    const fontDescriptor = Object.getOwnPropertyDescriptor(document, "fonts");
    const finishLoads: Array<() => void> = [];
    const load = vi.fn(() => new Promise<FontFace[]>((resolve) => finishLoads.push(() => resolve([]))));
    Object.defineProperty(document, "fonts", { configurable: true, value: { load } });
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    try {
      await mount();
      fireEvent.click(screen.getByRole("button", { name: "Pause time" }));
      const dropdown = screen.getByRole("combobox", { name: "Monospace font" }) as HTMLSelectElement;
      expect(dropdown.value).toBe("courier");
      expect(document.documentElement.style.getPropertyValue("--font-mono")).toBe(monospaceFamily("courier"));

      getContext.mockClear();
      fireEvent.change(dropdown, { target: { value: "departure" } });
      expect(localStorage.getItem(STORAGE_KEYS.font)).toBe("departure");
      expect(document.documentElement.style.getPropertyValue("--font-mono")).toBe(monospaceFamily("departure"));
      expect(load).toHaveBeenLastCalledWith(`12px ${monospaceFamily("departure")}`);
      expect(getContext.mock.results.some((result) => result.value.font === `12px ${monospaceFamily("departure")}`)).toBe(true);

      getContext.mockClear();
      await act(async () => { finishLoads[0](); });
      expect(getContext).not.toHaveBeenCalled();
      await act(async () => { finishLoads[1](); });
      expect(getContext.mock.results.some((result) => result.value.font === `12px ${monospaceFamily("departure")}`)).toBe(true);
    } finally {
      getContext.mockRestore();
      if (fontDescriptor) Object.defineProperty(document, "fonts", fontDescriptor);
      else Reflect.deleteProperty(document, "fonts");
    }
  });

  it("mounts from the bundled catalogue with the preview site and a bright star selected", async () => {
    await mount();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("STARMAP");
    expect(screen.getByText("LOCATION")).toBeTruthy();
    expect(screen.getByText("Set your location to see your own sky.")).toBeTruthy();
    expect(heading()).toBeTruthy();
    expect(screen.getByText("↑ ABOVE HORIZON")).toBeTruthy();
    expect(document.querySelectorAll("canvas").length).toBeGreaterThan(0);
    expect(screen.getByText("LIVE SKY")).toBeTruthy();
    expect(screen.getByLabelText("Observing date and time in Europe/London")).toBeTruthy();
  });

  it("finds stars and planets by name and centres them", async () => {
    await mount();
    const search = screen.getByLabelText("Search sky objects");
    fireEvent.change(search, { target: { value: "Vega" } });
    await screen.findByRole("button", { name: /Vega/ });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(heading()).toBe("Vega"));
    expect(screen.getByText(/HIP 91262/)).toBeTruthy();
    fireEvent.change(search, { target: { value: "Jupiter" } });
    fireEvent.click(await screen.findByRole("button", { name: /Jupiter/ }));
    await waitFor(() => expect(heading()).toBe("Jupiter"));
    expect(screen.getByText("RADIUS / APPROX.")).toBeTruthy();
    fireEvent.change(search, { target: { value: "zzzz" } });
    expect(await screen.findByText("No match in this catalogue.")).toBeTruthy();
  });

  it("switches projections, zooms, reports terrain failures and toggles the theme", async () => {
    await mount();
    expect(screen.getByText("FIELD 110°")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("FIELD 66°")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "OBSERVER VIEW" }));
    expect(screen.getByText(/^FACING/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn right 15 degrees" }));
    expect(screen.getByRole("group", { name: "Direction you are facing" })).toBeTruthy();
    await screen.findByRole("button", { name: "RETRY" });
    expect(screen.getByText(OFFLINE)).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/horizon?lat=51.47790&lon=-0.00150&height=1.5", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "MOUNTAINS ON" }));
    expect(screen.queryByText(OFFLINE)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ALL SKY" }));
    expect(screen.getByText("FIELD 180°")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(STORAGE_KEYS.theme)).toBe("dark");
  });

  it("shows satellites on a globe with its own camera, and returns to the unchanged sky view", async () => {
    await mount();
    expect(screen.getByText("FIELD 110°")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "GLOBE" }));
    expect(screen.getByRole("button", { name: "GLOBE" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "HORIZON" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("EARTH ORBIT")).toBeTruthy();
    expect(screen.getByText("CENTRE 51.5°N 0.0°W")).toBeTruthy();
    expect(screen.getByText("FIELD 23,193 KM")).toBeTruthy();
    expect(screen.getByText(/CLICK A SATELLITE TO EXPLORE/)).toBeTruthy();
    // The globe is a lazy chunk; a cold transform of it and its coastlines can take seconds.
    const legend = await screen.findByRole("group", { name: "Satellite classes" }, { timeout: 15000 });
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("FIELD 13,916 KM")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("CENTRE 51.5°N 15.0°E")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset sky view" }));
    expect(screen.getByText("FIELD 23,193 KM")).toBeTruthy();

    const stations = within(legend).getByRole("button", { name: /Space stations/ });
    expect(stations.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(stations);
    expect(stations.getAttribute("aria-pressed")).toBe("false");

    // A satellite found by search is brought to the middle of the globe.
    const search = screen.getByLabelText("Search sky objects");
    fireEvent.change(search, { target: { value: "ISS (ZARYA)" } });
    await screen.findByRole("button", { name: /ISS \(ZARYA\)/ });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(heading()).toBe("ISS (ZARYA)"));
    expect(screen.queryByText("CENTRE 51.5°N 0.0°W")).toBeNull();
    expect(screen.getByRole("button", { name: "CENTRE ON GLOBE" })).toBeTruthy();
    // SatNOGS DB's radio record for the selected satellite.
    expect(screen.getByText("RADIO / SATNOGS DB")).toBeTruthy();
    expect(screen.getByText(`${issRadio.transmitters} LIVE TRANSMITTERS`)).toBeTruthy();
    const downlinks = within(screen.getByRole("list", { name: "Live downlinks" })).getAllByRole("listitem");
    expect(downlinks[0].textContent).toContain(`${(issRadio.downlinks[0].frequency / 1e6).toFixed(3)} MHz`);
    expect(screen.getByText("CelesTrak")).toBeTruthy();
    expect(screen.getByRole("link", { name: /SATNOGS DB/ }).getAttribute("href")).toBe(
      `https://db.satnogs.org/satellite/${issRadio.id}`);
    // The globe now shows the ISS alone, with its orbit; the legend gives way to the way back.
    const focus = screen.getByRole("group", { name: "Selected satellite" });
    expect(within(focus).getByText("ISS (ZARYA)")).toBeTruthy();
    expect(within(focus).getByText("Orbit")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Satellite classes" })).toBeNull();
    fireEvent.click(within(focus).getByRole("button", { name: /SHOW ALL SATELLITES/ }));
    expect(screen.getByRole("group", { name: "Satellite classes" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();

    // Anything else is found in the sky, which kept its own view.
    fireEvent.change(search, { target: { value: "Vega" } });
    await screen.findByRole("button", { name: /Vega/ });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(heading()).toBe("Vega"));
    expect(screen.queryByText("EARTH ORBIT")).toBeNull();
    expect(screen.getByRole("button", { name: "GLOBE" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("finds deep-space craft by search and shows them on the globe", async () => {
    // Horizons samples around the test's clock: Roman at L2, 1.19 million km out, and Voyager 1 far beyond.
    const still = (v: number[]) => Array.from({ length: 105 }, () => v).flat();
    const deepSpace = {
      fetchedAt: "2026-09-05T20:00:00Z", source: "JPL Horizons", start: "2026-09-02T21:00:00Z", step: 3 * 3600000, count: 105,
      craft: [
        { id: "-211", name: "Nancy Grace Roman", region: "L2", positions: still([3e4, 1.02e6, 6.2e5]) },
        { id: "-31", name: "Voyager 1", region: "", positions: still([2.5e10, 0, 0]) },
      ],
    };
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      url === DEEP_SPACE_DATA_URL ? Promise.resolve(respond(200, deepSpace)) : offlineFetch(url)));
    await mount();
    // The sky view loads no deep-space positions until search is used.
    expect(fetch).not.toHaveBeenCalledWith(DEEP_SPACE_DATA_URL, expect.anything());
    const search = screen.getByLabelText("Search sky objects");
    fireEvent.change(search, { target: { value: "Roman" } });
    const roman = await screen.findByRole("button", { name: /Nancy Grace Roman/ });
    expect(roman.textContent).toContain("SUN–EARTH L2");
    expect(roman.textContent).toContain("1.19 MILLION KM");
    // From the sky view, a craft opens the globe, side-on to it and zoomed out to take it in,
    // and takes the place of the opening star in the explorer.
    const star = heading();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(heading()).toBe("Nancy Grace Roman");
    const explorer = screen.getByRole("heading", { level: 2 }).closest("aside")!;
    expect(explorer.textContent).toContain("DEEP-SPACE CRAFT / HORIZONS -211");
    expect(explorer.textContent).toContain("Sun–Earth L2");
    expect(explorer.textContent).toContain("1.19 MILLION KM");
    expect(explorer.textContent).toContain("ONE-WAY LIGHT TIME4.0 s");
    expect(explorer.textContent).not.toContain(star);
    expect(screen.getByRole("button", { name: "GLOBE" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/^CENTRE 0\.0°N /)).toBeTruthy();
    expect(screen.getByText("FIELD 4.0 MILLION KM")).toBeTruthy();
    const legend = await screen.findByRole("group", { name: "Satellite classes" }, { timeout: 15000 });
    const layer = within(legend).getByRole("button", { name: /Deep space/ });
    expect(layer.textContent).toContain("2");

    // A craft found with the layer off turns it back on; one far out gets the widest field.
    fireEvent.click(layer);
    expect(layer.getAttribute("aria-pressed")).toBe("false");
    fireEvent.change(search, { target: { value: "voyager" } });
    const voyager = await screen.findByRole("button", { name: /Voyager 1/ });
    expect(voyager.textContent).toContain("DEEP SPACE");
    expect(voyager.textContent).toContain("167.1 AU");
    fireEvent.click(voyager);
    expect(layer.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("FIELD 4.6 MILLION KM")).toBeTruthy();
    expect(heading()).toBe("Voyager 1");
    expect(explorer.textContent).toContain("Deep space");
    expect(explorer.textContent).toContain("23 h 10 min");

    // A sky object found next lets go of the craft; so does Escape.
    fireEvent.change(search, { target: { value: "Vega" } });
    fireEvent.click(await screen.findByRole("button", { name: /Vega/ }));
    await waitFor(() => expect(heading()).toBe("Vega"));
    fireEvent.change(search, { target: { value: "Roman" } });
    fireEvent.click(await screen.findByRole("button", { name: /Nancy Grace Roman/ }));
    expect(heading()).toBe("Nancy Grace Roman");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("heading", { level: 2 })).toBeNull());
    expect(screen.getByText("Every point has a place.")).toBeTruthy();
  });

  it("adds debris and inactive objects only when switched on", async () => {
    await mount();
    const hide = screen.getByRole("button", { name: "HIDE" });
    expect(hide.getAttribute("aria-pressed")).toBe("true");
    expect(fetch).not.toHaveBeenCalledWith(INACTIVE_DATA_URL, expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "SHOW" }));
    expect(await screen.findByText(/2 more tracked objects: debris, rocket bodies and inactive satellites/)).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(INACTIVE_DATA_URL, expect.anything());
    const search = screen.getByLabelText("Search sky objects");
    fireEvent.change(search, { target: { value: "FENGYUN 1C DEB" } });
    fireEvent.click(await screen.findByRole("button", { name: /FENGYUN 1C DEB/ }));
    await waitFor(() => expect(heading()).toBe("FENGYUN 1C DEB"));
    expect(screen.getByText("Space debris")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "GLOBE" }));
    // The selected fragment has the globe to itself until Escape lets go of it.
    const focus = await screen.findByRole("group", { name: "Selected satellite" }, { timeout: 15000 });
    expect(within(focus).getByText("FENGYUN 1C DEB")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    const legend = screen.getByRole("group", { name: "Satellite classes" });
    expect(within(legend).getByRole("button", { name: /Debris/ })).toBeTruthy();
    expect(within(legend).getByRole("button", { name: /Rocket bodies/ })).toBeTruthy();
    expect(within(legend).getByRole("button", { name: /Deep space/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(hide);
    await waitFor(() => expect(within(legend).queryByRole("button", { name: /Debris/ })).toBeNull());
    expect(screen.queryByText(/more tracked objects/)).toBeNull();
  });

  it("applies a preset location, saves it, and follows its time zone", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /EDIT/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Choose a location"), { target: { value: "2" } });
    expect((within(dialog).getByLabelText("Latitude") as HTMLInputElement).value).toBe("48.8566");
    fireEvent.click(within(dialog).getByRole("button", { name: /UPDATE SKY/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Sky updated for Paris.")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.site)!)).toMatchObject({ name: "Paris", lat: 48.8566, preview: false });
    expect(screen.getByText("LOCATION")).toBeTruthy();
    expect(screen.getByLabelText("Observing date and time in Europe/Paris")).toBeTruthy();
  });

  it("explains when the browser cannot locate the observer", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /LOCATE ME/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Location is unavailable. Enter coordinates below.")).toBeTruthy();
    expect(within(dialog).queryByRole("link")).toBeNull();
  });

  it("opens the about dialog with the orbital-data timestamp and closes on Escape", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /ABOUT/ }));
    const dialog = screen.getByRole("dialog");
    const fetchedAt = published().fetchedAt.slice(0, 19).replace("T", " ");
    await waitFor(() => expect(within(dialog).getByText(/Last orbital-data fetch/).textContent).toContain(fetchedAt));
    const close = within(dialog).getByRole("button", { name: "Close about" });
    close.focus();
    fireEvent.keyDown(close, { key: "/" });
    fireEvent.keyDown(close, { key: "+" });
    expect(document.activeElement).toBe(close);
    expect(screen.getByText("FIELD 110°")).toBeTruthy();
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("drives the simulated telescope from the panel and the keyboard", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "TELESCOPE" }));
    expect(await screen.findByText("SIMULATOR READY")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /CONNECT SIMULATOR/ }));
    expect(screen.getByText("SIMULATING TRACKING")).toBeTruthy();
    expect(screen.getByText("Simulator connected. No hardware is being controlled.")).toBeTruthy();
    const slew = screen.getByRole("button", { name: /SLEW TO OBJECT/ }) as HTMLButtonElement;
    expect(slew.disabled).toBe(false);
    fireEvent.click(slew);
    expect(screen.getByText("Simulated slew started · 2°/second.")).toBeTruthy();
    const theme = screen.getByRole("button", { name: "Switch to dark mode" });
    expect(fireEvent.keyDown(theme, { code: "Space", key: " " })).toBe(true);
    expect(screen.getByText("SIMULATING SLEW")).toBeTruthy();
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(screen.getByText("Simulator stopped.")).toBeTruthy();
    expect(screen.getByText("SIMULATOR STOPPED")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Field of view preset"), { target: { value: "camera" } });
    expect((screen.getByLabelText("Field width in degrees") as HTMLInputElement).value).toBe("0.321");
    fireEvent.click(within(screen.getByRole("group", { name: "Control panel" })).getByRole("button", { name: "SKY" }));
    fireEvent.click(screen.getByRole("button", { name: "TELESCOPE" }));
    expect((screen.getByLabelText("Field of view preset") as HTMLSelectElement).value).toBe("camera");
    fireEvent.click(screen.getByRole("button", { name: /DISCONNECT SIMULATOR/ }));
    expect(screen.getByText("SIMULATOR READY")).toBeTruthy();
  });

  it("drives the telescope from the globe without leaving it", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "GLOBE" }));
    await screen.findByRole("group", { name: "Satellite classes" }, { timeout: 15000 });
    fireEvent.click(screen.getByRole("button", { name: "TELESCOPE" }));
    fireEvent.click(await screen.findByRole("button", { name: /CONNECT SIMULATOR/ }));
    expect(screen.getByText(/^SCOPE AZ [\d.]+° ALT [\d.]+°$/)).toBeTruthy();
    expect(screen.getByText(/DOUBLE-CLICK A SATELLITE TO SLEW/)).toBeTruthy();
    // With the telescope on, a selected satellite leaves the others in view as targets.
    const search = screen.getByLabelText("Search sky objects");
    fireEvent.change(search, { target: { value: "ISS (ZARYA)" } });
    await screen.findByRole("button", { name: /ISS \(ZARYA\)/ });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(heading()).toBe("ISS (ZARYA)"));
    expect(screen.getByText("58.5° BELOW HORIZON")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Satellite classes" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Selected satellite" })).toBeNull();
    expect(screen.getByRole("button", { name: /CENTRE ON SCOPE/ })).toBeTruthy();

    // Placing a target keeps to the globe, where a target is a satellite.
    fireEvent.click(screen.getByRole("button", { name: /PLACE TARGET/ }));
    expect(screen.getByRole("button", { name: "GLOBE" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("CLICK A SATELLITE TO SLEW THE TELESCOPE")).toBeTruthy();
    const globe = screen.getByRole("img", { name: /Globe of Earth/ });
    const click = (x: number, y: number) => {
      fireEvent.pointerDown(globe, { clientX: x, clientY: y, pointerId: 1 });
      fireEvent.pointerUp(globe, { clientX: x, clientY: y, pointerId: 1 });
    };
    click(5, 5);
    expect(screen.getByText(/Choose a satellite to slew to/)).toBeTruthy();
    // The search turned the globe to put the ISS in the middle of its 800 × 700 chart. It has
    // set at this hour, so the simulator turns the slew down.
    click(400, 350);
    expect(screen.getByText(/That target is below the horizon/)).toBeTruthy();
  });

  it("disables saving during manual elevation lookup and persists its completed result", async () => {
    let resolve!: (response: ReturnType<typeof respond>) => void;
    vi.stubGlobal("fetch", vi.fn((url: string) => url.startsWith("/api/elevation")
      ? new Promise<ReturnType<typeof respond>>((done) => { resolve = done; }) : offlineFetch(url)));
    await mount();
    fireEvent.click(screen.getByRole("button", { name: /EDIT/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /LOOK UP GROUND ELEVATION/ }));
    const apply = within(dialog).getByRole("button", { name: /UPDATE SKY/ }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.submit(apply.closest("form")!);
    expect(localStorage.getItem(STORAGE_KEYS.site)).toBeNull();
    await act(async () => resolve(respond(200, { elevation: 1234, source: "test" })));
    expect(apply.disabled).toBe(false);
    fireEvent.click(apply);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.site)!).elevation).toBe(1234);
  });

  it("shows orbital feed failures and recovers when retry succeeds", async () => {
    offline.snapshot = false;
    await mount();
    const retry = await screen.findByRole("button", { name: /RETRY SATELLITES/ });
    expect(retry.closest("p")!.textContent).toContain("Satellites unavailable.");
    offline.snapshot = true;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: /RETRY SATELLITES/ })).toBeNull());
  });

  it("uses the propagation limit in satellite date guidance", async () => {
    vi.setSystemTime(new Date("2030-09-05T21:00:00Z"));
    await mount();
    expect(await screen.findByText(new RegExp(`Choose a date within ${SATELLITE_MAX_DAYS} days`))).toBeTruthy();
  });

  it("requests the Gaia layer past magnitude 7.5 and offers a retry when it fails", async () => {
    await mount();
    fireEvent.change(screen.getByLabelText("Faintest displayed star magnitude"), { target: { value: "8.5" } });
    expect(localStorage.getItem(STORAGE_KEYS.starMagnitude)).toBe("8.5");
    const retry = await screen.findByRole("button", { name: /RETRY OVERVIEW/ });
    expect(retry.closest(".deep-star-status")!.textContent).toContain(OFFLINE);
    expect(fetch).toHaveBeenCalledWith("/api/stars/overview?v=1", undefined);
  });
});
