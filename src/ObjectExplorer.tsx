import { lazy } from "react";
import DeferredPanel from "./DeferredPanel";
import { craftSky, distanceLabel as craftDistance, lightTime } from "./deep-space";
import { formatDec, formatRA } from "./projection";
import { describeSatellite, ownerNames } from "./satellite-info";
import { detailFact, distanceLabel, planetFacts } from "./sky";
import { horizonAltitude } from "./terrain";
import type { Catalogue, DeepSpaceCraft, SatnogsMetadata, Site, SkyObject, Star, TerrainProfile } from "./types";
import { kindLabel, SectionTitle, signature } from "./ui";

const EarthOrbit = lazy(() => import("./Neighbourhood").then((module) => ({ default: module.EarthOrbit })));
const GalaxyContext = lazy(() => import("./Neighbourhood").then((module) => ({ default: module.GalaxyContext })));
const SolarSystem = lazy(() => import("./Neighbourhood").then((module) => ({ default: module.SolarSystem })));
const StarNeighbourhood = lazy(() => import("./Neighbourhood").then((module) => ({ default: module.StarNeighbourhood })));

const megahertz = (hertz: number) => `${(hertz / 1e6).toFixed(3)} MHz`;

/** SatNOGS DB's record: what an observer can listen for, and where the orbit came from. */
function SatnogsDetails({ satnogs }: { satnogs: SatnogsMetadata }) {
  return (
    <div className="satnogs-details">
      <div className="diagram-label">
        <span>RADIO / SATNOGS DB</span>
        <span>{satnogs.transmitters ? `${satnogs.transmitters} LIVE TRANSMITTER${satnogs.transmitters > 1 ? "S" : ""}` : "NO LIVE TRANSMITTER"}</span>
      </div>
      {satnogs.downlinks.length > 0 && (
        <ul className="downlinks" aria-label="Live downlinks">
          {satnogs.downlinks.map((link) => (
            <li key={`${link.frequency}-${link.mode}`}>
              <strong>{megahertz(link.frequency)}</strong>
              <span>{link.mode || "—"}</span>
              {link.description && <small>{link.description}</small>}
            </li>
          ))}
        </ul>
      )}
      <div className="object-stats">
        <div>
          <span>STATUS</span>
          <strong>{satnogs.status || "Not recorded"}</strong>
        </div>
        {satnogs.operator && (
          <div>
            <span>OPERATOR</span>
            <strong>{satnogs.operator}</strong>
          </div>
        )}
        <div>
          <span>ORBIT SOURCE</span>
          <strong>{satnogs.orbitSource ? `SatNOGS DB / ${satnogs.orbitSource}` : "CelesTrak"}</strong>
        </div>
      </div>
      <div className="satellite-sources">
        <a href={`https://db.satnogs.org/satellite/${satnogs.id}`} target="_blank" rel="noreferrer">
          SATNOGS DB ↗
        </a>
        {satnogs.website && (
          <a href={satnogs.website} target="_blank" rel="noreferrer">
            WEBSITE ↗
          </a>
        )}
      </div>
    </div>
  );
}

/** A deep-space craft and its geocentric J2000 position at the chart time, null outside the Horizons samples. */
export interface SelectedCraft {
  craft: DeepSpaceCraft;
  position: [number, number, number] | null;
}

