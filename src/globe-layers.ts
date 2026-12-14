import { gstime } from "satellite.js";
import {
  craftDistanceLabel,
  craftPosition,
  earthFixedAt,
  moonOrbit,
  moonPosition,
  NEAR_SPACE_KM,
  sunPosition,
} from "./deep-space";
import {
  boresight,
  earthFixedOrbit,
  EARTH_RADIUS_KM,
  globeGraticule,
  inertialOrbit,
  ORBIT_CLASSES,
  orbitClass,
  projectGlobe,
  sightLine,
  traceSpace,
  traceSurface,
  unitVector,
  type GlobeFrame,
  type OrbitClass,
} from "./globe";
import { globeCoastlines } from "./globe-coastlines";
import { clamp } from "./projection";
import { isDocumentedMission } from "./satellite-info";
import { equatorialToHorizontal } from "./sky";
import { deepSpaceSymbol, satelliteSymbols, type globePalette, type SatelliteShape, type skyPalette, type Theme } from "./theme";
import type { DeepSpaceData, Layers, Satellite, Sky, SkyObject, Telescope } from "./types";
import type { CraftHit, GlobeHits } from "./useGlobePointer";

type Colors = (typeof skyPalette)[Theme];
type Inks = (typeof globePalette)[Theme];
type Vector = [number, number, number];
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Everything the globe is drawn from. */
export interface GlobeScene {
  frame: GlobeFrame;
  size: { w: number; h: number };
  /** The camera's zoom: it scales the symbols and sets how much of space is in view. */
  zoom: number;
  sky: Sky;
  /** The satellites to plot, each with its Earth-fixed position. */
  satellites: SkyObject[];
  layers: Layers;
  /** Orbit classes switched off in the legend. */
  hidden: ReadonlySet<OrbitClass>;
  /** A selected satellite with the globe to itself; null while every satellite is shown. */
  focus: SkyObject | null;
  /** The selection; a satellite is marked among the others even out of focus. */
  selected: SkyObject | null;
  /** Draw orbits for the satellite in focus and the labelled stations. */
  orbits: boolean;
  showHighlights: boolean;
  /** Deep-space positions, or null while that layer is off. */
  deep: DeepSpaceData | null;
  /** The selected craft's Horizons ID. */
  craft: string | null;
  colors: Colors;
  inks: Inks;
  fontFamily: string;
  /** The controls laid over the chart, in canvas pixels: edge markers and labels keep clear of them. */
  obstacles: Rect[];
}

/** Add one satellite symbol to the current path, centred on (x, y). */
function addSymbol(c: CanvasRenderingContext2D, shape: SatelliteShape, x: number, y: number, s: number) {
  const h = s / 2;
  if (shape === "dot" || shape === "ring") {
    c.moveTo(x + h, y);
    c.arc(x, y, h, 0, Math.PI * 2);
  } else if (shape === "diamond") {
    c.moveTo(x, y - h);
    c.lineTo(x + h, y);
    c.lineTo(x, y + h);
    c.lineTo(x - h, y);
    c.closePath();
  } else if (shape === "cross") {
    c.moveTo(x - h, y - h);
    c.lineTo(x + h, y + h);
    c.moveTo(x + h, y - h);
    c.lineTo(x - h, y + h);
  } else if (shape === "plus") {
    c.moveTo(x - h, y);
    c.lineTo(x + h, y);
    c.moveTo(x, y - h);
    c.lineTo(x, y + h);
  } else if (shape === "target") {
    c.moveTo(x + h, y);
    c.arc(x, y, h, 0, Math.PI * 2);
    c.moveTo(x + 1.3, y);
    c.arc(x, y, 1.3, 0, Math.PI * 2);
  } else if (shape === "triangle") {
    c.moveTo(x, y - h);
    c.lineTo(x + h, y + h * 0.75);
    c.lineTo(x - h, y + h * 0.75);
    c.closePath();
  } else c.rect(x - h, y - h, s, s);
}

/** Shapes drawn as outlines rather than fills. */
export const STROKED: ReadonlySet<SatelliteShape> = new Set(["ring", "cross", "plus", "box", "target"]);

