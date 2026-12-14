# Starmap

An interactive sky map and telescope-controller prototype for an Orion Optics OMC-140 on a Vixen GP mount. Inspired by the monochrome instrument layout of [Departure Mono](https://departuremono.com/).

Live at **[astra.souravmishra.net](https://astra.souravmishra.net)**.

![Starmap's globe view from Tokyo: thousands of satellites around a wireframe Earth, with BeiDou-3 M7 selected in the object explorer and the telescope simulator tracking it](public/astra.png)

## Features

- **Sky chart.** Observer, horizon and all-sky views of the sky for any time and place: 28,352 HYG stars, a bundled Gaia DR3 layer of 140,763 sources to G 9 with deeper Gaia fields loaded on demand to G 14, the planets, Moon and Sun, all 110 Messier objects, constellations and satellites. Drag, scroll, pinch or use the buttons to move and zoom; zoom stays under the pointer. A faintest-star slider (−1.5 to 14) and collision-aware labels for 20–100 prominent objects keep the chart readable. The Sun and Moon are drawn at their apparent size.
- **Observer view.** An upright sector of the sky, heading ±45° and altitude 0–90°, in a stereographic projection that keeps the Sun and Moon round. Turn through 360° by dragging, with the arrow buttons or with ←/→. An optional mountain skyline, traced from terrain data out to 200 km with Earth's curvature, shows what the land hides; stars stay visible through it, and the telescope will not target behind it.
- **Location and time.** Browser geolocation, manual coordinates or ten city presets, with ground elevation looked up. The clock, time travel and playback use the site's own time zone, daylight saving included.
- **Satellites.** The CelesTrak active group, about 16,500 objects, plus the satellites only SatNOGS DB tracks, propagated with SGP4 ten times a second, with rise-to-set pass trails. An optional layer adds debris, rocket bodies and inactive satellites. Elements more than 1.5 days from their epoch are flagged, and past 3 days they are not drawn.
- **Globe.** The satellites around a wireframe Earth, told apart by colour and by symbol and toggled by class in the legend. Drag to turn it and zoom from coastline scale out to 4.6 million km. Selecting a satellite gives it the globe: its orbit, and a line of sight from you while it is above your horizon.
- **Deep space.** 27 spacecraft beyond Earth orbit from JPL Horizons. Those at the Sun–Earth L1 and L2 points are drawn to scale with the Moon; farther ones, such as the Voyagers, New Horizons and Juno, and the Sun's direction, are arrows at the chart's edge labelled with their distance. Find a craft by search, or click it or its label, to see its distance, one-way light time and position in your sky. Zoomed out that far, the satellites lost in Earth's dot are not drawn.
- **Object explorer.** Facts, coordinates and a context diagram for the selection: the Solar System for a planet, the neighbourhood of a star, the Milky Way for deep-sky objects, or a satellite's ground track with its SatNOGS radio details.
- **Telescope simulator.** Slewing and tracking with circular or rectangular fields, eyepiece and camera presets and manual pointing, all in the Telescope tab, where a double-click on an object slews to it. An assembly drawing of the tube and mount follows the simulated mount.
- **Interface.** Light and dark themes and a monospace font picker (Departure Mono is bundled; Menlo is the default), both saved in the browser. On the workspace, `/` searches, `+`/`−` zoom, ←/→ turn, Space stops the telescope and Escape clears the selection.

**No telescope hardware is connected or controlled.** The large dashed reticle locates the telescope; the small solid outline is the angular field. The eyepiece preset assumes 25 mm focal length and 50° apparent field on a 2000 mm telescope; the camera preset approximates an 11.2 × 6.3 mm sensor at 2000 mm. Pier limits, cable wrap, meridian flips, optical distortion and camera rotation are not modelled.

## Requirements

- **Node 26.** Pinned in `package.json` as `engines.node: "26.x"`, the version CI and the Vercel project use. Vercel lets `engines` override its project setting, and an open range such as `>=24` resolves to the newest major it offers, so the pin keeps the deployed build on the Node that CI tested. A test fails if the two disagree.
- **[uv](https://docs.astral.sh/uv/)** for the Python side. It creates the virtualenv and fetches the interpreter named in `pyproject.toml`, so no Python installation is needed first.

Install uv system-wide, not into the project's own `.venv`, or deleting that directory takes uv with it and `uv sync` cannot rebuild it:

```sh
brew install uv                            # or:
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Optional, for tasks beyond running and testing:

- **[Vercel CLI](https://vercel.com/docs/cli)** to link a project or deploy uncommitted state.
- **[wrangler](https://developers.cloudflare.com/workers/wrangler/)** to deploy the Cloudflare Worker. Available through `npx`, so no install needed.
- **[GitHub CLI](https://cli.github.com/)** for `scripts/set_r2_secrets.sh`.

## Run locally

```sh
npm ci                 # Node dependencies, from package-lock.json
uv sync                # Python interpreter and dependencies, from uv.lock
npm run build          # type-check and bundle into dist/
npm run serve          # uvicorn astra.app:app on http://localhost:7860
```

`npm ci` and `uv sync --locked` are also how you restore the environment after deleting `node_modules` and `.venv`. Add `uv sync --locked --group ops` if you also need the AWS CLI, which only the manual R2 sync uses.

`npm run serve` serves the built `dist/` directory and the JSON API under `/api`, which is the closest thing to production. For development with hot reload, run two terminals instead:

```sh
npm run api            # FastAPI with reload on port 7861
npm run dev            # Vite on port 5173, proxying /api to the above
```

A fresh clone runs with no credentials and no cloud setup at all. Satellites come from the snapshots in `public/data/` through `/api/satellites`, everything else is bundled, and only the scheduled refresh described below needs any account. Those bundled snapshots age, though, so satellites disappear from the chart once their elements are more than three days old.

## Tests

```sh
npm test               # vitest: astronomy, SGP4, map and globe drawing, gestures, workers, mounted app, R2 Worker
npm run test:api       # unittest: terrain, Gaia parsing, feed caching, coalescing, HTTP, deploy config
npm run smoke          # the built dist/ in headless Chrome: workers, canvases, search, globe (build first)
```

All three run in CI on every push and pull request via `.github/workflows/test.yml`. None needs network access: every upstream is mocked, and the bundled catalogues stand in as fixtures. The smoke test covers what jsdom cannot run: it serves the production build, answers the satellite and deep-space feeds with the bundled snapshot, holds the clock at the snapshot's time, and fails on any page or worker error, including a satellite worker that never sends a frame, which the page would otherwise hide by propagating on the main thread. Set `CHROME_PATH` if Chrome is not on the `PATH`.

Dependency auditing runs weekly, on dependency pull requests and on manual dispatch through `.github/workflows/audit.yml`, for the JavaScript and Python dependencies alike. An audit fails when its database reports a known vulnerability, so a new advisory needs assessing even when the tests pass. Run the same audit locally with network access:

```sh
npm audit
uv sync --locked --group audit
uv export --locked --no-hashes --no-emit-project --group ops --output-file /tmp/astra-audit-requirements.txt
uv run --no-sync pip-audit --no-deps --disable-pip --requirement /tmp/astra-audit-requirements.txt
```

## Deploy to Vercel

`vercel.json` builds the Vite frontend to static files and runs the FastAPI app from `api/index.py` as a Python serverless function. `/api/*` is rewritten to that function, except `/api/stars/overview`, which is rewritten to the pre-compressed 5 MB Gaia file and served with a `Content-Encoding: gzip` header so it never passes through the function at all.

The build command also copies the satellite snapshots into `astra/data/`, because the function bundle excludes `public/`, and the server reads them at import. A test fails if a snapshot is read at import but missing from that copy step.

This repository is connected to its Vercel project, so a push to `main` deploys production and a pull request gets a preview. Neither needs the CLI.

```sh
vercel --prod          # only to deploy uncommitted local state
```

The Python version is pinned by `requires-python` in `pyproject.toml`, and that file has to keep it: Vercel reads the version only from `pyproject.toml`, `.python-version` or `Pipfile.lock`, and with none of them the serverless runtime quietly drops to an older interpreter. Nothing else names a version, and a test fails if a second copy appears.

## Deploying your own copy

A fresh clone deploys to a new Vercel project with no changes. Everything below is only needed for the scheduled satellite refresh, which is optional.

**1. Vercel.** Import the repository at [vercel.com/new](https://vercel.com/new), or link an existing directory:

```sh
vercel link --project <your-project-name>
vercel git connect
```

`vercel git connect` reads the `origin` remote and cannot parse an SSH host alias such as `git@github-you:owner/repo.git`. If you use one, point `origin` at `https://github.com/<owner>/<repo>.git` for the length of that command, then set it back.

New projects on a team inherit its Deployment Protection setting. If the production `*.vercel.app` URL redirects to a Vercel login, set Vercel Authentication to "Only Preview Deployments" under Settings, Deployment Protection, or attach a custom domain.

**2. Storage,** only for the scheduled refresh. Create an R2 bucket, then rename the three places that identify it. A test compares these settings and fails if they disagree:

| File | What to change |
| --- | --- |
| `worker/wrangler.toml` | `name` and `bucket_name` |
| `src/api.ts` | `SATELLITE_DATA_URL` |
| `scripts/sync_satellites.sh` | the `R2_BUCKET` default |

**3. The Worker** that serves the bucket to the browser:

```sh
cd worker && npx wrangler deploy     # browser OAuth on first run
```

It prints `https://<name>.<your-subdomain>.workers.dev`. That address plus `/satellites.json` is what `SATELLITE_DATA_URL` must hold.

**4. Credentials.** Create an R2 API token scoped to the new bucket with object read and write, put it in `.env/r2` as described under Credentials below, and run `./scripts/set_r2_secrets.sh`.

**5. Seed the bucket.** The first run publishes from the bundled snapshots, so it works against an empty bucket:

```sh
gh workflow run refresh-satellites.yml
```

## Keeping orbital elements fresh

Star, Gaia, Messier and constellation catalogues are release snapshots. They stay correct indefinitely, because proper motion is applied in the browser from each catalogue's epoch, so they ship with the build and never need refreshing.

Orbital elements are different: they are only usable near their epoch. That window has to be maintained by something outside the request path, because a serverless function cannot persist anything, and a background refresh started while answering a request is killed when the instance freezes.

`.github/workflows/refresh-satellites.yml` runs twice a day, at 01:20 and 13:20 UTC. It fetches the CelesTrak groups and SatNOGS DB, merges and de-duplicates them, and publishes one payload to Cloudflare R2, which the browser reads directly through the Worker in front of the bucket. No redeploy is involved and the origin is not touched. Trigger it by hand with `gh workflow run refresh-satellites.yml`, or run the same cycle locally:

```sh
uv sync --group ops                   # the AWS CLI, kept out of the default env
set -a && source .env/r2 && set +a
./scripts/sync_satellites.sh
```

The bucket holds nothing else, so the objects sit at its root. `satellites.json` is the merged payload the browser loads; `source/` keeps the per-group files a later run falls back on. `scripts/refresh_satellites.py --list-sources` names those files, and only they are pulled and published; any other object under `source/` is deleted after publishing.

The Worker serves the bucket over HTTP/2 and HTTP/3 with edge caching and CORS; the bucket's own `r2.dev` address is rate limited and unsuitable for production. Objects are stored uncompressed and the edge compresses them per client, so nothing here sets `Content-Encoding`: the Worker cannot re-encode a body it has already compressed.

Partial failure is expected. CelesTrak answers 403 when the caller already holds its newest elements for a group, which the refresh treats as "nothing to do" rather than an outage, republishing that group's previous file. An unreachable or invalid SatNOGS response likewise republishes its previous `source/satnogs.json` and never costs the CelesTrak data anything.

Each run also writes two optional files beside `satellites.json`. `inactive.json` holds everything tracked that the default payload leaves out: CelesTrak's debris groups, plus Space-Track's full catalogue when `SPACETRACK_IDENTITY` and `SPACETRACK_PASSWORD` are set, with any object already in `satellites.json` removed. Without credentials the Space-Track source is reported as not configured and skipped. To add them, create a Space-Track account, read its user agreement, and set two repository secrets:

```sh
gh secret set SPACETRACK_IDENTITY   # the account's email
gh secret set SPACETRACK_PASSWORD
```

`deep-space.json` holds the JPL Horizons samples, every three hours from three days before each refresh to ten days after. Each craft is fetched separately, so one without an ephemeris for the window is logged and left out rather than failing the rest. `scripts/refresh_satellites.py --list-outputs` names the published files and the sync publishes exactly those.

SatNOGS DB TLEs are checked and converted to the OMM fields CelesTrak publishes, so every orbit takes the same path in the browser. Re-entered and future satellites, rocket bodies, debris, invalid TLEs and element sets more than 14 days old are left out one by one, never by rejecting the batch; where both sources list a NORAD number, CelesTrak's elements win. Orbital IDs, dates, SGP4 fields and physical ranges are validated before a snapshot replaces healthy data, and the browser checks responses again before propagating them. A first run against an empty bucket falls back to the copies in `public/data/`, which are also what `/api/satellites` serves when the published snapshot is unreachable.

### Credentials

Nothing in the repository holds them, and nothing needs to: the scheduled job runs on GitHub's runners and reads three repository secrets, `R2_ACCOUNT_ID`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. The last two are an R2 API token scoped to the bucket with object read and write; a token scoped elsewhere fails the pull step with `AccessDenied` rather than publishing a partial result. Secrets are exposed only to the scheduled and manual triggers, never to pull requests.

For local runs keep the same three values in `.env/r2`, which the `.env*` rule keeps out of git. The account id is the 32-character hex string in the Cloudflare dashboard sidebar, also printed by `npx wrangler whoami`:

```sh
R2_ACCOUNT_ID=<32-character hex account id>
AWS_ACCESS_KEY_ID=<access key id>
AWS_SECRET_ACCESS_KEY=<secret access key>
```

`./scripts/set_r2_secrets.sh` copies that file into the repository secrets, and is what to re-run after rotating the token. It checks the account id looks right first, because a wrong value surfaces later as `Invalid endpoint` with the value masked in the workflow log.

### CORS

The bucket has no CORS configuration and does not need one. That setting governs the built-in `r2.dev` and S3 endpoints, and the page never touches either: it reads the Worker, which sets the headers itself, error responses included. The S3 endpoint is used only by the refresh job, server to server, where CORS does not apply.

## Project layout

- `src/` — React frontend.
  - `App.tsx` wires the state together; `useSelection.ts` holds the selection, a sky object or a deep-space craft; `search.ts` ranks search results.
  - `SkyMap.tsx` is the sky chart, drawing through `sky-map-layers.ts`, with hit testing in `sky-map-hit-testing.ts` and pointer handling in `useSkyMapPointer.ts`. `GlobeMap.tsx` is the globe, drawing through `globe-layers.ts`, with pointer handling in `useGlobePointer.ts`. `canvas.ts` sets up their canvases.
  - `sky.ts` computes positions; `globe.ts` and `deep-space.ts` hold the globe's geometry and the Horizons craft. `satellite-worker.ts` runs SGP4 off the main thread, speaking the protocol in `satellite-frame.ts`; `satellite-trail-worker.ts` computes pass trails.
  - `api.ts` fetches from the server and the feeds, `satellite-data.ts` validates orbital responses, and `usePolled.ts` refreshes the satellite, debris and deep-space feeds. Other hooks (`use*.ts`) own the observing clock, location workflow, shortcuts, catalogues, terrain requests and the telescope simulator.
  - `TimeDeck`, `TelescopePanel`, `ObjectExplorer`, `LocationDialog` and `AboutDialog` are the large panels.
- `astra/` — FastAPI backend. `app.py` defines the routes; `feeds.py` is the rate-limited snapshot cache behind the satellite feeds; `coalesce.py` bounds and shares identical computations; `terrain.py` and `deep_stars.py` do the numerical work; `satellites.py` serves the bundled satellite snapshots; `satnogs.py`, `spacetrack.py` and `deep_space.py` fetch the sources the scheduled refresh publishes, and `elements.py` validates orbital elements from any of them.
- `api/index.py` — Vercel entry point, the same app without the static mount.
- `worker/` — Cloudflare Worker serving the R2 bucket to the browser.
- `public/data/` — bundled catalogues and their licences.
- `scripts/` — `refresh_satellites.py` and `sync_satellites.sh` are the scheduled refresh; `set_r2_secrets.sh` places credentials; `fetch_data.py`, `fetch_satellite_catalogue.py`, `fetch_satnogs.py`, `build_gaia_overview.py` and `build_earth_land.py` rebuild the bundled catalogues; `smoke.mjs` is the browser smoke test.
- `tests/` — vitest (`*.test.ts[x]`, `worker.test.js`) and unittest (`test_*.py`), including `test_deployment.py`, which checks the deployment configuration itself.
- `pyproject.toml` — the only declaration of the Python version and dependencies. `uv.lock` and `package-lock.json` pin exact versions.

## How it works

**Satellites.** SGP4 runs in a browser worker. Each frame comes back as one packed array holding every satellite's sky position and Earth-fixed position, so the sky chart and the globe share a single propagation and always agree. While the worker is busy, newer requests replace older ones; where workers fail, the page propagates on the main thread instead. Pass trails run in a second worker. On the globe, orbits are one revolution sampled in the inertial frame and turned to the displayed instant, so a satellite always sits on its drawn orbit. The bundled `satellites.json` and `satellite-catalogue.json` are an older snapshot kept only as test fixtures.

**Faint stars.** `scripts/build_gaia_overview.py` builds the whole-sky Gaia extract, about 5 MB gzipped, which the browser loads once the magnitude slider passes 7.5; above a 20° field it keeps only the brightest source per equal-area cell. Deeper stars come from cone searches through the server to the ARI/ESA Gaia archives: through G 10 at fields of 40° or less, G 12 at 20° and G 14 at 10°, at most 6,000 sources a cone. A truncated result is labelled, and zooming in asks for a smaller cone. A selected Gaia star stays available after panning away.

**Terrain.** The backend samples [Mapzen Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) ([attribution](public/data/TERRAIN-ATTRIBUTION.md)), coarser with distance, traces great-circle rays every 0.25° and keeps the highest elevation angle on each bearing. Ground height comes from the same grid, plus the instrument height you give. Coverage is 83°S–83°N. Buildings, trees, refraction, narrow ridges and terrain within 75 m are missed, so the skyline is an approximate outline, not survey-grade visibility. Requests are bounded in tiles, time and concurrency, and a request that hits a limit returns an error rather than a partial skyline.

## Data and limitations

- [HYG v4.1](https://github.com/astronexus/HYG-Database), David Nash / Astronexus. CC BY-SA 4.0. The transformed `public/data/stars.json` catalogue is distributed under that same license. Subset: apparent magnitude ≤7.5, plus named stars and catalogue stars within 25 parsecs. Proper motion and precession are applied. Atmospheric refraction and extinction are omitted. HYG sentinel distances are treated as unknown. Distances are catalogue estimates.
- [Gaia DR3](https://www.cosmos.esa.int/web/gaia/dr3), ESA/Gaia/DPAC. [Full credits and transformations](public/data/GAIA-ATTRIBUTION.md). On-demand ICRS cone searches supplement HYG with 7.5 < G ≤ 14. G magnitudes differ from visual V. Gaia's Hipparcos cross-match preserves HYG identities; non-Hipparcos nearby stars use a conservative one-arcsecond position match at epoch 2016. Distances are rough inverse parallaxes only when parallax S/N ≥10. There is no completeness claim or uniform photometric band across the combined sample.
- [d3-celestial](https://github.com/ofrohn/d3-celestial), Olaf Frohn. BSD-3-Clause. Messier catalogue and constellation data; license included in `public/data/CELESTIAL-LICENSE.txt`.
- [Astronomy Engine](https://github.com/cosinekitty/astronomy), Don Cross, MIT. Planetary positions and coordinate transforms. Object RA/Dec and simulated mount coordinates are J2000; horizontal positions are for the selected observer and date.
- [CelesTrak](https://celestrak.org/NORAD/elements/), active satellites group, OMM JSON. Propagated with [satellite.js](https://github.com/shashwatak/satellite-js) (MIT, SGP4). Elements are republished twice daily by a scheduled job, so the set shown is normally less than a day old; a timestamped snapshot is bundled for outages. Old elements cannot reliably reconstruct historical passes or predict distant-future passes. SATCAT metadata identifies payloads, rocket bodies and debris, with country/ownership and launch date. Mission roles for identified objects link to NASA, ESA, JAXA, CMSA or operator references; other payloads keep an explicit unspecified-purpose label. Tracks show propagated positions, not observed telemetry. Shadow calculation is approximate. Visibility in the map does not imply naked-eye visibility.
- [SatNOGS DB](https://db.satnogs.org/), Libre Space Foundation and contributors. CC BY-SA 4.0; the derived `public/data/satnogs.json` and the published `satnogs` metadata are distributed under that same license. Adds satellites CelesTrak's active group lacks, mostly amateur and research craft, with TLEs SatNOGS republishes from Space-Track.org or maintains for new deployments. Satellite status, operator, countries and live radio downlinks are shown for the selected satellite; satellites with a live transmitter are marked on the globe. Downlinks are as catalogued, not received; a listed transmitter may be silent.
- [CelesTrak debris groups](https://celestrak.org/NORAD/elements/) for the optional debris layer, and [Space-Track.org](https://www.space-track.org/) for the rest of the tracked catalogue when credentials are configured. Space-Track requires an account and its user agreement governs how its data may be shared. Debris objects are typed from CelesTrak's naming; Space-Track records carry their own object type.
- [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/), NASA/JPL Solar System Dynamics: geocentric ICRF positions of the deep-space craft, converted to Earth-fixed coordinates in the browser with Astronomy Engine.
- [Natural Earth](https://www.naturalearthdata.com/), public-domain 1:110m land polygons. [Earth map attribution and transformation](public/data/EARTH-ATTRIBUTION.md). No political borders are drawn.
- [NASA Solar System](https://science.nasa.gov/solar-system/) and [Hubble Messier catalogue](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/): concise factual descriptions and approximate reference values.
- [Departure Mono](https://departuremono.com/), Helena Zhang. SIL Open Font License; font and license bundled.

Neighbourhood diagrams use the available star sample, not a complete census. Galactic-plane projections flatten depth. The Milky Way spiral-arm drawing is schematic, with a Sun–Galactic Centre distance of approximately 8.2 kpc, and galaxy illustrations are illustrative. Solar System diagrams use linear AU coordinates and sampled orbital paths, with enlarged planet markers. Stellar positional estimates are best used near the present era.

Date and time controls use the observing location's IANA time zone, looked up locally with @photostructure/tz-lookup and converted with Temporal. Nonexistent spring times are rejected, and an ambiguous autumn time keeps the current offset where possible. The initial site is a Greenwich preview until you choose a location. Saved coordinates stay in browser local storage. Coordinates and instrument height are sent to the server for terrain and ground-elevation calculation, and faint-star requests send celestial field coordinates through the server to the Gaia archives. There are no analytics.

## Data maintenance

`scripts/fetch_data.py` rebuilds the star subset, orbital snapshot and catalogue metadata from attributed upstream sources. `scripts/fetch_satellite_catalogue.py` refreshes only object metadata, and `scripts/fetch_satnogs.py` only the SatNOGS DB snapshot. Documented mission roles live in `src/satellite-info.ts`, with a source link for each role.

Application code is MIT licensed. Data and font retain their own licenses as described above.