/** A craft beyond Earth orbit: where JPL Horizons puts it, and where that is in the observer's sky. */
function CraftDetails({ craft, position, date, site, onCentre }: SelectedCraft & { date: Date; site: Site; onCentre: () => void }) {
  const km = position && Math.hypot(...position);
  const sky = position && craftSky(position, date, site);
  return (
    <>
      <div className="object-heading">
        <span className="eyebrow">DEEP-SPACE CRAFT / HORIZONS {craft.id}</span>
        <h2>{craft.name}</h2>
        {sky && (
          <div className="visibility">
            <span className={sky.alt >= 0 ? "visible-mark" : "below-mark"}>
              {sky.alt >= 0 ? "↑ ABOVE HORIZON" : "↓ BELOW HORIZON"}
            </span>
            <span>{sky.alt.toFixed(1)}°</span>
          </div>
        )}
      </div>
      <div className="object-stats">
        <div>
          <span>DISTANCE FROM EARTH</span>
          <strong>{km ? craftDistance(km) : "No position now"}</strong>
        </div>
        <div>
          <span>WHERE IT WORKS</span>
          <strong>{craft.region ? `Sun–Earth ${craft.region}` : "Deep space"}</strong>
        </div>
        {km && (
          <div>
            <span>ONE-WAY LIGHT TIME</span>
            <strong>{lightTime(km)}</strong>
          </div>
        )}
        <div>
          <span>POSITION SOURCE</span>
          <strong>JPL Horizons</strong>
        </div>
      </div>
      <p className="object-fact">
        {!position
          ? `JPL Horizons has no position for ${craft.name} at this time.`
          : craft.region
            ? `${craft.name} orbits the Sun–Earth ${craft.region} point, about 1.5 million km from Earth ${craft.region === "L1" ? "towards" : "away from"} the Sun.`
            : `${craft.name} is far beyond Earth orbit: on the globe it is marked at the chart's edge, pointing the way.`}
      </p>
      {position && (
        <div className="object-actions">
          <button onClick={onCentre}>CENTRE ON GLOBE</button>
        </div>
      )}
      {sky && (
        <div className="coordinate-row">
          <span>RA {formatRA(sky.ra)}</span>
          <span>DEC {formatDec(sky.dec)}</span>
        </div>
      )}
    </>
  );
}

interface Props {
  selected: SkyObject | null;
  /** A deep-space craft chosen in search or on the globe; it takes the place of `selected`. */
  craft: SelectedCraft | null;
  /** Turn the globe to show the selected craft. */
  onCentreCraft: () => void;
  catalogue: Catalogue | null;
  /** The plotted stars, including loaded Gaia entries, for the neighbourhood diagram. */
  stars: Star[];
  terrain: TerrainProfile | null;
  starMagnitude: number;
  date: Date;
  site: Site;
  onTelescope: () => void;
  onCentre: () => void;
  /** Where the centre action points the chart, e.g. the globe for a satellite. */
  centreLabel?: string;
}