/** The station symbol's square brackets, as on the sky chart. */
function addBrackets(c: CanvasRenderingContext2D, x: number, y: number, n: number) {
  c.moveTo(x - n / 2, y - n);
  c.lineTo(x - n, y - n);
  c.lineTo(x - n, y + n);
  c.lineTo(x - n / 2, y + n);
  c.moveTo(x + n / 2, y - n);
  c.lineTo(x + n, y - n);
  c.lineTo(x + n, y + n);
  c.lineTo(x + n / 2, y + n);
}

/** One revolution per satellite, reused while its inertial orbit is effectively unchanged; a few are kept. */
const orbitCache = new Map<string, { satellite: Satellite; time: number; path: Float64Array | null }>();
function orbitOf(satellite: Satellite, time: number) {
  const cached = orbitCache.get(satellite.id);
  const period = (1440 / satellite.elements.MEAN_MOTION) * 60000;
  if (cached?.satellite === satellite && Math.abs(cached.time - time) < Math.min(600000, period / 8))
    return cached.path;
  const path = inertialOrbit(satellite, time);
  orbitCache.set(satellite.id, { satellite, time, path });
  if (orbitCache.size > 16) orbitCache.delete(orbitCache.keys().next().value!);
  return path;
}
/** The Moon's path over a month, recomputed once an hour. */
let moonCache: { hour: number; path: Vector[] } | null = null;
function moonPath(time: Date) {
  const hour = Math.floor(time.getTime() / 3600000);
  if (moonCache?.hour !== hour) moonCache = { hour, path: moonOrbit(time.getTime()) };
  return moonCache.path;
}

/** The far side of the graticule (side -1), quietly, to keep the sphere legible; or the near side. */
function drawGrid(c: CanvasRenderingContext2D, { frame: f, colors }: GlobeScene, side: 1 | -1) {
  const grid = globeGraticule();
  if (side === -1) {
    c.beginPath();
    for (const line of [...grid.parallels, ...grid.meridians, grid.equator]) traceSurface(c, line, f, -1);
    c.strokeStyle = colors.grid;
    c.lineWidth = 0.6;
    c.setLineDash([1, 3]);
    c.stroke();
    c.setLineDash([]);
    return;
  }
  c.beginPath();
  for (const line of [...grid.parallels, ...grid.meridians]) traceSurface(c, line, f, 1);
  c.strokeStyle = colors.grid;
  c.lineWidth = 0.7;
  c.stroke();
  c.beginPath();
  traceSurface(c, grid.equator, f, 1);
  c.strokeStyle = colors.constellation;
  c.lineWidth = 0.9;
  c.stroke();
}

/** The orbits to draw: the focused satellite's alone, or with trails on, the documented stations'. */
function orbitPaths(scene: GlobeScene) {
  const { satellites, focus, orbits, showHighlights, hidden, sky } = scene;
  const orbiting = focus
    ? satellites.filter((o) => o.id === focus.id)
    : orbits
      ? satellites.filter(
          (o) =>
            showHighlights && orbitClass(o.satellite!) === "station" && isDocumentedMission(o.satellite!) &&
            !hidden.has("station"),
        )
      : [];
  const gmst = gstime(sky.time);
  return orbiting.flatMap((o) => {
    const path = orbitOf(o.satellite!, sky.time.getTime());
    return path ? [{ o, path: earthFixedOrbit(path, gmst) }] : [];
  });
}

function strokeOrbits(
  c: CanvasRenderingContext2D,
  { frame: f, focus, inks }: GlobeScene,
  paths: ReturnType<typeof orbitPaths>,
  side: 1 | -1,
) {
  for (const { o, path } of paths) {
    const selected = o.id === focus?.id;
    // The selected orbit is a dotted path in the satellite's colour, and only where it can be seen.
    if (selected && side === -1) continue;
    c.beginPath();
    traceSpace(c, path, f, side);
    c.strokeStyle = inks[orbitClass(o.satellite!)];
    c.globalAlpha = selected ? 1 : side === 1 ? 0.6 : 0.3;
    c.lineWidth = selected ? 1.8 : 0.8;
    c.lineCap = selected ? "round" : "butt";
    c.setLineDash(selected ? [0.1, 3.6] : side === 1 ? [] : [2, 4]);
    c.stroke();
  }
  c.globalAlpha = 1;
  c.lineCap = "butt";
  c.setLineDash([]);
}

