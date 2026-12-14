import * as S from "satellite.js";
import { describe, expect, it } from "vitest";
import { createSky, prepareSatellites, satellitePosition } from "../src/sky";
import type { Catalogue, OrbitalElements } from "../src/types";

/**
 * The first case of the SGP4 verification set in Vallado, Crawford, Hujsak and Kelso, "Revisiting
 * Spacetrack Report #3" (AIAA 2006-6753): satellite 00005, with its published TEME position in km and
 * velocity in km/s. A satellite.js release that moves these numbers moves every satellite on the chart,
 * so an upgrade that does fails here rather than as quietly misplaced satellites.
 */
const TLE = [
  "1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753",
  "2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667",
] as const;
const REFERENCE = [
  { minutes: 0, r: [7022.46529266, -1400.08296755, 0.03995155], v: [1.893841015, 6.405893759, 4.53480725] },
  { minutes: 360, r: [-7154.03120202, -3783.17682504, -3536.19412294], v: [4.741887409, -4.151817765, -2.093935425] },
  { minutes: 720, r: [-7134.59340119, 6531.68641334, 3260.27186483], v: [-4.113793027, -2.911922039, -2.557327851] },
];
/** The same element set as the OMM fields the feed publishes, which is how the app reads every orbit. */
const OMM: OrbitalElements = {
  OBJECT_NAME: "VANGUARD 1", OBJECT_ID: "1958-002B", NORAD_CAT_ID: 5, EPOCH: "2000-06-27T18:50:19.733568",
  MEAN_MOTION: 10.82419157, ECCENTRICITY: 0.1859667, INCLINATION: 34.2682, RA_OF_ASC_NODE: 348.7242,
  ARG_OF_PERICENTER: 331.7664, MEAN_ANOMALY: 19.3264, BSTAR: 0.28098e-4, MEAN_MOTION_DOT: 0.00000023,
  MEAN_MOTION_DDOT: 0, ELEMENT_SET_NO: 475, REV_AT_EPOCH: 41366, EPHEMERIS_TYPE: 0, CLASSIFICATION_TYPE: "U",
};
const epoch = Date.parse(OMM.EPOCH + "Z");
const site = { name: "Greenwich", lat: 51.4769, lon: 0, elevation: 46 };
const vector = ([x, y, z]: number[]) => ({ x, y, z });

describe("SGP4 against the published verification case", () => {
  it("reproduces the reference position and velocity from the two-line elements", () => {
    const record = S.twoline2satrec(...TLE);
    for (const { minutes, r, v } of REFERENCE) {
      const pv = S.sgp4(record, minutes);
      if (!pv) throw new Error(`no propagation at ${minutes} min`);
      ["x", "y", "z"].forEach((k, i) => {
        expect(pv.position[k as "x"]).toBeCloseTo(r[i], 6);
        expect(pv.velocity[k as "x"]).toBeCloseTo(v[i], 8);
      });
    }
  });

  it("reproduces it through the app's own OMM path, in the Earth-fixed frame the globe draws", () => {
    const [satellite] = prepareSatellites({ elements: [OMM], source: "test", fetchedAt: "" });
    const empty: Catalogue = { stars: [], messier: { features: [] }, lines: { features: [] }, constellations: { features: [] } };
    for (const { minutes, r, v } of REFERENCE) {
      // A Date holds milliseconds; the epoch's last 568 µs move the craft by under 5 m.
      const date = new Date(epoch + minutes * 60000);
      const expected = S.eciToEcf(vector(r), S.gstime(date));
      const look = satellitePosition(satellite, date, site)!;
      // The worker builds every frame with createSky, which propagates by its own faster route.
      const plotted = createSky(empty, [satellite], date, site, false).objects.find((o) => o.satellite)!;
      for (const ecf of [look.ecf, plotted.ecf!])
        (["x", "y", "z"] as const).forEach((k) => expect(Math.abs(ecf[k] - expected[k])).toBeLessThan(0.01));
      expect(look.velocity).toBeCloseTo(Math.hypot(...v), 4);
    }
  });
});