/** The right rail: facts, coordinates and a context diagram for the selected object. */
export default function ObjectExplorer(p: Props) {
  const { selected } = p;
  const constellation = selected?.star
    ? p.catalogue?.constellations.features.find((f) => f.id === selected.star!.con)?.properties.name
    : null;
  return (
    <aside className="right-rail">
      <SectionTitle n="05" aside={<span>{p.craft ? "◎" : selected ? signature(selected.kind, selected.body) : "⌖"}</span>}>
        OBJECT EXPLORER
      </SectionTitle>
      {p.craft ? (
        <CraftDetails {...p.craft} date={p.date} site={p.site} onCentre={p.onCentreCraft} />
      ) : selected ? (
        <>
          <div className="object-heading">
            <span className="eyebrow">
              {kindLabel(selected)}{" "}
              {selected.catalogue ? `/ ${selected.catalogue}` : selected.star?.hip ? `/ HIP ${selected.star.hip}` : ""}
            </span>
            <h2 className={selected.star?.source ? "catalogue-star-name" : undefined}>{selected.name}</h2>
            <div className="visibility">
              <span className={selected.alt >= 0 ? "visible-mark" : "below-mark"}>
                {selected.alt >= 0 ? "↑ ABOVE HORIZON" : "↓ BELOW HORIZON"}
              </span>
              <span>{selected.alt.toFixed(1)}°</span>
            </div>
          </div>
          <div className="object-stats">
            <div>
              <span>DISTANCE FROM EARTH</span>
              <strong>{distanceLabel(selected)}</strong>
            </div>
            <div>
              <span>APPARENT MAGNITUDE{selected.star?.band ? " / G" : ""}</span>
              <strong>{selected.kind === "satellite" ? "Not modelled" : selected.mag.toFixed(2)}</strong>
            </div>
            {selected.star && (
              <>
                <div>
                  <span>CONSTELLATION</span>
                  <strong>{constellation || selected.star.con || "—"}</strong>
                </div>
                <div>
                  <span>SPECTRAL CLASS</span>
                  <strong>{selected.star.spec || "Not catalogued"}</strong>
                </div>
              </>
            )}
            {selected.body && (
              <div>
                <span>RADIUS / APPROX.</span>
                <strong>{planetFacts[selected.body].radius.toLocaleString()} km</strong>
              </div>
            )}
            {selected.kind === "satellite" && selected.satellite && (
              <>
                <div>
                  <span>OBJECT TYPE</span>
                  <strong>{describeSatellite(selected.satellite).label}</strong>
                </div>
                <div>
                  <span>OWNER / COUNTRY</span>
                  <strong>
                    {ownerNames[selected.satellite.metadata?.owner || ""] ||
                      selected.satellite.metadata?.owner ||
                      selected.satellite.satnogs?.countries ||
                      "Not catalogued"}
                  </strong>
                </div>
                <div>
                  <span>LAUNCHED</span>
                  <strong>{selected.satellite.metadata?.launchDate || "Not catalogued"}</strong>
                </div>
                <div>
                  <span>ORBITAL ALTITUDE</span>
                  <strong>{selected.height?.toFixed(0)} km</strong>
                </div>
                <div>
                  <span>ORBITAL SPEED</span>
                  <strong>{selected.velocity?.toFixed(2)} km/s</strong>
                </div>
                <div>
                  <span>ILLUMINATION / APPROX.</span>
                  <strong>{selected.sunlit ? "Sunlit" : "In Earth’s shadow"}</strong>
                </div>
              </>
            )}
            {(selected.diameter || selected.angularDiameter) && (
              <div>
                <span>ANGULAR SIZE</span>
                <strong>
                  {selected.angularDiameter ? (selected.angularDiameter * 60).toFixed(1) : selected.diameter} arcmin
                </strong>
              </div>
            )}
          </div>
          {p.terrain && selected.alt >= 0 && selected.alt < horizonAltitude(p.terrain, selected.az) && (
            <p className="terrain-obstruction">BEHIND MOUNTAIN SKYLINE</p>
          )}
          {selected.kind === "star" && selected.mag > p.starMagnitude && (
            <p className="small-note">Not plotted at the current star magnitude limit.</p>
          )}
          <p className="object-fact">{detailFact(selected)}</p>
          {selected.satellite && (
            <div className="satellite-sources">
              <a href={describeSatellite(selected.satellite).source} target="_blank" rel="noreferrer">
                TYPE / MISSION SOURCE ↗
              </a>
              <a
                href={`https://celestrak.org/satcat/records.php?CATNR=${selected.satellite.elements.NORAD_CAT_ID}`}
                target="_blank"
                rel="noreferrer"
              >
                CATALOGUE ↗
              </a>
            </div>
          )}
          {selected.satellite?.satnogs && <SatnogsDetails satnogs={selected.satellite.satnogs} />}
          <div className="object-actions">
            <button onClick={p.onTelescope}>TELESCOPE CONTROLS ↖</button>
            <button onClick={p.onCentre}>{p.centreLabel ?? "CENTRE IN SKY VIEW"}</button>
          </div>
          <div className="coordinate-row">
            <span>RA {formatRA(selected.ra)}</span>
            <span>DEC {formatDec(selected.dec)}</span>
          </div>
          <DeferredPanel label="Context diagram">
          {selected.kind === "star" && p.catalogue ? (
            <StarNeighbourhood object={selected} stars={p.stars} />
          ) : selected.kind === "planet" ? (
            <SolarSystem object={selected} date={p.date} />
          ) : selected.kind === "satellite" ? (
            <EarthOrbit object={selected} date={p.date} site={p.site} />
          ) : selected.kind === "galaxy" ? (
            <GalaxyContext object={selected} />
          ) : (
            <div className="context-diagram">
              <div className="diagram-label">WITHIN OUR GALAXY</div>
              <p className="object-fact">
                {selected.kind === "cluster"
                  ? "A collection of stars in the Milky Way."
                  : "A cloud of gas and dust in the Milky Way."}{" "}
                Its position on the sky is marked in the main view.
              </p>
            </div>
          )}
          </DeferredPanel>
        </>
      ) : (
        <div className="empty-explorer">
          <span>⌖</span>
          <p>Every point has a place.</p>
          <small>Select an object in the sky to explore its neighbourhood.</small>
        </div>
      )}
    </aside>
  );
}