/** The planet's rim, the near side of the graticule and the coastlines. */
function drawEarth(c: CanvasRenderingContext2D, scene: GlobeScene) {
  const { frame: f, colors, inks } = scene;
  c.beginPath();
  c.arc(f.cx, f.cy, f.radius, 0, Math.PI * 2);
  c.strokeStyle = colors.rim;
  c.lineWidth = 1;
  c.stroke();
  if (scene.layers.grid) drawGrid(c, scene, 1);
  c.beginPath();
  for (const ring of globeCoastlines()) traceSurface(c, ring, f, 1);
  c.strokeStyle = inks.coast;
  c.lineWidth = 0.8;
  c.stroke();
}

/**
 * Project every satellite once, then paint each class and lighting in one batch. Returns where each
 * was drawn, NaN for those that were not.
 */
function drawSatellites(c: CanvasRenderingContext2D, scene: GlobeScene) {
  const { frame: f, size, satellites, focus, hidden, inks } = scene;
  const n = satellites.length,
    xs = new Float32Array(n).fill(NaN),
    ys = new Float32Array(n).fill(NaN);
  const groups = new Map<string, number[]>();
  // Zoomed out to deep space, nearly every satellite falls within a few pixels of Earth's centre, lost in
  // the planet's mark, and drawing thousands of them there, one over another, held up every frame.
  // They are left out; those on wide orbits, far enough out to be told apart, stay, as does a selected one.
  const crowded = (8 / f.radius) * EARTH_RADIUS_KM;
  const keep = scene.selected?.satellite ? scene.selected.id : null;
  if (scene.layers.satellite)
    for (let i = 0; i < n; i++) {
      const o = satellites[i],
        kind = orbitClass(o.satellite!);
      if (focus ? o.id !== focus.id : hidden.has(kind)) continue;
      const e = o.ecf!;
      if (o.id !== keep && e.x * e.x + e.y * e.y + e.z * e.z < crowded * crowded) continue;
      const q = projectGlobe(f, e.x / EARTH_RADIUS_KM, e.y / EARTH_RADIUS_KM, e.z / EARTH_RADIUS_KM);
      if (q.hidden || q.x < -8 || q.y < -8 || q.x > size.w + 8 || q.y > size.h + 8) continue;
      xs[i] = q.x;
      ys[i] = q.y;
      const key = `${kind}:${o.sunlit ? 1 : 0}`;
      const group = groups.get(key) ?? [];
      group.push(i);
      groups.set(key, group);
    }
  const scale = clamp(0.9 + scene.zoom * 0.3, 1, 1.8);
  /** Paint the current path: first a knockout in the page colour, then the symbol over it. */
  const paint = (color: string, stroked: boolean) => {
    c.strokeStyle = inks.halo;
    c.lineWidth = stroked ? 3.2 : 1.6;
    c.stroke();
    if (stroked) {
      c.strokeStyle = color;
      c.lineWidth = 1.3;
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
  };
  for (const kind of [...ORBIT_CLASSES].reverse())
    for (const lit of [0, 1]) {
      const group = groups.get(`${kind}:${lit}`);
      if (!group) continue;
      const symbol = satelliteSymbols[kind],
        s = symbol.size * scale;
      // Satellites in Earth's shadow keep their colour and shape but fade a little, as on the chart.
      c.globalAlpha = lit ? 1 : 0.6;
      c.beginPath();
      for (const i of group) addSymbol(c, symbol.shape, xs[i], ys[i], s);
      paint(inks[kind], STROKED.has(symbol.shape));
      if (symbol.shape === "station") {
        c.beginPath();
        for (const i of group) addBrackets(c, xs[i], ys[i], 3 + s);
        paint(inks[kind], true);
      }
    }
  c.globalAlpha = 1;
  return { xs, ys };
}

type DeepLabel = { label: string; x: number; y: number; selected?: boolean; craft?: CraftHit };
type Edge = { label: string; x: number; y: number; dx: number; dy: number; craft?: CraftHit };

/**
 * Beyond Earth orbit: the Moon for scale, craft at the Lagrange points to scale, and farther craft
 * and the Sun as direction markers at the chart's edge, placed later by `drawEdgeMarkers`.
 */
function drawDeepSpace(c: CanvasRenderingContext2D, scene: GlobeScene) {
  const { frame: f, size, deep, colors, inks } = scene;
  const time = scene.sky.time;
  const fieldKm = (2 * EARTH_RADIUS_KM) / scene.zoom;
  const hits: CraftHit[] = [];
  const labels: DeepLabel[] = [];
  const edges: Edge[] = [];
  if (!deep) return { hits, labels, edges };
  const toScreen = ([x, y, z]: Vector) => projectGlobe(f, x / EARTH_RADIUS_KM, y / EARTH_RADIUS_KM, z / EARTH_RADIUS_KM);
  const onCanvas = (q: { x: number; y: number }) => q.x >= 0 && q.y >= 0 && q.x <= size.w && q.y <= size.h;
  /** Where a direction leaves the chart, inset clear of the controls along its edges. */
  const edgePoint = ([x, y, z]: Vector) => {
    const dx = x * f.right[0] + y * f.right[1] + z * f.right[2],
      dy = -(x * f.up[0] + y * f.up[1] + z * f.up[2]),
      length = Math.hypot(dx, dy) || 1;
    const ux = dx / length,
      uy = dy / length;
    const reach = Math.min(
      ux > 0 ? (size.w - 48 - f.cx) / ux : ux < 0 ? (16 - f.cx) / ux : Infinity,
      uy > 0 ? (size.h - 40 - f.cy) / uy : uy < 0 ? (64 - f.cy) / uy : Infinity,
    );
    return { x: f.cx + ux * reach, y: f.cy + uy * reach, dx: ux, dy: uy };
  };
  const toFixed = earthFixedAt(time);
  if (fieldKm > 150000) {
    const orbit = new Float64Array(moonPath(time).flatMap((v) => toFixed(v).map((n) => n / EARTH_RADIUS_KM)));
    c.beginPath();
    traceSpace(c, orbit, f, 1);
    c.strokeStyle = colors.constellation;
    c.lineWidth = 0.8;
    c.setLineDash([3, 4]);
    c.stroke();
    c.setLineDash([]);
    const moon = toScreen(toFixed(moonPosition(time)));
    if (!moon.hidden && onCanvas(moon)) {
      c.beginPath();
      c.arc(moon.x, moon.y, Math.max(3, (1737.4 / EARTH_RADIUS_KM) * f.radius), 0, Math.PI * 2);
      c.fillStyle = colors.moon;
      c.fill();
      labels.push({ label: "MOON", x: moon.x, y: moon.y });
    }
  }
  if (fieldKm > 400000) edges.push({ label: "☼ SUN", ...edgePoint(toFixed(sunPosition(time))) });
  const s = deepSpaceSymbol.size;
  c.beginPath();
  // In focus the other spacecraft go too; the Moon and the Sun stay as references.
  if (!scene.focus)
    deep.craft.forEach((craft, index) => {
      const position = craftPosition(deep, index, time.getTime());
      if (!position) return;
      const distance = Math.hypot(...position),
        fixed = toFixed(position);
      if (distance < NEAR_SPACE_KM) {
        const q = toScreen(fixed);
        if (q.hidden || !onCanvas(q)) return;
        addSymbol(c, deepSpaceSymbol.shape, q.x, q.y, s);
        const hit = { id: craft.id, name: craft.name, region: craft.region, distance, x: q.x, y: q.y };
        hits.push(hit);
        labels.push({ label: craft.name, x: q.x, y: q.y, selected: craft.id === scene.craft, craft: hit });
      } else if (fieldKm > 400000) {
        const edge = edgePoint(fixed);
        const hit = { id: craft.id, name: craft.name, region: craft.region, distance, x: edge.x, y: edge.y };
        edges.push({ label: `${craft.name} · ${craftDistanceLabel(distance)}`, ...edge, craft: hit });
      }
    });
  // A selected craft claims its label's place before the others.
  labels.sort((a, b) => Number(!!b.selected) - Number(!!a.selected));
  const found = edges.findIndex((edge) => edge.craft?.id === scene.craft);
  if (found > 0) edges.unshift(...edges.splice(found, 1));
  c.strokeStyle = inks.halo;
  c.lineWidth = 3.2;
  c.stroke();
  c.strokeStyle = inks.deep;
  c.lineWidth = 1.3;
  c.stroke();
  return { hits, labels, edges };
}

/** The observer, and a line of sight to the satellite in focus when it is above their horizon. */
function drawObserver(c: CanvasRenderingContext2D, { frame: f, sky, focus, colors }: GlobeScene) {
  const here = projectGlobe(f, ...unitVector(sky.site.lat, sky.site.lon));
  const sight = focus && sightLine(f, sky.site, focus.ecf!, focus.alt);
  if (sight) {
    c.beginPath();
    traceSpace(c, sight, f, 1);
    c.strokeStyle = colors.ink;
    c.lineWidth = 1.3;
    c.setLineDash([5, 4]);
    c.stroke();
    c.setLineDash([]);
  }
  if (here.depth >= 0) {
    c.beginPath();
    c.arc(here.x, here.y, 4.5, 0, Math.PI * 2);
    c.moveTo(here.x - 8, here.y);
    c.lineTo(here.x + 8, here.y);
    c.moveTo(here.x, here.y - 8);
    c.lineTo(here.x, here.y + 8);
    c.strokeStyle = colors.ink;
    c.lineWidth = 1;
    c.stroke();
  }
  return here;
}

const overlaps = (x: number, y: number, w: number, h: number, list: Rect[]) =>
  list.some((b) => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y);

/**
 * Edge markers, an arrow pointing out with its label inside, before any label in the chart so those
 * give way to them. They keep clear of `obstacles`; a marker with no room is left out. A placed
 * craft marker joins `hits` with its label as a target. Returns the boxes the labels took.
 */
function drawEdgeMarkers(c: CanvasRenderingContext2D, scene: GlobeScene, edges: Edge[], obstacles: Rect[], hits: CraftHit[]) {
  const { size, colors, inks } = scene;
  const boxes: Rect[] = [];
  c.font = `11px ${scene.fontFamily}`;
  for (const edge of edges) {
    if (overlaps(edge.x - 6, edge.y - 6, 12, 12, obstacles)) continue;
    const width = c.measureText(edge.label).width + 8;
    const baseX = clamp(edge.x - edge.dx * 14 - (edge.dx > 0.3 ? width : edge.dx < -0.3 ? 0 : width / 2), 4, size.w - width - 4),
      baseY = clamp(edge.y - edge.dy * 16, 12, size.h - 12);
    // Craft in similar directions stack their labels: along a side edge, or inward from the top and bottom.
    const shifts = Math.abs(edge.dx) > Math.abs(edge.dy)
      ? [0, 18, -18, 36, -36, 54, -54]
      : [0, 18, 36, 54, 72].map((d) => -Math.sign(edge.dy || 1) * d);
    const shift = shifts.find((d) => !overlaps(baseX - 3, baseY + d - 8, width, 16, [...obstacles, ...boxes]));
    if (shift === undefined) continue;
    const x = baseX,
      y = baseY + shift;
    if (edge.craft) hits.push({ ...edge.craft, label: { x: x - 3, y: y - 8, w: width, h: 16 } });
    if (shift) {
      c.beginPath();
      c.moveTo(edge.x, edge.y);
      c.lineTo(clamp(edge.x, x, x + width - 8), y);
      c.strokeStyle = colors.constellation;
      c.lineWidth = 0.6;
      c.stroke();
    }
    c.beginPath();
    c.moveTo(edge.x + edge.dx * 5, edge.y + edge.dy * 5);
    c.lineTo(edge.x - edge.dx * 3 - edge.dy * 4, edge.y - edge.dy * 3 + edge.dx * 4);
    c.lineTo(edge.x - edge.dx * 3 + edge.dy * 4, edge.y - edge.dy * 3 - edge.dx * 4);
    c.closePath();
    c.fillStyle = edge.craft ? inks.deep : colors.sun;
    c.fill();
    boxes.push({ x: x - 3, y: y - 8, w: width, h: 16 });
    c.fillStyle = colors.label;
    c.fillRect(x - 3, y - 8, width, 16);
    c.fillStyle = edge.craft && edge.craft.id === scene.craft ? colors.ink : colors.muted;
    c.fillText(edge.label, x, y);
  }
  c.font = `12px ${scene.fontFamily}`;
  return boxes;
}

type Candidate = { label: string; x: number; y: number; selected: boolean; craft?: CraftHit };

/**
 * Standing labels, in order, each in the first of four places around its point that is on the chart
 * and clear of `boxes`; one with no room is left out. Selected ones are bracketed. A placed craft
 * label becomes a target for the craft.
 */
function drawLabels(c: CanvasRenderingContext2D, scene: GlobeScene, candidates: Candidate[], boxes: Rect[]) {
  const { size, colors } = scene;
  for (const q of candidates) {
    const label = q.label.length > 25 ? q.label.slice(0, 24) + "…" : q.label;
    const width = c.measureText(label).width + 8,
      offset = q.selected ? 13 : 9;
    const placement = [
      { x: q.x + offset, y: q.y - 11 },
      { x: q.x - width - offset, y: q.y - 11 },
      { x: q.x + offset, y: q.y + 13 },
      { x: q.x - width - offset, y: q.y + 13 },
    ].find(
      ({ x, y }) =>
        x - 3 >= 0 && x + width <= size.w && y - 8 >= 0 && y + 8 <= size.h &&
        !boxes.some((b) => x < b.x + b.w && x + width > b.x && y - 8 < b.y + b.h && y + 8 > b.y),
    );
    if (!placement) continue;
    boxes.push({ x: placement.x, y: placement.y - 8, w: width, h: 16 });
    if (q.craft) q.craft.label = { x: placement.x - 3, y: placement.y - 8, w: width, h: 16 };
    c.fillStyle = colors.label;
    c.fillRect(placement.x - 3, placement.y - 8, width, 16);
    c.fillStyle = q.selected ? colors.ink : colors.muted;
    c.fillText(label, placement.x, placement.y);
    if (q.selected) {
      c.strokeStyle = colors.ink;
      c.lineWidth = 1;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        c.beginPath();
        c.moveTo(q.x + sx * offset, q.y + sy * (offset - 5));
        c.lineTo(q.x + sx * offset, q.y + sy * offset);
        c.lineTo(q.x + sx * (offset - 5), q.y + sy * offset);
        c.stroke();
      }
    }
  }
}

