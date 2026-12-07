# PERMEO 0.2.0

PERMEO is a street-network atlas for Jabodetabek. Its five map layers explore topology, critical connections, directional connectivity, road hierarchy, and structural movement. Users can study the walking or car network, switch between all streets and hierarchy subsets, and reroute the same sample journeys with one street section closed.

[Open the atlas](https://gazalied.github.io/permeo/) · [Methodology](METHODOLOGY.md) · [Architecture](ARCHITECTURE.md)

## Use the atlas

- Start in Permata Bintaro, choose a named place, or enter latitude and longitude. Use the map center or view to set a different study boundary. The side-length control sets a square centered on the study location.
- Choose **Walk** or **Car**. For car analysis, choose whether to include tagged toll roads. Use **Major roads** or **Local streets** to analyze only that part of the network.
- Select a road or junction on the map. On a cut connection, **Dependency** shows the mapped network on either side. **Test closure** reroutes the fixed sample set. Use **Structural movement** to see the load changes.
- Use **Directional connectivity** to compare bearings in one distance band. Select a bearing to see the sample pairs on the map. **Sampling and data** shows the grid controls and the source manifest.

The atlas uses locally hosted graph tiles and MapLibre. It needs WebGL and a modern browser with Web Workers and gzip decompression. No account or API key is required.

## Run or reproduce

Requirements are Python 3.12, Node.js 22, Bash, and a browser. Fetch the available OSM snapshot and build its data once.

```sh
python -m venv .cache/venv
. .cache/venv/bin/activate
python -m pip install osmium==4.3.2
bash tools/fetch-atlas.sh
python tools/build-atlas.py .cache/atlas-source/{banten,jakarta,west_java}.osm.pbf
python -m http.server 8132 --directory dist
```

Open [localhost:8132](http://localhost:8132/). The manifest records each extract timestamp and SHA-256. For historical reproduction, keep the three PBFs and their companion state files, and run the same builder at the release commit using those inputs. A compatible combined OSM PBF can also be passed directly.

```sh
node tools/test.mjs
node tools/test-atlas.mjs
python tools/test-preprocess.py
node tools/validate.mjs
node tools/check-real.mjs
```

For desktop and touch-viewport browser checks, install Playwright in your test environment, install Chromium with Playwright, then run `node tools/browser-check.cjs http://localhost:8132/ /tmp/permeo-screenshots`. Set `PERMEO_CHROMIUM` to use an existing compatible Chromium binary.

GitHub Pages builds and serves `dist` from `main`. The workflow builds the graph tiles before publishing and archives the real-area verification results. Alpha 0.1 artifacts remain reproducible from commit [f83d209](https://github.com/gazalied/permeo/tree/f83d209b5787480d6e71fae222e8a11a8b7bc82f).

Street graph, context road imagery, and derived OSM databases are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The downloadable graph database is under `dist/atlas-data` in the published site, indexed by its manifest. Regional administrative context is geoBoundaries IDN ADM2, boundary year 2020, sourced from BPS and WFP/OCHA and distributed under CC BY 3.0 IGO. MapLibre ships with its own license in `dist/vendor`.
