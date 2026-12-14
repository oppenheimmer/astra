import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { craftPosition, distanceLabel } from "./deep-space";
import {
  globeFrame,
  heightAbove,
  INACTIVE_CLASSES,
  ORBIT_CLASSES,
  orbitClass,
  orbitLabels,
  sightLine,
  type GlobeCamera,
  type OrbitClass,
} from "./globe";
import { drawGlobe, drawTelescope, STROKED, type Rect } from "./globe-layers";
import { clamp } from "./projection";
import { deepSpaceSymbol, globePalette, satelliteSymbols, skyPalette, type SatelliteShape, type Theme } from "./theme";
import type { Layers, Sky, SkyObject, Telescope } from "./types";
import type { DeepSpace } from "./useDeepSpace";
import { useGlobePointer, type GlobeHits } from "./useGlobePointer";

interface Props {
  theme: Theme;
  fontFamily: string;
  fontRevision: number;
  sky: Sky;
  camera: GlobeCamera;
  setCamera: Dispatch<SetStateAction<GlobeCamera>>;
  layers: Layers;
  /** Draw orbits for the selected satellite and the labelled stations. */
  orbits: boolean;
  showHighlights: boolean;
  selected: SkyObject | null;
  select: (o: SkyObject) => void;
  /** Leave the selected satellite and show every satellite again. */
  onClear: () => void;
  /** The simulated mount, drawn as a line out from the observer while it is connected. */
  telescope: Telescope;
  /** A second click or tap on the same satellite in quick succession. */
  onDoubleSelect?: (o: SkyObject) => void;
  /** Spacecraft beyond Earth orbit, from JPL Horizons. */
  deep: DeepSpace;
  /** The Horizons ID of the selected craft, marked until the selection is cleared. */
  craft: string | null;
  /** A click or tap on a deep-space craft or its label. */
  selectCraft: (id: string) => void;
  /** Set while placing a telescope target: a click picks the satellite, or null for empty space. */
  aim?: (o: SkyObject | null) => void;
}
/** A legend swatch drawn with the same geometry as the canvas symbol. */
export function SymbolSwatch({ shape, color }: { shape: SatelliteShape; color: string }) {
  const fill = STROKED.has(shape) ? "none" : color;
  return (
    <svg viewBox="-6 -6 12 12" aria-hidden="true">
      {shape === "dot" && <circle r="1.6" fill={fill} />}
      {shape === "ring" && <circle r="2.6" fill="none" stroke={color} strokeWidth="1" />}
      {shape === "square" && <rect x="-1.6" y="-1.6" width="3.2" height="3.2" fill={fill} />}
      {shape === "diamond" && <path d="M0 -3L3 0L0 3L-3 0Z" fill={fill} />}
      {shape === "triangle" && <path d="M0 -3L3 2.25L-3 2.25Z" fill={fill} />}
      {shape === "cross" && <path d="M-2.6 -2.6L2.6 2.6M2.6 -2.6L-2.6 2.6" stroke={color} strokeWidth="1.1" />}
      {shape === "plus" && <path d="M-3 0H3M0 -3V3" stroke={color} strokeWidth="1.1" />}
      {shape === "box" && <rect x="-2.2" y="-2.2" width="4.4" height="4.4" fill="none" stroke={color} strokeWidth="1" />}
      {shape === "target" && (
        <>
          <circle r="3.6" fill="none" stroke={color} strokeWidth="1" />
          <circle r="1.1" fill={color} />
        </>
      )}
      {shape === "station" && (
        <>
          <rect x="-1.4" y="-1.4" width="2.8" height="2.8" fill={fill} />
          <path d="M-2.5 -4.5H-4.5V4.5H-2.5M2.5 -4.5H4.5V4.5H2.5" fill="none" stroke={color} strokeWidth="1" />
        </>
      )}
    </svg>
  );
}

/** The controls laid over the chart, measured from the page in canvas pixels, with a little room around each. */
function overlays(host: HTMLElement | null): Rect[] {
  const origin = host?.getBoundingClientRect();
  const nodes = host
    ?.closest(".sky-stage")
    ?.querySelectorAll(".stage-top, .search-box, .map-readout, .zoom-controls, .map-caption, .globe-legend");
  const rects: Rect[] = [];
  for (const node of nodes ?? []) {
    const r = node.getBoundingClientRect();
    if (origin && r.width && r.height)
      rects.push({ x: r.left - origin.left - 4, y: r.top - origin.top - 4, w: r.width + 8, h: r.height + 8 });
  }
  return rects;
}