/**
 * Draw the globe, its satellites and deep space, and their labels, onto a cleared canvas. Returns
 * where satellites and craft were drawn, for the pointer to pick from.
 */
export function drawGlobe(c: CanvasRenderingContext2D, scene: GlobeScene): GlobeHits {
  const { frame: f, satellites, sky, colors } = scene;
  c.font = `12px ${scene.fontFamily}`;
  c.textBaseline = "middle";
  const paths = orbitPaths(scene);
  if (scene.layers.grid) drawGrid(c, scene, -1);
  strokeOrbits(c, scene, paths, -1);
  drawEarth(c, scene);
  strokeOrbits(c, scene, paths, 1);
  const { xs, ys } = drawSatellites(c, scene);

  // Far out the planet shrinks below its own outline; a dot keeps it findable among the satellites.
  if (f.radius < 3) {
    c.beginPath();
    c.arc(f.cx, f.cy, 2.5, 0, Math.PI * 2);
    c.fillStyle = colors.rim;
    c.fill();
  }
  const deep = drawDeepSpace(c, scene);
  const here = drawObserver(c, scene);

  // A selected craft keeps its brackets clear of the edge labels.
  const obstacles = [...scene.obstacles];
  const markedCraft = deep.labels.find((label) => label.selected);
  if (markedCraft) obstacles.push({ x: markedCraft.x - 15, y: markedCraft.y - 15, w: 30, h: 30 });
  const boxes = drawEdgeMarkers(c, scene, deep.edges, obstacles, deep.hits);

  // Labels: the selected satellite first, then the observer, deep-space craft and documented missions where they fit.
  // Out of focus, a selected satellite is still marked among the others.
  const marked = scene.layers.satellite && scene.selected?.satellite ? scene.selected : null;
  const selectedIndex = marked ? satellites.findIndex((o) => o.id === marked.id) : -1;
  const candidates: Candidate[] = [];
  if (selectedIndex >= 0 && Number.isFinite(xs[selectedIndex]))
    candidates.push({ label: marked!.name, x: xs[selectedIndex], y: ys[selectedIndex], selected: true });
  // Out at the Lagrange points the observer is a pixel inside the planet; a label there would only cover it.
  if (here.depth >= 0 && f.radius >= 40)
    candidates.push({ label: sky.site.name.toUpperCase(), x: here.x, y: here.y, selected: false });
  // A selected craft is labelled like a selected satellite.
  for (const label of deep.labels) candidates.push({ ...label, selected: !!label.selected });
  // A small, distant globe has no room for standing labels; they would hide the planet.
  if (!scene.focus && scene.showHighlights && f.radius >= 140)
    satellites.forEach((o, i) => {
      if (i !== selectedIndex && Number.isFinite(xs[i]) && isDocumentedMission(o.satellite!))
        candidates.push({ label: o.name, x: xs[i], y: ys[i], selected: false });
    });
  drawLabels(c, scene, candidates, boxes);
  return { objects: satellites, xs, ys, craft: deep.hits };
}

