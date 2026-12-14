import * as A from "astronomy-engine";
import { EARTH_RADIUS_KM, GLOBE_ZOOM, wrapLongitude, type GlobeCamera } from "./globe";
import { clamp, RAD, wrap } from "./projection";
import { equatorialToHorizontal, observer } from "./sky";
import type { DeepSpaceData, Site } from "./types";

export const AU_KM = 149597870.7;
/** Closer than this a craft is drawn to scale; farther out it is a direction marker at the chart edge. */
export const NEAR_SPACE_KM = 5e6;
const REGIONS = new Set(["L1", "L2", ""]);
type Vector = [number, number, number];

/** Distance from Earth, in kilometres near the planet and astronomical units far from it. */
export const craftDistanceLabel = (km: number) =>
  km < 1e7 ? `${(km / 1e6).toFixed(2)} MILLION KM` : `${(km / AU_KM).toFixed(km < 10 * AU_KM ? 2 : 1)} AU`;

/** How long light or a radio signal takes to cover `km`, as a mission's ground station would wait. */
export function lightTime(km: number) {
  const seconds = km / 299792.458;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * Where a craft is in the observer's sky. From the observer rather than Earth's centre: at the
 * Lagrange points the difference is up to a quarter of a degree. Right ascension in hours (J2000).
 */
export function craftSky([x, y, z]: Vector, date: Date, site: Site) {
  const o = A.ObserverVector(date, observer(site), false),
    v = [x - o.x * AU_KM, y - o.y * AU_KM, z - o.z * AU_KM];
  const ra = wrap(Math.atan2(v[1], v[0]) / RAD) / 15,
    dec = Math.asin(v[2] / Math.hypot(v[0], v[1], v[2])) / RAD;
  return { ra, dec, ...equatorialToHorizontal(ra, dec, date, site) };
}

/** Validate the published Horizons samples; anything malformed rejects the whole response. */
export function parseDeepSpace(value: unknown): DeepSpaceData | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.fetchedAt !== "string" || typeof v.source !== "string" || typeof v.start !== "string" ||
      !Number.isFinite(Date.parse(v.start)) || !Number.isSafeInteger(v.step) || (v.step as number) <= 0 ||
      !Number.isSafeInteger(v.count) || (v.count as number) < 2 || !Array.isArray(v.craft)) return null;
  const count = v.count as number;
  const craft = [];
  for (const item of v.craft as unknown[]) {
    const c = item as Record<string, unknown>;
    if (!c || typeof c !== "object" || typeof c.id !== "string" || typeof c.name !== "string" || !c.name ||
        !REGIONS.has(c.region as string) || !Array.isArray(c.positions) || c.positions.length !== count * 3 ||
        !c.positions.every(Number.isFinite)) return null;
    craft.push({ id: c.id, name: c.name, region: c.region as "L1" | "L2" | "", positions: c.positions as number[] });
  }
  return { fetchedAt: v.fetchedAt, source: v.source, start: v.start, step: v.step as number, count, craft };
}

/** Geocentric ICRF position in km, interpolated between samples; null outside the sampled window. */
export function craftPosition(data: DeepSpaceData, index: number, time: number): Vector | null {
  const t = (time - Date.parse(data.start)) / data.step;
  if (!(t >= 0 && t <= data.count - 1)) return null;
  const i = Math.min(Math.floor(t), data.count - 2),
    f = t - i,
    p = data.craft[index].positions;
  return [0, 1, 2].map((k) => p[i * 3 + k] + f * (p[(i + 1) * 3 + k] - p[i * 3 + k])) as Vector;
}

/**
 * A globe camera that shows a craft at an Earth-fixed position. Seen from over the equator a quarter
 * turn round from the craft, the line out to it lies flat across the chart at its full length;
 * of the two such views, the one nearer the current camera. The zoom leaves room around a craft
 * drawn to scale; one farther out points from the chart's edge, so the widest field will do.
 */
export function craftCamera(camera: GlobeCamera, [x, y, z]: Vector): GlobeCamera {
  const lon = Math.atan2(y, x) / RAD;
  const turn = (side: number) => Math.abs(wrapLongitude(lon + side - camera.lon));
  return {
    lat: 0,
    lon: wrapLongitude(lon + (turn(90) <= turn(-90) ? 90 : -90)),
    zoom: clamp((0.6 * EARTH_RADIUS_KM) / Math.hypot(x, y, z), GLOBE_ZOOM.min, GLOBE_ZOOM.max),
  };
}

/**
 * Turn J2000 (ICRF) geocentric vectors into the Earth-fixed frame at an instant:
 * precession and nutation to the true equator of date, then Earth's rotation.
 */
export function earthFixedAt(time: Date) {
  const t = A.MakeTime(time),
    rotation = A.Rotation_EQJ_EQD(t),
    angle = A.SiderealTime(t) * 15 * RAD,
    c = Math.cos(angle),
    s = Math.sin(angle);
  return ([x, y, z]: Vector): Vector => {
    const e = A.RotateVector(rotation, new A.Vector(x, y, z, t));
    return [e.x * c + e.y * s, -e.x * s + e.y * c, e.z];
  };
}

/** The Moon's geocentric J2000 position in km. */
export function moonPosition(time: Date): Vector {
  const m = A.GeoMoon(time);
  return [m.x * AU_KM, m.y * AU_KM, m.z * AU_KM];
}

/** One sidereal month of the Moon's J2000 path around `time`, for drawing its orbit. */
export function moonOrbit(time: number, samples = 120): Vector[] {
  const month = 27.321661 * 86400000;
  return Array.from({ length: samples + 1 }, (_, i) => moonPosition(new Date(time + (i / samples - 0.5) * month)));
}

/** The Sun's geocentric J2000 direction. */
export function sunPosition(time: Date): Vector {
  const v = A.GeoVector(A.Body.Sun, time, true);
  return [v.x * AU_KM, v.y * AU_KM, v.z * AU_KM];
}
