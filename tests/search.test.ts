import { describe, expect, it } from "vitest";
import { searchSky } from "../src/search";
import type { DeepSpaceData, Sky, SkyObject } from "../src/types";

const object = (o: Partial<SkyObject> & Pick<SkyObject, "id" | "name">): SkyObject => ({
  kind: "star", ra: 0, dec: 0, az: 0, alt: 10, mag: 5, distance: null, unit: "ly", subtitle: "", ...o,
});
const time = new Date("2026-10-05T15:00:00Z");
const sky = (objects: SkyObject[]) => ({ objects, time }) as Sky;
const deep: DeepSpaceData = {
  fetchedAt: "2026-10-05T12:00:00Z", source: "JPL Horizons", start: "2026-10-05T12:00:00Z", step: 3 * 3600000, count: 3,
  craft: [
    { id: "-170", name: "James Webb", region: "L2", positions: [1.5e6, 0, 0, 1.5e6, 0, 0, 1.5e6, 0, 0] },
    { id: "-31", name: "Voyager 1", region: "", positions: [2.5e10, 0, 0, 2.5e10, 0, 0, 2.5e10, 0, 0] },
  ],
};
const names = (results: ReturnType<typeof searchSky>) => results.map((r) => (r.craft ? r.craft.name : r.object.name));

describe("Search", () => {
  it("puts whole-name matches before prefixes, prefixes before matches inside, and brighter first among equals", () => {
    const results = searchSky(sky([
      object({ id: "a", name: "Alpha Vega", mag: 1 }),
      object({ id: "b", name: "Vega Minor", mag: 4 }),
      object({ id: "c", name: "Vega", mag: 0.03 }),
      object({ id: "d", name: "Vegaroid", mag: 2 }),
      object({ id: "e", name: "Sirius", mag: -1.4 }),
    ]), null, "vega");
    expect(names(results)).toEqual(["Vega", "Vegaroid", "Vega Minor", "Alpha Vega"]);
  });

  it("ignores case and spaces, and matches IDs, catalogue numbers and HIP numbers", () => {
    const s = sky([
      object({ id: "m31", name: "Andromeda Galaxy", kind: "galaxy", catalogue: "M31" }),
      object({ id: "star-91262", name: "Vega", star: { hip: 91262 } as SkyObject["star"] }),
    ]);
    expect(names(searchSky(s, null, "andromeda galaxy"))).toEqual(["Andromeda Galaxy"]);
    expect(names(searchSky(s, null, "M 31"))).toEqual(["Andromeda Galaxy"]);
    expect(names(searchSky(s, null, "hip91262"))).toEqual(["Vega"]);
    expect(searchSky(s, null, "   ")).toEqual([]);
  });

  it("finds craft by name or Horizons ID, after sky objects that match as well, with their position now", () => {
    const s = sky([object({ id: "jw", name: "James Webb Nebula", mag: 9 })]);
    const results = searchSky(s, deep, "james");
    expect(names(results)).toEqual(["James Webb Nebula", "James Webb"]);
    expect(results[1].craft && results[1].position).toEqual([1.5e6, 0, 0]);
    expect(names(searchSky(s, deep, "-31"))).toEqual(["Voyager 1"]);
    // Outside the sampled window a craft is still found, without a position.
    const later = searchSky({ ...s, time: new Date("2026-10-08T00:00:00Z") } as Sky, deep, "voyager");
    expect(later[0].craft && later[0].position).toBeNull();
  });

  it("keeps to the limit", () => {
    const many = Array.from({ length: 30 }, (_, i) => object({ id: `s${i}`, name: `Star ${i}`, mag: i }));
    expect(searchSky(sky(many), null, "star")).toHaveLength(12);
    expect(names(searchSky(sky(many), null, "star", 3))).toEqual(["Star 0", "Star 1", "Star 2"]);
  });
});
