# Permeo · Alpha 0.1

A static, mobile-friendly scorecard for the Jabodetabek road network, for cars only. Case studies and user-specified road scenarios are outside this release. Serve dist over HTTP with any static server. The score and map are compiled once, so visitors never wait for an Overpass query or a graph run.

### Reproduce

- Fetch OSM data for the 14 administrative units listed in tools/prepare.py. Use Geofabrik Java PBF or an Overpass JSON extract with highway ways, their node references and tagged nodes. The OSM graph is built with node IDs (overlapping but unconnected ways remain separate).
- Get Indonesia ADM2 from geoBoundaries. Install osmium, shapely, numpy and ijson in the data prep environment. Run python tools/prepare.py OSM_FILE ADM2_GEOJSON then node --max-old-space-size=4096 tools/build-score.mjs.
- Run node tools/test.mjs for the routing and metric fixtures.

The graph keeps car-eligible segments whose midpoints are inside the union of the administrative boundaries, with OSM one-way and access tags and common vehicle barriers. It uses approximate geographic segment lengths; turn relations, segmented OSM data gaps, time-of-day tags, driver choice and actual traffic are not modelled. Samples are grid points snapped to the closest eligible road node (up to approximately 3 km), with representative points used to fill missed administrative units where a road node is available. Ordered pairs under 1 km are excluded. The fixed index weights are editorial, not validated thresholds. Use the on-page method for definitions and the coverage table for sample distribution.

Data: © OpenStreetMap contributors (ODbL 1.0); geoBoundaries IDN ADM2 (BPS, WFP/OCHA; CC BY 3.0 IGO, boundary year 2020). The map asset is derived from OSM and distributed under ODbL. The full intermediate graph is created in .cache by the preparation tool. MapLibre is bundled under its own license in dist/vendor.