/** Satellites around a wireframe Earth, seen from space with north up. */
export default function GlobeMap(p: Props) {
  const colors = skyPalette[p.theme],
    inks = globePalette[p.theme];
  const host = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    overlay = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 700 });
  const [hidden, setHidden] = useState<ReadonlySet<OrbitClass>>(new Set());
  // Spacecraft beyond Earth orbit are on by default; zooming out brings them into view.
  const [deepSpace, setDeepSpace] = useState(true);
  const deep = p.deep;
  // A craft found by search is shown even if the layer was switched off.
  useEffect(() => {
    if (p.craft) setDeepSpace(true);
  }, [p.craft]);
  const hits = useRef<GlobeHits | null>(null);
  const frame = globeFrame(p.camera, size.w, size.h);
  /**
   * A selected satellite puts the globe in focus: it alone is drawn, with its orbit and line of sight.
   * With the telescope connected every satellite stays in view as a possible target.
   */
  const focus =
    !p.telescope.connected && p.layers.satellite && p.selected?.satellite && p.selected.ecf ? p.selected : null;
  const satellites = useMemo(
    () => p.sky.objects.filter((o) => o.kind === "satellite" && o.ecf && o.satellite),
    [p.sky],
  );
  const counts = useMemo(() => {
    const result = Object.fromEntries(ORBIT_CLASSES.map((k) => [k, 0])) as Record<OrbitClass, number>;
    for (const o of satellites) result[orbitClass(o.satellite!)]++;
    return result;
  }, [satellites]);
  const { hover, isDragging, drag, pointerDown, pointerMove, pointerUp, pointerCancel, pointerLeave } =
    useGlobePointer(
      {
        camera: p.camera, setCamera: p.setCamera, radius: frame.radius, height: size.h, select: p.select,
        selectCraft: (craft) => p.selectCraft(craft.id),
        // In focus, a click on empty space lets go of the satellite; so it does of a selected craft.
        clear: focus || p.craft ? p.onClear : undefined,
        onDoubleSelect: p.onDoubleSelect,
        aim: p.aim,
      },
      host,
      hits,
    );
  useEffect(() => {
    if (!host.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(host.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (el.width !== Math.round(size.w * dpr)) el.width = Math.round(size.w * dpr);
    if (el.height !== Math.round(size.h * dpr)) el.height = Math.round(size.h * dpr);
    const c = el.getContext("2d");
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, size.w, size.h);
    hits.current = drawGlobe(c, {
      frame, size, zoom: p.camera.zoom, sky: p.sky, satellites, layers: p.layers, hidden, focus, selected: p.selected,
      orbits: p.orbits, showHighlights: p.showHighlights, deep: deepSpace ? deep.data : null, craft: p.craft,
      colors, inks, fontFamily: p.fontFamily, obstacles: overlays(host.current),
    });
  }, [
    p.sky,
    p.camera,
    p.layers,
    p.orbits,
    p.showHighlights,
    p.selected?.id,
    p.telescope.connected,
    p.theme,
    p.fontFamily,
    p.fontRevision,
    satellites,
    hidden,
    size,
    deepSpace,
    deep.data,
    p.craft,
  ]);

  // The mount moves up to twenty times a second while slewing, so it is drawn on its own
  // layer and the globe beneath is left alone.
  useEffect(() => {
    const el = overlay.current;
    if (!el) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (el.width !== Math.round(size.w * dpr)) el.width = Math.round(size.w * dpr);
    if (el.height !== Math.round(size.h * dpr)) el.height = Math.round(size.h * dpr);
    const c = el.getContext("2d");
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, size.w, size.h);
    if (p.telescope.connected)
      drawTelescope(c, frame, p.telescope, p.sky, size, colors, inks.halo, p.fontFamily);
  }, [p.telescope, p.sky, p.camera, size, p.theme, p.fontFamily, p.fontRevision]);

  const hovered = hover?.object,
    hoveredCraft = hover?.craft;
  const focusKind = focus && orbitClass(focus.satellite!);
  const sight = !focus ? null : focus.alt < 0 ? "below" : sightLine(frame, p.sky.site, focus.ecf!, focus.alt) ? "drawn" : "hidden";
  const deepCount = deep.data
    ? deep.data.craft.filter((_, i) => craftPosition(deep.data!, i, p.sky.time.getTime())).length
    : 0;
  const toggle = (kind: OrbitClass) =>
    setHidden((previous) => {
      const next = new Set(previous);
      if (!next.delete(kind)) next.add(kind);
      return next;
    });
  return (
    <>
      <div
        className={`sky-canvas globe-canvas ${hover ? "over-object" : ""} ${isDragging ? "dragging" : ""}`}
        ref={host}
        onPointerDown={pointerDown}
        onDragStart={(e) => e.preventDefault()}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={pointerCancel}
        onPointerLeave={pointerLeave}
        aria-label="Globe of Earth with the tracked satellites around it. Drag to turn, scroll or pinch to zoom. Select a satellite or a deep-space craft to explore it."
        role="img"
      >
        <canvas ref={canvas} />
        <canvas ref={overlay} className="map-overlay" />
        {hovered && !drag.current && (
          <div
            role="tooltip"
            className="sky-tooltip"
            style={{ left: clamp(hover.x + 18, 8, size.w - 230), top: clamp(hover.y - 76, 8, size.h - 95) }}
          >
            <span className="eyebrow">
              {orbitLabels[orbitClass(hovered.satellite!)].toUpperCase()} · NORAD {hovered.satellite!.elements.NORAD_CAT_ID}
            </span>
            <strong>{hovered.name}</strong>
            <span>
              {Math.round(heightAbove(hovered.ecf!)).toLocaleString("en-GB")} KM UP <i>/</i>{" "}
              {hovered.sunlit ? "SUNLIT" : "IN EARTH’S SHADOW"}
            </span>
            <span>
              {hovered.alt >= 0 ? `↑ ${hovered.alt.toFixed(0)}° ABOVE YOUR HORIZON` : "↓ BELOW YOUR HORIZON"}
            </span>
            <small>{p.aim ? "CLICK TO SLEW THE TELESCOPE ↗" : "CLICK TO EXPLORE ↗"}</small>
          </div>
        )}
        {hoveredCraft && !drag.current && (
          <div
            role="tooltip"
            className="sky-tooltip"
            style={{ left: clamp(hover.x + 18, 8, size.w - 230), top: clamp(hover.y - 76, 8, size.h - 95) }}
          >
            <span className="eyebrow">
              DEEP SPACE{hoveredCraft.region ? ` · SUN–EARTH ${hoveredCraft.region}` : ""}
            </span>
            <strong>{hoveredCraft.name}</strong>
            <span>{distanceLabel(hoveredCraft.distance)} FROM EARTH</span>
            <small>{p.aim ? "POSITION FROM JPL HORIZONS" : "CLICK TO EXPLORE ↗"}</small>
          </div>
        )}
      </div>
      {focus && focusKind ? (
        <div className="globe-legend globe-focus" role="group" aria-label="Selected satellite">
          <div className="focus-name">
            <SymbolSwatch shape={satelliteSymbols[focusKind].shape} color={inks[focusKind]} />
            <span>{focus.name}</span>
          </div>
          <div className="focus-key">
            <svg viewBox="0 0 24 6" aria-hidden="true">
              <path d="M2 3H22" stroke={inks[focusKind]} strokeWidth="1.8" strokeLinecap="round" strokeDasharray="0.1 3.6" />
            </svg>
            <span>Orbit</span>
          </div>
          <div className="focus-key">
            {sight === "drawn" ? (
              <>
                <svg viewBox="0 0 24 6" aria-hidden="true">
                  <path d="M1 3H23" stroke={colors.ink} strokeWidth="1.3" strokeDasharray="5 4" />
                </svg>
                <span>Line of sight from {p.sky.site.name}</span>
              </>
            ) : (
              <span>
                {sight === "below"
                  ? "Below your horizon: no line of sight"
                  : "Above your horizon, on the far side of Earth from this view"}
              </span>
            )}
          </div>
          <button onClick={p.onClear}>SHOW ALL SATELLITES ✕</button>
        </div>
      ) : (
      <div className="globe-legend" role="group" aria-label="Satellite classes">
        {p.layers.satellite &&
          ORBIT_CLASSES.filter((kind) => !INACTIVE_CLASSES.has(kind) || counts[kind] > 0).map((kind) => (
            <button
              key={kind}
              aria-pressed={!hidden.has(kind)}
              title={`${hidden.has(kind) ? "Show" : "Hide"} ${orbitLabels[kind].toLowerCase()}`}
              onClick={() => toggle(kind)}
            >
              <SymbolSwatch shape={satelliteSymbols[kind].shape} color={inks[kind]} />
              <span>{orbitLabels[kind]}</span>
              <span className="count">{counts[kind].toLocaleString("en-GB")}</span>
            </button>
          ))}
        <button
          aria-pressed={deepSpace}
          title={
            deep.error ||
            "Spacecraft beyond Earth orbit. Zoom out past the Moon to see those at the Sun–Earth Lagrange points; farther craft point from the chart's edge."
          }
          onClick={() => setDeepSpace((value) => !value)}
        >
          <SymbolSwatch shape={deepSpaceSymbol.shape} color={inks.deep} />
          <span>Deep space</span>
          <span className="count">{deep.error && !deep.data ? "—" : deepCount}</span>
        </button>
      </div>
      )}
    </>
  );
}
