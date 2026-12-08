# PERMEO architecture

A static MapLibre frontend serves Explore. Analyze uses the existing dedicated graph and routing worker.

| Stage | Code | Responsibility |
| --- | --- | --- |
| Original OSM graph | `tools/build-atlas.py` | Preserve physical highways, way and node identities, modal flags, barrier nodes, reference tags and routing tiles. |
| Continuous analysis | `tools/dependency-atlas.cpp` | Build physical, walking, car and toll-free car bridge forests from the full extract. |
| Presentation package | `tools/package-atlas.py` | Index mode-specific attributes by road feature, generate z8–15 vector tiles, and write lazy street/connection records and width coverage. |
| Geography | `tools/build-geography.py` | Assemble actual OSM administrative relations and create the search, water, rail and landmark assets. |
| Rendering | `dist/atlas-map.mjs` | Style and query vector tiles, label context, draw study polygons, and highlight cut components and sampled paths. |
| Reporting geometry | `dist/study-region.mjs`, `dist/atlas-graph.mjs` | Validate lasso rings, test Polygon/MultiPolygon containment, intersect graph segments with reporting geometry, and retain surrounding graph context. |
| Study engine | `dist/atlas-worker.mjs`, `dist/atlas-model.mjs`, `dist/atlas-routing.mjs` | Load bounded original-node tiles, retain baseline OD inputs, and calculate directional results, loads and closure scenarios off the main thread. |
| Interaction | `dist/app.mjs` | Keep exploration, selected polygon, road inspection, and cancellable analysis in one state model. |

## Explore assets

Tile zoom thresholds keep minor roads out of wide views. Spatial clipping and low-zoom simplification occur after topology analysis. The vector source fetches only visible tiles from a local presence index. Road records are sharded in blocks of 4,096 source ways. A feature carries its way index, OSM way ID, original offsets and per-mode topology, preorder ordinal, cut ID and highest highlighted dependency ID. Street dimensions and license-related access tags load on inspection. Both sides of a cut have precomputed lengths and junction counts.

A reported dependency is a bridge-tree interval. MapLibre highlights that interval, or its complement within the connected component, as tiles come into view. All tiles use the same mode-wide ordinals. Nested branches use the outermost qualifying highlight for continuous shading.

## Analyze assets

Graph tiles share original OSM node IDs. A single OSM segment may appear in multiple tiles and is deduplicated by way ID and offset. Tile boundaries carry no graph semantics. A modal blocked endpoint has a separate identity for each incident segment. The worker only clips the routing graph at the buffered computational limit. Exact polygon intersections determine reported geometry, length, candidate sampling locations and junction counts.

The worker caches recent tiles, the current bounded graph and baseline routes. Changing the study, access mode, or analysis options invalidates that state. A canceled worker does not affect the Explore layer.
