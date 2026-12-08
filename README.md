# PERMEO 0.3.0

PERMEO is a street-network atlas for Jabodetabek. Open the map to see where streets connect and which neighborhoods depend on a single connection.

[Open PERMEO](https://gazalied.github.io/permeo/) · [Methodology](METHODOLOGY.md) · [Data audit](DATA-AUDIT.md) · [Architecture](ARCHITECTURE.md)

## Explore and analyze

- **Dependency** opens automatically. Purple streets share a dependency. Brown connections serve larger groups of streets. Tap a street to inspect both sides of a connection and see the mapped length and number of junctions.
- Switch between **Physical**, **Walk**, and **Car**. The Physical view represents mapped centerlines and junctions. The other views apply modal OSM access rules. Dashed streets provide context even where through-travel is restricted.
- Use **Find an area** for a province, kota/kabupaten, kecamatan, or kelurahan/desa. A named geographical landmark or a latitude/longitude pair navigates the map. An administrative result selects its polygon.
- Use the lasso to tap polygon corners, reposition them, and confirm a custom area. Clear the area to return to Explore.
- Open **Advanced Analysis** for polygon statistics, routing options, and sample markers. **Directions** shows a representative route and its straight line. **Movement** shows sampled route concentration. Select a road in a study area to test a closure.

## Run or reproduce

Requirements are Python 3.12, Node.js 22, a C++17 compiler, and Tippecanoe 2.79.0. Building Tippecanoe requires SQLite and zlib development headers. The GitHub workflow pins the Tippecanoe source commit and reproduces the published asset layout.

```sh
python -m venv .cache/venv
. .cache/venv/bin/activate
python -m pip install osmium==4.3.2 shapely==2.1.2 numpy==2.3.5 orjson==3.11.5 mapbox-vector-tile==2.2.0
bash tools/fetch-atlas.sh
python tools/build-atlas.py .cache/atlas-source/{banten,jakarta,west_java}.osm.pbf --physical .cache/physical
python tools/build-geography.py .cache/atlas-source/{jakarta,banten,west_java}.osm.pbf
g++ -O3 -std=c++17 tools/dependency-atlas.cpp -o .cache/dependency-atlas
.cache/dependency-atlas .cache/physical
python tools/package-atlas.py --source .cache/physical --tippecanoe "$(command -v tippecanoe)"
bash tools/fetch-glyphs.sh
python -m http.server 8133 --directory dist
```

Open [localhost:8133](http://localhost:8133/). The graph manifest records PBF timestamps and SHA-256 checksums. Keep the PBFs and companion state files for exact snapshot reproduction.

```sh
node tools/test.mjs
node tools/test-atlas.mjs
node tools/test-polygons.mjs
node tools/validate.mjs
python tools/test-preprocess.py
python tools/test-dependency.py .cache/dependency-atlas
python tools/check-atlas-assets.py
node tools/check-real.mjs
```

For end-to-end interaction checks, install Playwright and its Chromium browser, then run `node tools/browser-check.cjs http://localhost:8133/ /tmp/permeo-screenshots`. Set `PERMEO_CHROMIUM` to use a compatible Chromium executable. Optionally point `PERMEO_PREVIOUS` to a served 0.2.0 checkout for a comparison screenshot.

GitHub Pages publishes from `main`. Version 0.2.0 is preserved at [6d36bea](https://github.com/gazalied/permeo/tree/6d36bea4c334583ad93cad8d1c983b87a161872c).

Street graph, administrative relations, rivers, water areas, railways, and other OSM data are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The map serves downloadable routing tiles and derived atlas data. Regional reference polygons from geoBoundaries IDN ADM2 are sourced from BPS and WFP/OCHA and distributed under CC BY 3.0 IGO. Noto Sans glyphs are distributed under the SIL Open Font License. MapLibre includes its license in `dist/vendor`.