/**
 * The telescope as a line out from the observer along where it points. A
 * satellite target ends the line at its distance, under a reticle; any other
 * target lies far beyond the chart. A slew adds a faint line to where it is going.
 */
export function drawTelescope(
  c: CanvasRenderingContext2D,
  f: GlobeFrame,
  t: Telescope,
  sky: Sky,
  size: { w: number; h: number },
  colors: Colors,
  halo: string,
  fontFamily: string,
) {
  const target = t.targetId ? sky.byId.get(t.targetId) : undefined;
  // Long enough to leave the chart from wherever the observer is on it.
  const reach = target?.ecf && target.range
    ? target.range / EARTH_RADIUS_KM
    : (2 * Math.hypot(size.w, size.h)) / Math.max(f.radius, 1e-3) + 2;
  const ray = (ra: number, dec: number) => {
    const h = equatorialToHorizontal(ra, dec, sky.time, sky.site);
    return { alt: h.alt, path: boresight(sky.site, h.az, h.alt, reach) };
  };
  /** The farthest point of a line that is in view, and whether it is the line's own end. */
  const farthest = (path: Float64Array) => {
    for (let i = path.length - 3; i >= 0; i -= 3) {
      const q = projectGlobe(f, path[i], path[i + 1], path[i + 2]);
      if (!q.hidden && q.x >= 0 && q.y >= 0 && q.x <= size.w && q.y <= size.h)
        return { x: q.x, y: q.y, end: i === path.length - 3 };
    }
    return null;
  };
  const stroke = (path: Float64Array, color: string, width: number, dash: number[]) => {
    c.beginPath();
    traceSpace(c, path, f, 1);
    c.setLineDash(dash);
    c.strokeStyle = halo;
    c.lineWidth = width + 2;
    c.stroke();
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
    c.setLineDash([]);
  };

  if (t.moving) {
    const goal = ray(t.targetRa, t.targetDec);
    stroke(goal.path, colors.dim, 1, [2, 5]);
    const q = farthest(goal.path);
    if (q?.end) {
      c.strokeStyle = colors.dim;
      c.strokeRect(q.x - 5, q.y - 5, 10, 10);
    }
  }
  const scope = ray(t.ra, t.dec);
  // Still tracking a satellite that has set, the mount points down into the planet; the line goes dashed.
  stroke(scope.path, colors.ink, 1.2, scope.alt < 0 ? [4, 3] : []);
  const q = farthest(scope.path);
  if (!q) return;
  c.strokeStyle = colors.ink;
  c.lineWidth = 1.2;
  if (q.end) {
    c.setLineDash([2, 3]);
    c.beginPath();
    c.arc(q.x, q.y, 16, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    c.beginPath();
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      c.moveTo(q.x + dx * 19, q.y + dy * 19);
      c.lineTo(q.x + dx * 25, q.y + dy * 25);
    }
    c.stroke();
  }
  const label = `${t.moving ? "SLEWING" : "TELESCOPE"}${scope.alt < 0 ? " · BELOW HORIZON" : ""}`;
  c.font = `11px ${fontFamily}`;
  c.textBaseline = "middle";
  const width = c.measureText(label).width + 8;
  const x = clamp(q.end ? q.x + 22 : q.x + 8, 4, size.w - width - 4),
    y = clamp(q.end ? q.y + 26 : q.y - 11, 12, size.h - 12);
  c.fillStyle = colors.label;
  c.fillRect(x - 3, y - 8, width, 16);
  c.fillStyle = colors.ink;
  c.fillText(label, x, y);
}
