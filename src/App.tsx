import { lazy, useEffect, useMemo, useRef, useState } from "react";
import DeferredPanel from "./DeferredPanel";
import type { DeepSpaceCraft, Layers, SkyObject, Star, View } from "./types";
import {
  createSky,
  horizontalToEquatorial,
  nextNight,
  satellitePosition,
  SATELLITE_MAX_DAYS,
  visibleHighlights,
} from "./sky";
import { clamp, compass, personalView, wrap } from "./projection";
import SkyMap from "./SkyMap";
import { beneath, EARTH_RADIUS_KM, homeCamera, wrapLongitude, zoomCamera, type GlobeCamera } from "./globe";
import { craftCamera, craftPosition, distanceLabel, earthFixedAt } from "./deep-space";
import type { Theme } from "./theme";
import { isMonospaceFont, MONOSPACE_FONTS } from "./fonts";
import { localDateTime, localDay, timeZoneAt, zoneLabel } from "./local-time";
import {
  initialTheme,
  readSatelliteTrails,
  readStarMagnitude,
  saveSatelliteTrails,
  saveStarMagnitude,
  saveTheme,
} from "./preferences";
import { deepFieldLimit, DEEP_MAGNITUDE, OVERVIEW_MAGNITUDE, mergeStars } from "./star-catalogue";
import { horizonAltitude } from "./terrain";
import { LayerSymbol, layerLabels, SectionTitle, signature, type LayerKey } from "./ui";
import { useCatalogue } from "./useCatalogue";
import { useCatalogueView } from "./useCatalogueView";
import { useDeepSpace } from "./useDeepSpace";
import { useDeepStars } from "./useDeepStars";
import { useDialogFocus } from "./useDialogFocus";
import { useGaiaOverview } from "./useGaiaOverview";
import { useHorizonProfile } from "./useHorizonProfile";
import { useLocationWorkflow } from "./useLocationWorkflow";
import { useWorkspaceShortcuts } from "./useWorkspaceShortcuts";
import { useMonospaceFont } from "./useMonospaceFont";
import { useObservingClock } from "./useObservingClock";
import { useSatelliteFeed } from "./useSatelliteFeed";
import { useInactiveSatellites } from "./useInactiveSatellites";
import { useSatelliteSky } from "./useSatelliteSky";
import { useTelescopeSimulator } from "./useTelescopeSimulator";
import AboutDialog from "./AboutDialog";
import LocationDialog from "./LocationDialog";
import ObjectExplorer from "./ObjectExplorer";
const TelescopePanel = lazy(() => import("./TelescopePanel"));
const GlobeMap = lazy(() => import("./GlobeMap"));
import TimeDeck from "./TimeDeck";

/** Kilometres across the chart, in millions once it reaches the Lagrange points. */
const fieldLabel = (km: number) =>
  km >= 1e6 ? `${(km / 1e6).toFixed(1)} MILLION KM` : `${Math.round(km).toLocaleString("en-GB")} KM`;

const LAYER_KEYS: LayerKey[] = ["star", "planet", "galaxy", "satellite", "constellation", "highlights", "grid"];
const HOME_VIEW: View = { mode: "horizon", az: 180, alt: 42, fov: 110 };
const ALL_LAYERS: Layers = { star: true, planet: true, galaxy: true, satellite: true, constellation: true, grid: true };
type ControlPanel = "sky" | "telescope";
type MobilePanel = "sky" | "controls" | "object";

/** Leaving the all-sky projection starts from a level, unrolled horizon view. */
const fromAllSky = (v: View) => (v.mode === "allsky" ? { az: 180, alt: 90, roll: 0 } : {});

/** A search match: a sky object, or a deep-space craft with its position now, if Horizons has one. */
type Result =
  | { object: SkyObject; craft?: undefined }
  | { craft: DeepSpaceCraft; position: [number, number, number] | null; object?: undefined };

