import { describeSatellite } from "./satellite-info";
import { createSky, prepareSatellites } from "./sky";
import type { Catalogue, OrbitalElements, Satellite, Site, SkyObject } from "./types";

/**
 * The satellite worker's protocol. The page sends the element sets once, then asks for frames;
 * each frame packs every satellite's position into one transferable array, in catalogue order.
 */
export type CatalogueMessage = { type: "catalogue"; elements: OrbitalElements[] };
export type FrameRequest = { time: number; site: Site; siteKey: string };
export type FrameMessage = { time: number; siteKey: string; values: Float64Array };

/**
 * Values per satellite in a frame: az, alt, ra, dec, range, velocity, sunlit, stale, then the
 * Earth-fixed x, y, z used by the globe. NaN in the first marks a satellite with no position.
 */
export const SATELLITE_FRAME_STRIDE = 11;

const EMPTY: Catalogue = { stars: [], messier: { features: [] }, lines: { features: [] }, constellations: { features: [] } };

/** The worker's message handler, with `post` standing in for `self.postMessage`. */
export function satelliteFrameWorker(post: (frame: FrameMessage, transfer: Transferable[]) => void) {
  let satellites: Satellite[] = [];
  let indices = new Map<string, number>();
  return (message: CatalogueMessage | FrameRequest) => {
    if ("type" in message) {
      satellites = prepareSatellites({ elements: message.elements, source: "CelesTrak", fetchedAt: "" });
      indices = new Map(satellites.map((s, i) => [s.id, i]));
      return;
    }
    const { time, site, siteKey } = message;
    const sky = createSky(EMPTY, satellites, new Date(time), site, false);
    const values = new Float64Array(satellites.length * SATELLITE_FRAME_STRIDE).fill(NaN);
    for (const o of sky.objects) {
      if (!o.satellite) continue;
      values.set([o.az, o.alt, o.ra, o.dec, o.range!, o.velocity!, o.sunlit ? 1 : 0, o.stale ? 1 : 0,
        o.ecf!.x, o.ecf!.y, o.ecf!.z], indices.get(o.id)! * SATELLITE_FRAME_STRIDE);
    }
    post({ time, siteKey, values }, [values.buffer]);
  };
}

/** True when a frame was packed from a catalogue of this length; a mismatch means the worker is lost. */
export const frameFits = (values: Float64Array, catalogue: Satellite[]) =>
  values.length === catalogue.length * SATELLITE_FRAME_STRIDE;

/** The sky objects in a frame, built as `createSky` builds them, for the catalogue it was packed from. */
export function unpackSatelliteFrame(values: Float64Array, catalogue: Satellite[]): SkyObject[] {
  const result: SkyObject[] = [];
  for (let i = 0; i < catalogue.length; i++) {
    const offset = i * SATELLITE_FRAME_STRIDE;
    if (!Number.isFinite(values[offset])) continue;
    const s = catalogue[i];
    result.push({
      id: s.id, name: s.name, kind: "satellite", satellite: s,
      subtitle: describeSatellite(s).label + " · NORAD " + s.elements.NORAD_CAT_ID, mag: 3, unit: "km",
      az: values[offset], alt: values[offset + 1], ra: values[offset + 2], dec: values[offset + 3],
      range: values[offset + 4], distance: values[offset + 4], velocity: values[offset + 5],
      sunlit: !!values[offset + 6], stale: !!values[offset + 7],
      ecf: { x: values[offset + 8], y: values[offset + 9], z: values[offset + 10] },
    });
  }
  return result;
}
