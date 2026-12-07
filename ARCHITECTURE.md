# PERMEO architecture

PERMEO is a static Pages app with a main-thread MapLibre interface and a separate analysis worker.

| Stage | Module | Responsibility |
| --- | --- | --- |
| Extract acquisition | `tools/fetch-atlas.sh` | Downloads the Banten, Jakarta, and West Java PBFs and verifies the provider state stayed stable across each download. |
| Graph tiles | `tools/build-atlas.py` | Applies OSM way and node access rules, joins source files by OSM IDs, indexes segments by geographic tile, and writes the compressed database and manifest. |
| Working graph | `dist/atlas-graph.mjs` | Plans the study and buffer, merges tiles, filters mode/hierarchy/tolls, clips graph edges, and builds typed adjacency arrays. |
| Topology and dependency | `dist/atlas-graph.mjs` | Uses iterative depth-first low-link search, frontier-aware leaf pruning, street section grouping, and closure reachability. |
| Routing | `dist/atlas-routing.mjs`, `dist/engine.mjs` | Projects a geographic grid onto edges, inserts virtual OD nodes, constructs directed adjacency, runs Dijkstra, counts paths, and compares distance-matched directions and closures. |
| Analysis state | `dist/atlas-model.mjs`, `dist/atlas-worker.mjs` | Caches the bounded graph and baseline paths/counts, reads compressed tiles, prepares map features, and reroutes scenarios without changing the baseline. |
| Browser interface | `dist/app.mjs`, `dist/atlas-map.mjs`, `dist/atlas-places.mjs` | Manages controls and request IDs, styles actual graph results, and overlays the report and buffer boundaries. |
| Verification | `tools/test-atlas.mjs`, `tools/check-real.mjs`, `tools/browser-check.cjs` | Exercises mathematical fixtures, runs both modes in four geographic studies, and checks desktop and phone-viewport interactions. |

## Tile and graph contracts

The graph tiles are arrays containing a node table, way table, and flattened segment table. A node contains OSM ID, longitude and latitude in units of 10⁻⁷ degrees, and modal barrier/uncertainty bits. A way contains OSM ID, name or reference, highway classification, modal direction/access flags, and level tag. Each segment is indexed by two node table entries, one way entry, and its offset in the original way. Segments that overlap tile bounds may appear in several tiles and are deduplicated by way and offset. Two ways only meet where they share the same OSM node ID. Blocked and clipped endpoints use separate local IDs per incident segment.

Display sections group consecutive segments of the same way through degree-two geometry nodes. Routing retains the complete segment graph. Map statistics and road geometry are clipped to the reporting rectangle. Dependency geometry may reach the dashed working boundary. The separate Alpha 0.1 street tiles provide gray basemap context and feed no calculations.

The worker retains a small recent tile cache, the current modal graph and routing baseline, and one scenario. Mode, hierarchy, toll, grid, or study changes invalidate results. Requests that supersede running analysis terminate the old worker. The UI provides cancel and reports its download and segment limits.