export default function App() {
  const [controlPanel, setControlPanel] = useState<ControlPanel>("sky");
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>("sky");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const { font, setFont, fontFamily, fontRevision } = useMonospaceFont();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#22272e" : "#ffffff");
    saveTheme(theme);
  }, [theme]);

  const { catalogue, error: loadError } = useCatalogue();
  const { satellites, data: satelliteData, error: satelliteError, retry: retrySatellites } = useSatelliteFeed();
  const [toast, setToast] = useState("");
  const location = useLocationWorkflow(setToast);
  const { site, open: siteOpen } = location;
  const workspace = useRef<HTMLDivElement>(null);
  const [telescopeVisited, setTelescopeVisited] = useState(false);
  useEffect(() => {
    if (controlPanel === "telescope") setTelescopeVisited(true);
  }, [controlPanel]);
  const clock = useObservingClock();
  const { time } = clock;
  const [view, setView] = useState<View>(HOME_VIEW),
    [layers, setLayers] = useState<Layers>(ALL_LAYERS);
  // The globe keeps its own camera, so the sky view is unchanged on the way back.
  const [globe, setGlobe] = useState(false);
  const [globeCamera, setGlobeCamera] = useState<GlobeCamera>(() => homeCamera(site));
  useEffect(
    () => setGlobeCamera((camera) => ({ ...homeCamera(site), zoom: camera.zoom })),
    [site.lat, site.lon],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null),
    [pinnedStar, setPinnedStar] = useState<Star | null>(null),
    [query, setQuery] = useState(""),
    [searchOpen, setSearchOpen] = useState(false),
    // A deep-space craft chosen in search or on the globe. It is not a sky object, so it is held apart
    // from `selectedId`; choosing one lets go of the other.
    [craftId, setCraftId] = useState<string | null>(null),
    [highlight, setHighlight] = useState(true),
    [highlightLimit, setHighlightLimit] = useState(30),
    [about, setAbout] = useState(false);
  const [starMagnitude, setStarMagnitude] = useState(readStarMagnitude);
  useEffect(() => saveStarMagnitude(starMagnitude), [starMagnitude]);
  const [satelliteTrails, setSatelliteTrails] = useState(readSatelliteTrails);
  useEffect(() => saveSatelliteTrails(satelliteTrails), [satelliteTrails]);
  const [terrainEnabled, setTerrainEnabled] = useState(true);
  const terrain = useHorizonProfile(site, view.mode === "personal" && terrainEnabled);
  const activeTerrain = view.mode === "personal" && terrainEnabled ? terrain.profile : null;

  const timeZone = useMemo(() => timeZoneAt(site.lat, site.lon), [site.lat, site.lon]);
  const localDate = useMemo(
    () => localDateTime(Math.floor(time / 1000) * 1000, timeZone),
    [Math.floor(time / 1000), timeZone],
  );
  const localZoneLabel = useMemo(() => zoneLabel(time, timeZone), [Math.floor(time / 60000), timeZone]);
  const day = useMemo(
    () => localDay(time, timeZone),
    [localDate.year, localDate.month, localDate.day, timeZone],
  );
  // Debris and inactive objects are off by default and downloaded only when switched on.
  const [showInactive, setShowInactive] = useState(false);
  const inactive = useInactiveSatellites(showInactive && layers.satellite);
  const tracked = useMemo(() => {
    if (!showInactive || !inactive.satellites.length) return satellites;
    const active = new Set(satellites.map((s) => s.id));
    return [...satellites, ...inactive.satellites.filter((s) => !active.has(s.id))];
  }, [satellites, showInactive, inactive.satellites]);
  const inactiveCount = tracked.length - satellites.length;
  const satelliteSky = useSatelliteSky(tracked, time, site);
  const date = useMemo(() => new Date(satelliteSky.time), [satelliteSky.time]);
  const catalogueView = useCatalogueView(view);
  const deep = useDeepStars(catalogueView, satelliteSky.time, site, starMagnitude, layers.star);
  const overview = useGaiaOverview(catalogueView, satelliteSky.time, site, starMagnitude, layers.star);
  const chartCatalogue = useMemo(
    () =>
      catalogue
        ? { ...catalogue, stars: mergeStars(catalogue.stars, [...deep.stars, ...overview.stars], pinnedStar) }
        : null,
    [catalogue, deep.stars, overview.stars, pinnedStar],
  );
  const sky = useMemo(() => {
    if (!chartCatalogue) return null;
    const value = createSky(chartCatalogue, satelliteSky.failed ? tracked : [], date, site, false);
    if (!satelliteSky.failed)
      for (const object of satelliteSky.objects) {
        value.objects.push(object);
        value.byId.set(object.id, object);
        if (object.alt > 0) value.count++;
      }
    return value;
  }, [chartCatalogue, tracked, satelliteSky.failed, satelliteSky.objects, date, site]);
  const selected = useMemo(() => {
    const object = sky?.byId.get(selectedId || "") ?? null;
    if (!object?.satellite) return object;
    const detail = satellitePosition(object.satellite, date, site);
    return detail ? { ...object, height: detail.height } : object;
  }, [sky, selectedId, date, site]);
  const highlights = useMemo(
    () => (sky ? visibleHighlights(sky, highlightLimit, layers, starMagnitude) : []),
    [sky, highlightLimit, layers, starMagnitude],
  );
  // On the globe the sky view is out of sight; a selected satellite above the horizon is where to start.
  const heading = globe && selected?.satellite && selected.alt > 0 ? selected : view;
  const sim = useTelescopeSimulator({ sky, date, site, heading, notify: setToast });
  const { tel, aiming, setAiming } = sim;
  const scopeTarget = tel.targetId ? sky?.byId.get(tel.targetId)?.name : undefined;

  // Open on the brightest named star well above the horizon, once the catalogue is in.
  const initialized = useRef(false);
  useEffect(() => {
    if (!sky || initialized.current) return;
    const best = sky.objects
      .filter((o) => o.kind === "star" && o.star?.named && o.alt > 20 && o.mag < 2)
      .sort((a, b) => b.alt - a.alt)[0];
    if (best) {
      setSelectedId(best.id);
      setView((v) =>
        v.mode === "personal"
          ? personalView({ ...v, az: best.az })
          : { ...v, az: best.az, alt: clamp(best.alt, 25, 65) },
      );
    }
    initialized.current = true;
  }, [sky]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  useWorkspaceShortcuts({
    workspace, modalOpen: siteOpen || about, zoom,
    turn: globe
      ? (degrees) => setGlobeCamera((camera) => ({ ...camera, lon: wrapLongitude(camera.lon + degrees) }))
      : view.mode === "personal"
        ? (degrees) => setView((v) => ({ ...v, az: wrap(v.az + degrees) }))
        : undefined,
    stop: sim.stop,
    search: () => {
      document.getElementById("object-search")?.focus();
      setSearchOpen(true);
    },
    escape: () => {
      setAiming(false);
      setSearchOpen(false);
      setCraftId(null);
      if (globe && selected?.satellite) clearSelection();
    },
  });
  useDialogFocus(siteOpen || about, () => {
    location.close();
    setAbout(false);
  });

  function zoom(factor: number) {
    if (globe) return setGlobeCamera((camera) => zoomCamera(camera, 1 / factor));
    setView((v) =>
      v.mode === "personal"
        ? personalView(v, v.fov * factor)
        : { ...v, ...fromAllSky(v), mode: "horizon", fov: clamp((v.mode === "allsky" ? 150 : v.fov) * factor, 0.1, 170) },
    );
  }
  const resetView = () =>
    globe ? setGlobeCamera(homeCamera(site)) : setView((v) => (v.mode === "personal" ? personalView(v, 90) : { ...v, fov: 110, alt: 42, roll: 0, mode: "horizon" }));
  const zoomToDeepField = () =>
    setView((v) =>
      v.mode === "personal"
        ? personalView(v, deepFieldLimit(starMagnitude))
        : { ...v, mode: "horizon", fov: deepFieldLimit(starMagnitude), ...fromAllSky(v) },
    );
  /** Bring an object to the chart centre; catalogue stars keep the field narrow enough to stay loaded. */
  function centreView(o: SkyObject, maxAlt: number, minField: number) {
    setView((v) =>
      v.mode === "personal"
        ? personalView({ ...v, az: o.az, alt: o.alt })
        : {
            ...v,
            mode: "horizon",
            az: o.az,
            alt: clamp(o.alt, -30, maxAlt),
            fov: o.star?.source ? Math.min(v.fov, deepFieldLimit(starMagnitude)) : Math.max(minField, v.fov),
          },
    );
  }
  function clearSelection() {
    setSelectedId(null);
    setPinnedStar(null);
    setCraftId(null);
  }
  /** Turn the globe to put a satellite in the middle, at the current zoom. */
  function centreGlobe(o: SkyObject) {
    const point = beneath(o.ecf!);
    setGlobeCamera((camera) => ({ ...camera, lat: point.lat, lon: point.lon }));
  }
  function select(o: SkyObject, center = false, showDetails = true) {
    setPinnedStar(o.star?.source === "Gaia DR3" ? o.star : null);
    setSelectedId(o.id);
    setCraftId(null);
    setQuery("");
    setSearchOpen(false);
    if (showDetails) setMobilePanel("object");
    if (center) {
      if (globe && o.ecf) return centreGlobe(o);
      // Only satellites are on the globe; anything else is found in the sky.
      setGlobe(false);
      centreView(o, 85, 20);
      if (o.alt < 0) setToast(`${o.name} is below your horizon at this time.`);
    }
  }
  /** Make a deep-space craft the selection, in place of any sky object, and show it in the explorer. */
  function selectCraft(id: string, showDetails = true) {
    setSelectedId(null);
    setPinnedStar(null);
    setCraftId(id);
    if (showDetails) setMobilePanel("object");
  }
  /** A craft is only on the globe: turn it to see the craft side-on, far enough out to take it in. */
  function centreCraft(position: [number, number, number]) {
    setGlobe(true);
    setGlobeCamera((camera) => craftCamera(camera, earthFixedAt(date)(position)));
  }
  function findCraft(craft: DeepSpaceCraft, position: [number, number, number] | null) {
    setQuery("");
    setSearchOpen(false);
    if (!position) return setToast(`JPL Horizons has no position for ${craft.name} at this time.`);
    selectCraft(craft.id);
    centreCraft(position);
  }
  function choose(result: Result) {
    if (result.craft) findCraft(result.craft, result.position);
    else select(result.object, true);
  }
  function aim(az: number, alt: number) {
    if (alt < 0) {
      setToast("Choose a target above the horizon.");
      return;
    }
    if (activeTerrain && alt < horizonAltitude(activeTerrain, az)) {
      setToast("That direction is behind the mountain skyline.");
      return;
    }
    const eq = horizontalToEquatorial(az, alt, date, site);
    sim.slew(eq.ra, eq.dec);
  }
  /** On the globe a target is a satellite: a click on empty space gives no direction from the observer. */
  function aimAtSatellite(o: SkyObject | null) {
    if (!o) return setToast("Choose a satellite to slew to. To aim anywhere in the sky, use a sky view.");
    select(o, false, false);
    sim.slew(o.ra, o.dec, o.id);
  }
  function centreGlobeOnTelescope() {
    const target = tel.targetId ? sky?.byId.get(tel.targetId) : undefined;
    if (target?.ecf) centreGlobe(target);
    else setGlobeCamera((camera) => ({ ...homeCamera(site), zoom: camera.zoom }));
    setMobilePanel("sky");
  }
  function zoomToTelescopeField() {
    const h = sim.horizontal;
    setGlobe(false);
    if (h)
      setView((v) =>
        v.mode === "personal"
          ? personalView({ ...v, az: h.az, alt: h.alt }, Math.max(0.15, tel.width * 5))
          : { mode: "horizon", az: h.az, alt: h.alt, fov: Math.max(0.15, tel.width * 5) },
      );
    setMobilePanel("sky");
  }

  const counts = useMemo(() => {
    const c = { star: 0, planet: 0, galaxy: 0, satellite: 0 };
    sky?.objects
      .filter((o) => o.alt >= 0 && (o.kind !== "star" || o.mag <= starMagnitude))
      .forEach((o) => {
        c[o.kind === "nebula" || o.kind === "cluster" ? "galaxy" : o.kind]++;
      });
    return c;
  }, [sky, starMagnitude]);
  // Search finds the deep-space craft too, so their positions load once it is opened.
  const deepSpace = useDeepSpace(globe || searchOpen);
  const selectedCraft = useMemo(() => {
    const data = deepSpace.data,
      index = data?.craft.findIndex((craft) => craft.id === craftId) ?? -1;
    return data && index >= 0 ? { craft: data.craft[index], position: craftPosition(data, index, date.getTime()) } : null;
  }, [deepSpace.data, craftId, date]);
  const results = useMemo((): Result[] => {
    if (!sky || !query.trim()) return [];
    const norm = (s: string) => s.toLowerCase().replace(/\s/g, "");
    const q = norm(query);
    const rank = (names: string[]) => {
      const n = names.map(norm);
      return n.some((x) => x === q) ? 100 : n.some((x) => x.startsWith(q)) ? 80 : n.some((x) => x.includes(q)) ? 20 : 0;
    };
    const data = deepSpace.data;
    // Craft have no magnitude; at an equal score they follow the sky objects.
    return [
      ...sky.objects.map((o) => ({
        result: { object: o } as Result,
        score: rank([o.name, o.id, o.catalogue || "", o.star?.hip ? "HIP " + o.star.hip : ""]),
        mag: o.mag,
      })),
      ...(data?.craft ?? []).map((craft, i) => ({
        result: { craft, position: craftPosition(data!, i, sky.time.getTime()) } as Result,
        score: rank([craft.name, craft.id]),
        mag: Infinity,
      })),
    ]
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || (a.mag === b.mag ? 0 : a.mag < b.mag ? -1 : 1))
      .slice(0, 12)
      .map((x) => x.result);
  }, [sky, query, deepSpace.data]);
  const satelliteHidden = satelliteData && !sky?.objects.some((o) => o.kind === "satellite");
  const hemisphere = (value: number, positive: string, negative: string) => (value >= 0 ? positive : negative);

  return (
    <div className="app-shell" ref={workspace}>
      <header className="masthead">
        <div className="earth-time">
          <span className="eyebrow" title={timeZone}>
            {localZoneLabel}
          </span>
          <span className="clock">
            {String(localDate.hour).padStart(2, "0")}:{String(localDate.minute).padStart(2, "0")}:
            {String(localDate.second).padStart(2, "0")}
          </span>
          <span className="date-label">{localDate.toPlainDate().toString()}</span>
        </div>
        <div className="brand">
          <h1>STARMAP</h1>
        </div>
        <button className="location-top" onClick={location.show}>
          <span className="eyebrow">LOCATION</span>
          <span>{site.name.toUpperCase()} ↗</span>
          <small>
            {Math.abs(site.lat).toFixed(3)}°{hemisphere(site.lat, "N", "S")} &nbsp;{" "}
            {Math.abs(site.lon).toFixed(3)}°{hemisphere(site.lon, "E", "W")}
          </small>
        </button>
        <button
          className="theme-toggle"
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        >
          {theme === "dark" ? "☼ LIGHT" : "◐ DARK"}
        </button>
      </header>
      <nav className="mobile-tabs" aria-label="Workspace panels">
        {(["sky", "controls", "object"] as const).map((tab) => (
          <button className={mobilePanel === tab ? "active" : ""} key={tab} onClick={() => setMobilePanel(tab)}>
            {tab.toUpperCase()}
          </button>
        ))}
      </nav>
      <main className={`workspace mobile-${mobilePanel}`}>
        <aside className="left-rail">
          <label className="field-label font-picker">
            MONOSPACE FONT
            <select
              aria-label="Monospace font"
              value={font}
              title="Uses locally installed fonts, with a system monospace fallback."
              onChange={(event) => {
                if (isMonospaceFont(event.target.value)) setFont(event.target.value);
              }}
            >
              {MONOSPACE_FONTS.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </label>
          <div className="control-panel-tabs" role="group" aria-label="Control panel">
            <button aria-pressed={controlPanel === "sky"} className={controlPanel === "sky" ? "active" : ""} onClick={() => setControlPanel("sky")}>SKY</button>
            <button aria-pressed={controlPanel === "telescope"} className={controlPanel === "telescope" ? "active" : ""} onClick={() => setControlPanel("telescope")}>TELESCOPE</button>
          </div>
          <div className="sky-controls" hidden={controlPanel !== "sky"}>
            <section>
              <SectionTitle n="01">OBSERVATION</SectionTitle>
              <button className="location-card" onClick={location.show}>
                <span className="location-address">{site.name}</span>
                <span className="location-edit">EDIT ↗</span>
              </button>
              <p className="small-note">
                {site.preview
                  ? "Set your location to see your own sky."
                  : `${Math.abs(site.lat).toFixed(4)}° ${hemisphere(site.lat, "N", "S")} / ${Math.abs(site.lon).toFixed(4)}° ${hemisphere(site.lon, "E", "W")}`}
              </p>
              <div className="two-buttons">
                <button
                  onClick={() => {
                    location.show();
                    location.locate();
                  }}
                >
                  ◎ LOCATE ME
                </button>
                <button
                  onClick={() => {
                    clock.preview(nextNight(date, site).getTime());
                    setToast("Previewing the next evening after nautical twilight.");
                  }}
                >
                  TONIGHT ↗
                </button>
              </div>
            </section>
            <section>
              <SectionTitle
                n="02"
                aside={
                  <span title="Counts cover the loaded catalogue above the horizon">
                    {starMagnitude > 7.5 ? "LOADED ↑" : "ABOVE HORIZON"}
                  </span>
                }
              >
                SKY LAYERS
              </SectionTitle>
              <div className="layer-list" role="group" aria-label="Sky layers">
                {LAYER_KEYS.map((k) => (
                  <label className="layer-row" key={k}>
                    <input
                      type="checkbox"
                      aria-label={layerLabels[k]}
                      checked={k === "highlights" ? highlight : layers[k]}
                      onChange={(e) =>
                        k === "highlights" ? setHighlight(e.target.checked) : setLayers((l) => ({ ...l, [k]: e.target.checked }))
                      }
                    />
                    <span className={`object-symbol ${k}`} aria-hidden="true"><LayerSymbol kind={k} /></span>
                    <span>{layerLabels[k]}</span>
                    {(k === "star" || k === "planet" || k === "galaxy" || k === "satellite") && (
                      <span className="count" aria-hidden="true">{String(counts[k]).padStart(2, "0")}</span>
                    )}
                  </label>
                ))}
              </div>
              <div className="satellite-trails-control">
                <span id="satellite-trails-label">Satellite trails</span>
                <div role="group" aria-labelledby="satellite-trails-label">
                  <button aria-pressed={satelliteTrails} disabled={!layers.satellite} onClick={() => setSatelliteTrails(true)}>ALL</button>
                  <button aria-pressed={!satelliteTrails} disabled={!layers.satellite} onClick={() => setSatelliteTrails(false)}>NONE</button>
                </div>
              </div>
              <div className="satellite-trails-control">
                <span id="inactive-objects-label">Debris &amp; inactive</span>
                <div role="group" aria-labelledby="inactive-objects-label">
                  <button aria-pressed={showInactive} disabled={!layers.satellite} onClick={() => setShowInactive(true)}>SHOW</button>
                  <button aria-pressed={!showInactive} disabled={!layers.satellite} onClick={() => setShowInactive(false)}>HIDE</button>
                </div>
              </div>
              {showInactive && layers.satellite && (
                <p className="small-note inactive-status" role="status">
                  {inactive.error ? (
                    <>
                      {inactive.error} <button onClick={inactive.retry}>RETRY ↗</button>
                    </>
                  ) : inactive.loading && !inactiveCount ? (
                    "Loading debris and inactive objects…"
                  ) : (
                    `${inactiveCount.toLocaleString("en-GB")} more tracked objects: debris, rocket bodies and inactive satellites, from ${inactive.source}.`
                  )}
                </p>
              )}
              <div className={`star-cutoff ${layers.star ? "" : "disabled"}`}>
                <div className="range-heading">
                  <label htmlFor="star-magnitude">Faintest star</label>
                  <output htmlFor="star-magnitude">MAG {starMagnitude.toFixed(1)}</output>
                </div>
                <input
                  id="star-magnitude"
                  aria-label="Faintest displayed star magnitude"
                  type="range"
                  min="-1.5"
                  max={DEEP_MAGNITUDE}
                  step="0.1"
                  disabled={!layers.star}
                  value={starMagnitude}
                  aria-valuetext={`Magnitude ${starMagnitude.toFixed(1)} and brighter`}
                  onChange={(e) => setStarMagnitude(+e.target.value)}
                />
                <div className="range-labels">
                  <span>BRIGHTER</span>
                  <span>FAINTER</span>
                </div>
                {layers.star && starMagnitude > 7.5 && (
                  <div className="deep-star-status small-note" role="status">
                    {overview.error ? (
                      <>{overview.error} <button onClick={overview.retry}>RETRY OVERVIEW ↗</button></>
                    ) : overview.loading ? (
                      "Loading Gaia whole-sky layer…"
                    ) : !deep.eligible ? (
                      <>
                        Gaia whole-sky layer loaded through G {Math.min(starMagnitude, OVERVIEW_MAGNITUDE).toFixed(1)}.
                        {overview.simplified && " Crowded stars are simplified at this zoom."}
                        {starMagnitude > OVERVIEW_MAGNITUDE && (
                          <>
                            {" "}Zoom to {deepFieldLimit(starMagnitude)}° for stars through G {starMagnitude.toFixed(1)}.
                            <button onClick={zoomToDeepField}>ZOOM FOR FAINT STARS ↗</button>
                          </>
                        )}
                      </>
                    ) : deep.error ? (
                      <>{deep.error} <button onClick={deep.retry}>RETRY GAIA ↗</button></>
                    ) : deep.loading ? (
                      "Loading faint stars for this field…"
                    ) : deep.truncated ? (
                      "Dense field: Gaia returned the brightest 6,000 entries. Zoom closer to load the fainter ones."
                    ) : (
                      "Gaia field loaded. Brightness uses Gaia’s G band; it differs from visual magnitude."
                    )}
                  </div>
                )}
              </div>
              {satelliteError && (
                <p className="small-note" role="status">
                  {satelliteData ? "Orbital refresh failed. Keeping the last loaded data. " : "Satellites unavailable. "}
                  {satelliteError} <button onClick={retrySatellites}>RETRY SATELLITES ↗</button>
                </p>
              )}
              {satelliteHidden && (
                <p className="small-note">
                  Satellite predictions unavailable for this date. Choose a date within {SATELLITE_MAX_DAYS} days of the orbit data.
                </p>
              )}
            </section>
            <section>
              <SectionTitle n="03">HIGHLIGHTS</SectionTitle>
              <div className="range-heading">
                <span>Prominent Items</span>
                <strong>{highlightLimit}</strong>
              </div>
              <input
                aria-label="Highlight limit"
                type="range"
                min="20"
                max="100"
                step="5"
                value={highlightLimit}
                onChange={(e) => setHighlightLimit(+e.target.value)}
              />
              <div className="range-labels">
                <span>20 / QUIET</span>
                <span>100 / EXPLORE</span>
              </div>
              <p className="small-note">Labels adapt to the available space.</p>
              <div className="suggestions">
                {highlights.slice(0, 4).map((o) => (
                  <button key={o.id} onClick={() => select(o, true)}>
                    <span>
                      {signature(o.kind, o.body)} {o.catalogue || o.name}
                    </span>
                    <span>{Math.round(o.alt)}° ↗</span>
                  </button>
                ))}
              </div>
            </section>
          </div>
          {(telescopeVisited || controlPanel === "telescope") && (
            <DeferredPanel label="Telescope controls" hidden={controlPanel !== "telescope"}>
          <TelescopePanel
            hidden={controlPanel !== "telescope"}
            sim={sim}
            selected={selected}
            terrain={activeTerrain}
            date={date}
            site={site}
            onSlewToSelected={() => {
              if (selected) sim.slew(selected.ra, selected.dec, selected.id);
              setMobilePanel("sky");
            }}
            onPlaceTarget={() => {
              setAiming(!aiming);
              setMobilePanel("sky");
            }}
            onZoomToField={zoomToTelescopeField}
            onCentreGlobe={globe ? centreGlobeOnTelescope : undefined}
          />
            </DeferredPanel>
          )}
          <button className="about-link" onClick={() => setAbout(true)}>
            ABOUT / DATA & CONTROLS ↗
          </button>
        </aside>
        <section className={`sky-stage ${globe ? "globe-stage" : view.mode === "personal" ? "personal-stage" : ""}`}>
          <div className="stage-top">
            <div className="view-switch" role="group" aria-label="Sky projection">
              {([
                ["personal", "OBSERVER VIEW", (v: View): View => personalView(v, 90)],
                ["horizon", "HORIZON", (v: View): View => ({ ...v, mode: "horizon" })],
                ["allsky", "ALL SKY", (v: View): View => ({ ...v, mode: "allsky" })],
              ] as const).map(([mode, label, next]) => {
                const active = !globe && view.mode === mode;
                return (
                  <button
                    key={mode}
                    className={active ? "active" : ""}
                    aria-pressed={active}
                    onClick={() => {
                      setGlobe(false);
                      setView(next);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
              <button className={globe ? "active" : ""} aria-pressed={globe} onClick={() => setGlobe(true)}>
                GLOBE
              </button>
            </div>
          </div>
          <div className="search-box">
            <span aria-hidden="true">⌕</span>
            <input
              id="object-search"
              aria-label="Search sky objects"
              placeholder="Find"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && results[0]) choose(results[0]);
                if (e.key === "Escape") setSearchOpen(false);
              }}
            />
            <kbd>/</kbd>
            {searchOpen && query && (
              <div className="search-results">
                {results.length ? (
                  results.map((r) =>
                    r.craft ? (
                      <button key={`craft:${r.craft.id}`} onClick={() => choose(r)}>
                        <span>
                          ◎ {r.craft.name} {r.craft.region ? `/ SUN–EARTH ${r.craft.region}` : "/ DEEP SPACE"}
                        </span>
                        <small>{r.position ? distanceLabel(Math.hypot(...r.position)) : "NO POSITION NOW"}</small>
                      </button>
                    ) : (
                      <button key={r.object.id} onClick={() => choose(r)}>
                        <span>
                          {signature(r.object.kind, r.object.body)} {r.object.name}{" "}
                          {r.object.catalogue && r.object.name !== r.object.catalogue ? `/ ${r.object.catalogue}` : ""}
                        </span>
                        <small>{r.object.alt >= 0 ? `${Math.round(r.object.alt)}° UP` : "BELOW HORIZON"}</small>
                      </button>
                    ),
                  )
                ) : (
                  <p>No match in this catalogue.</p>
                )}
              </div>
            )}
          </div>
          <div className="map-area">
            {sky && globe ? (
              <DeferredPanel label="Globe" className="deferred-chart">
              <GlobeMap
                theme={theme}
                fontFamily={fontFamily}
                fontRevision={fontRevision}
                sky={sky}
                camera={globeCamera}
                setCamera={setGlobeCamera}
                layers={layers}
                orbits={satelliteTrails}
                showHighlights={highlight}
                selected={selected}
                // In the Telescope tab, phones stay on the globe so a second tap can slew.
                select={controlPanel === "telescope" ? (o) => select(o, false, false) : (o) => select(o)}
                onDoubleSelect={controlPanel === "telescope" ? (o) => sim.slew(o.ra, o.dec, o.id) : undefined}
                onClear={clearSelection}
                telescope={tel}
                aim={aiming ? aimAtSatellite : undefined}
                deep={deepSpace}
                craft={craftId}
                selectCraft={controlPanel === "telescope" ? (id) => selectCraft(id, false) : (id) => selectCraft(id)}
              />
              </DeferredPanel>
            ) : sky ? (
              <SkyMap
                theme={theme}
                fontFamily={fontFamily}
                fontRevision={fontRevision}
                sky={sky}
                view={view}
                setView={setView}
                layers={layers}
                satelliteTrails={satelliteTrails}
                highlights={highlights}
                selected={selected}
                // In the Telescope tab, phones stay on the chart so a second tap can slew.
                select={controlPanel === "telescope" ? (o) => select(o, false, false) : select}
                onDoubleSelect={controlPanel === "telescope" ? (o) => sim.slew(o.ra, o.dec, o.id) : undefined}
                telescope={tel}
                aiming={aiming}
                aim={aim}
                showHighlights={highlight}
                terrain={activeTerrain}
                starMagnitude={starMagnitude}
              />
            ) : (
              <div className="loading-message">
                {loadError || "Mapping the stars…"}
                {loadError && <button onClick={() => window.location.reload()}>RETRY</button>}
              </div>
            )}
            {globe ? (
              <div className="map-readout">
                <span className="sky-condition">EARTH ORBIT</span>
                <span>
                  CENTRE {Math.abs(globeCamera.lat).toFixed(1)}°{hemisphere(globeCamera.lat, "N", "S")}{" "}
                  {Math.abs(globeCamera.lon).toFixed(1)}°{hemisphere(globeCamera.lon, "E", "W")}
                </span>
                <span>FIELD {fieldLabel((2 * EARTH_RADIUS_KM) / globeCamera.zoom)}</span>
                {sim.horizontal && (
                  <span>
                    SCOPE AZ {sim.horizontal.az.toFixed(1)}° ALT {sim.horizontal.alt.toFixed(1)}°
                  </span>
                )}
                {sim.horizontal && scopeTarget && (
                  <span>
                    {tel.moving ? "SLEWING TO" : "TRACKING"} {scopeTarget.toUpperCase()}
                  </span>
                )}
              </div>
            ) : (
              <div className="map-readout">
                <span className="sky-condition">
                  {sky ? (sky.sunAltitude >= 0 ? "DAYLIGHT" : sky.sunAltitude > -18 ? "TWILIGHT" : "NIGHT SKY") : "ACQUIRING SKY"}
                </span>
                <span>
                  {view.mode === "personal" ? "FACING" : "AZ"} {view.az.toFixed(1)}°
                </span>
                {view.mode !== "personal" && <span>ALT {view.alt.toFixed(1)}°</span>}
                <span>FIELD {view.mode === "allsky" ? "180" : view.fov.toFixed(view.fov < 10 ? 2 : 0)}°</span>
              </div>
            )}
            {!globe && view.mode === "personal" && (
              <div className="heading-controls" role="group" aria-label="Direction you are facing">
                <button aria-label="Turn left 15 degrees" onClick={() => setView((v) => ({ ...v, az: wrap(v.az - 15) }))}>
                  ←
                </button>
                <span aria-live="polite">
                  {compass(view.az)} · {view.az.toFixed(0)}°
                </span>
                <button aria-label="Turn right 15 degrees" onClick={() => setView((v) => ({ ...v, az: wrap(v.az + 15) }))}>
                  →
                </button>
              </div>
            )}
            {!globe && view.mode === "personal" && (
              <div className="terrain-controls">
                <button aria-pressed={terrainEnabled} onClick={() => setTerrainEnabled((v) => !v)}>
                  MOUNTAINS {terrainEnabled ? "ON" : "OFF"}
                </button>
                {terrainEnabled && <span role="status">{terrain.profile ? "" : terrain.message || "TRACING SKYLINE…"}</span>}
                {terrainEnabled && terrain.message && <button onClick={terrain.retry}>RETRY</button>}
              </div>
            )}
            <div className="zoom-controls">
              <button aria-label="Zoom in" onClick={() => zoom(0.6)}>
                +
              </button>
              <button aria-label="Zoom out" onClick={() => zoom(1.6)}>
                −
              </button>
              <button aria-label="Reset sky view" onClick={resetView}>
                ↺
              </button>
            </div>
            {!globe && sky && sky.sunAltitude > 0 && (
              <div className="daylight-note">SUN {sky.sunAltitude.toFixed(0)}° ABOVE HORIZON / STARS SHOWN FOR PLANNING</div>
            )}
          </div>
          <div className="map-caption">
            <span>
              {globe
                ? aiming
                  ? "CLICK A SATELLITE TO SLEW THE TELESCOPE"
                  : controlPanel === "telescope" && tel.connected
                    ? "DOUBLE-CLICK A SATELLITE TO SLEW · DRAG TO TURN · SCROLL TO ZOOM"
                    : "DRAG TO TURN · SCROLL TO ZOOM · CLICK A SATELLITE TO EXPLORE"
                : aiming
                ? "CLICK OR DRAG TO PLACE A SLEW TARGET"
                : tel.connected
                  ? "DRAG THE RETICLE TO SLEW · SCROLL TO ZOOM"
                  : view.mode === "personal"
                    ? "DRAG OR ← → TO TURN · SCROLL TO ZOOM"
                    : "DRAG TO LOOK · SCROLL TO ZOOM · CLICK TO EXPLORE"}
            </span>
            <span>{highlight ? "HIGHLIGHTS ON" : "HIGHLIGHTS OFF"}</span>
          </div>
        </section>
        <ObjectExplorer
          selected={selected}
          craft={selectedCraft}
          onCentreCraft={() => {
            if (selectedCraft?.position) centreCraft(selectedCraft.position);
            setMobilePanel("sky");
          }}
          catalogue={catalogue}
          stars={chartCatalogue?.stars ?? catalogue?.stars ?? []}
          terrain={activeTerrain}
          starMagnitude={starMagnitude}
          date={date}
          site={site}
          onTelescope={() => {
            setControlPanel("telescope");
            setMobilePanel("controls");
          }}
          centreLabel={globe && selected?.ecf ? "CENTRE ON GLOBE" : undefined}
          onCentre={() => {
            if (selected && globe && selected.ecf) centreGlobe(selected);
            else if (selected) {
              setGlobe(false);
              centreView(selected, 89, 12);
            }
            setMobilePanel("sky");
          }}
        />
      </main>
      <TimeDeck
        clock={clock}
        timeZone={timeZone}
        zoneLabel={localZoneLabel}
        localDate={localDate}
        day={day}
        siteName={site.name}
        notify={setToast}
      />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {siteOpen && <LocationDialog workflow={location} />}
      {about && (
        <AboutDialog
          fetchedAt={satelliteData?.fetchedAt}
          satnogsFetchedAt={satelliteData?.satnogs?.fetchedAt}
          onClose={() => setAbout(false)}
        />
      )}
    </div>
  );
}
