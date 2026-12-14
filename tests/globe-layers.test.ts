import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { craftCamera, earthFixedAt } from "../src/deep-space";
import { EARTH_RADIUS_KM, globeFrame, GLOBE_ZOOM, projectGlobe, type GlobeCamera } from "../src/globe";
import { drawGlobe, type GlobeScene } from "../src/globe-layers";
import { createSky, prepareSatellites } from "../src/sky";
import { globePalette, skyPalette } from "../src/theme";
import type { Catalogue, DeepSpaceData, SatelliteData, SkyObject } from "../src/types";

const data: SatelliteData = JSON.parse(readFileSync(new URL("../public/data/satellites.json", import.meta.url), "utf8"));
const site = { name: "Tokyo", lat: 35.676, lon: 139.65, elevation: 40 };
const time = new Date(data.fetchedAt);
const empty: Catalogue = { stars: [], messier: { features: [] }, lines: { features: [] }, constellations: { features: [] } };
const sky = createSky(empty, prepareSatellites(data), time, site, false);
const orbiting = sky.objects.filter((o) => o.satellite && o.ecf);
// TESS reaches 371,000 km at apogee: far enough out to be told apart from Earth even zoomed right out.
const tess: SkyObject = {
  ...orbiting[0], id: "sat-tess", name: "TESS",
  ecf: { x: orbiting[0].ecf!.x * 50, y: orbiting[0].ecf!.y * 50, z: orbiting[0].ecf!.z * 50 },
};
const satellites = [...orbiting, tess];
const size = { w: 1200, h: 800 };
const at = (lat: number, lon: number, zoom: number): GlobeCamera => ({ lat, lon, zoom });
const home = at(site.lat, site.lon, GLOBE_ZOOM.home);

// Two craft side by side at L2, so their labels compete for the same spot, and one far beyond.
const still = (v: number[]) => [...v, ...v, ...v];
const l2 = [3e4, 1.3e6, 7e5];
const deep: DeepSpaceData = {
  fetchedAt: data.fetchedAt, source: "JPL Horizons", start: new Date(time.getTime() - 3600000).toISOString(),
  step: 3 * 3600000, count: 3,
  craft: [
    { id: "-170", name: "James Webb", region: "L2", positions: still(l2) },
    { id: "-211", name: "Nancy Grace Roman", region: "L2", positions: still([l2[0] + 4000, l2[1], l2[2]]) },
    { id: "-31", name: "Voyager 1", region: "", positions: still([2.5e10, 1e9, 3e9]) },
  ],
};
const sideOn = craftCamera(home, earthFixedAt(time)(l2 as [number, number, number]));

/** A 2D context that draws nothing; text is 7 px a character. */
const context = () =>
  new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) =>
      key in target ? target[key] : key === "measureText" ? (text: string) => ({ width: 7 * text.length }) : () => {},
    set: (target, key, value) => ((target[key] = value), true),
  }) as unknown as CanvasRenderingContext2D;

const draw = (camera: GlobeCamera, scene: Partial<GlobeScene> = {}) =>
  drawGlobe(context(), {
    frame: globeFrame(camera, size.w, size.h), size, zoom: camera.zoom, sky, satellites,
    layers: { star: true, planet: true, galaxy: true, satellite: true, constellation: true, grid: true },
    hidden: new Set(), focus: null, selected: null, orbits: false, showHighlights: false, deep: null, craft: null,
    colors: skyPalette.light, inks: globePalette.light, fontFamily: "monospace", obstacles: [], ...scene,
  });
const drawn = (hits: ReturnType<typeof draw>, id: string) => {
  const i = hits.objects.findIndex((o) => o.id === id);
  return Number.isFinite(hits.xs[i]);
};

describe("Globe layers", () => {
  it("draws every satellite in view at normal zoom", () => {
    const hits = draw(home);
    const frame = globeFrame(home, size.w, size.h);
    satellites.forEach((o, i) => {
      const e = o.ecf!,
        q = projectGlobe(frame, e.x / EARTH_RADIUS_KM, e.y / EARTH_RADIUS_KM, e.z / EARTH_RADIUS_KM);
      const inView = !q.hidden && q.x >= -8 && q.y >= -8 && q.x <= size.w + 8 && q.y <= size.h + 8;
      expect(Number.isFinite(hits.xs[i])).toBe(inView);
    });
    expect(hits.xs.filter(Number.isFinite).length).toBeGreaterThan(20);
  });

  it("leaves out satellites lost in Earth's dot when zoomed out to deep space, keeping far ones and the selection", () => {
    const selected = orbiting[5];
    const hits = draw(sideOn, { selected });
    const frame = globeFrame(sideOn, size.w, size.h);
    expect(frame.radius).toBeLessThan(1.5);
    const shown = satellites.filter((o) => drawn(hits, o.id)).map((o) => o.id);
    expect(shown.sort()).toEqual([selected.id, tess.id].sort());
  });

  it("draws only the satellite in focus, and no deep-space craft", () => {
    const focus = orbiting.find((o) => drawn(draw(home), o.id))!;
    const hits = draw(home, { focus, selected: focus, deep });
    expect(satellites.filter((o) => drawn(hits, o.id)).map((o) => o.id)).toEqual([focus.id]);
    expect(hits.craft).toEqual([]);
  });

  it("makes each craft and its label a target, and gives the selected craft first claim on a label's place", () => {
    const label = (hits: ReturnType<typeof draw>, name: string) => hits.craft!.find((c) => c.name === name)!;
    const plain = draw(sideOn, { deep });
    const webb = label(plain, "James Webb"), roman = label(plain, "Nancy Grace Roman");
    // In catalogue order, Webb takes the place to the upper right of its symbol and Roman finds another.
    expect(webb.label!.x).toBeGreaterThan(webb.x);
    expect(webb.label!.y).toBeLessThan(webb.y);
    expect(roman.label).toBeDefined();
    expect(roman.label!.x > roman.x && roman.label!.y < roman.y).toBe(false);
    // Selected, Roman takes it first.
    const chosen = label(draw(sideOn, { deep, craft: "-211" }), "Nancy Grace Roman");
    expect(chosen.label!.x).toBeGreaterThan(chosen.x);
    expect(chosen.label!.y).toBeLessThan(chosen.y);
    // A craft far beyond is an arrow at the chart's edge, its label the target.
    const voyager = label(plain, "Voyager 1");
    expect(voyager.label).toBeDefined();
    const edge = voyager.x < 20 || voyager.x > size.w - 60 || voyager.y < 70 || voyager.y > size.h - 50;
    expect(edge).toBe(true);
  });

  it("leaves out an edge marker with no room clear of the controls", () => {
    const hits = draw(sideOn, { deep, obstacles: [{ x: 0, y: 0, w: size.w, h: size.h }] });
    expect(hits.craft!.map((c) => c.name).sort()).toEqual(["James Webb", "Nancy Grace Roman"]);
  });
});
