# PERMEO methodology

## Source coverage and access

The atlas uses original OSM node and way references from the [OSM France PBF extracts](https://download.openstreetmap.fr/extracts/asia/indonesia/) for Banten, Jakarta, and West Java. The manifest records the extract timestamps and checksums. The displayed atlas covers the Jabodetabek rectangle and a surrounding margin. Its province and district outlines can extend beyond the road-data coverage.

Existing mapped streets, paths and service roads are kept as physical reference. The builder omits proposed, construction, demolished and non-road features according to its highway allowlist. Physical explores OSM centerline connections without public-access rules. Walk and Car apply [OSM access](https://wiki.openstreetmap.org/wiki/Key:access), [one-way](https://wiki.openstreetmap.org/wiki/Key:oneway), and [barrier](https://wiki.openstreetmap.org/wiki/Key:barrier) tags. Public through-travel excludes private, destination-only and similar restrictions unless the corresponding modal tag permits it. Gate assumptions are conservative for cars. A walkable gate whose actual access is unclear is marked as uncertain. Structure crossings share a junction only when OSM shares a node. Turn relations and time-dependent access remain outside the routing model.

## Geographical selection

The search polygons come from OSM administrative relations. In this Indonesian extract levels 4–7 represent provinces, kota/kabupaten, kecamatan and kelurahan/desa, respectively. A contained representative point determines the nearest parent level. Relations with invalid or unavailable polygon assembly are omitted from search. Relation polygons, including separated parts and holes, are preserved at their available source detail. OSM administrative geometry is a mapped representation and may differ from a legally definitive boundary.

Lasso corners define a simple polygon and can be dragged. Self-intersections, repeated adjacent corners and areas below the numerical geometry tolerance are rejected. A search or lasso selection remains visible at any supported size. Polygon reporting intersects every road segment with the full shape, counts junctions inside it, and clips the analytical overlay to it. A buffered bounding rectangle retrieves graph tiles and retains alternative routes beyond the reporting boundary.

The current interactive graph budget is 16 km across, 22 MB of compressed graph tiles, or 220,000 eligible segments. Explore and dependency inspection use the precomputed atlas at all geographic scales and remain available outside the interactive routing budget. There is no per-side minimum for bounded topology. A study must have full source coverage for dynamic results. The working buffer is 25% of the longer bounding side, with a minimum of 0.9 km and a ceiling of 2.6 km. Paths and cut status near this computational edge are sensitive to external connections.

## Continuous isolation dependency

For each mode, an iterative low-link search finds graph bridges without interpreting tile edges as physical breaks. Removing those bridges yields bridge-connected components. A component can contain cycles and articulation points. The bridge tree for each connected network is rooted at the block with the largest internal non-bridge road length, then the largest incident bridge degree for an exact tie. This is the reference side. The preorder interval below another block gives its dependent side. Both sides can be inspected.

At atlas scale **Key connection** highlights a bridge serving a side with at least 300 m and three baseline junctions, or at least 250 m of internal non-bridge roads. Smaller cuts have their own symbol. These thresholds only control display salience. Any bridge has an inspection record. Increasing purple coverage shows mapped streets behind a display-worthy bridge. Nested groups receive one automatic color from their outermost qualifying bridge. Groups that reach the extract edge have an explicit uncertainty classification and do not seed a purple highlight. The selected cut highlights its actual graph sides, excluding the connector itself. Length and junction counts describe the mapped network rather than parcels, housing or population.

A cycle inside a dependent district indicates local alternatives. Two entrances provide independent alternatives in this test if their downstream graph retains a path after a single bridge removal. The Explore graph treats directions as undirected for structural classification. Directed accessibility, changes in travel distance, and the effect of one closure are examined through Studies. The hierarchy layer uses OSM highway classes and tagged tolls to show the major-road skeleton. It represents functional class approximations.

## Directions, movement and scenario comparison

A 5 × 5, 7 × 7 or 9 × 9 lattice samples the reporting rectangle. Points outside the polygon and inside its holes are discarded. Remaining points snap to the nearest eligible in-polygon edge within 65% of cell spacing, up to 350 m. Unsnappable and duplicate points are reported. Virtual nodes preserve the snapped locations. Ordered pairs at least 250 m apart are routed on graph distances with Dijkstra. Exact equal-cost ties retain the first deterministic predecessor in stable OSM segment order.

Compass comparisons use 45° bearings and predefined or custom straight-line ranges. Axis comparisons share 250 m distance strata, weighted by the smaller count per stratum. At least five observations on each axis are required for a distance-matched comparison. Directness divides beeline distance by route distance for reachable pairs. Circuity is the reciprocal. Empty directional bins are labeled as missing samples. A displayed route is the median detour ratio among reachable pairs for the selected bearing/range, tied by origin then destination index. The straight line and the actual routed path are shown together.

Movement counts sampled shortest-path traversals per original segment within one study. Display sections use the busiest constituent. Endpoints and OD lines can be enabled in Advanced Analysis. The loads measure structural movement potential under these assumptions. A closure removes the selected study section and reuses the same snapped OD points. It reports pairs that lose connectivity, longer routes, and changes in sampled concentration.

## Width tags and audit

A valid scalar [width](https://wiki.openstreetmap.org/wiki/Key:width) or [width:carriageway](https://wiki.openstreetmap.org/wiki/Key:width:carriageway) is a recorded-width tag. A valid [est_width](https://wiki.openstreetmap.org/wiki/Key:est_width) is shown separately. Scalar measurements are parsed in meters, centimeters, feet or inches. Lane counts, lane widths, surface, sidewalk and the legal [maxwidth](https://wiki.openstreetmap.org/wiki/Key:maxwidth) restriction are retained as source tags. A mapped line may cover a single carriageway. Width is unknown where a usable scalar tag is absent. Statistical completeness uses original road length, assigned to administrative areas at segment midpoints. See [the audit](DATA-AUDIT.md) for the coverage results.

## Research references and scope

- Barrington-Leigh and Millard-Ball, [A global assessment of street-network sprawl](https://doi.org/10.1371/journal.pone.0223078) (2019), [Global trends toward urban street-network sprawl](https://doi.org/10.1073/pnas.1905232116) (2020) and [supporting information](https://cpbl.sci.mcgill.ca/publications/2020-PNAS-sprawl/). PERMEO reports local topology and sampled routes as individual measurements.
- [Tarjan’s low-link graph model](https://doi.org/10.1137/0201010) informs component and bridge detection. [Boeing’s street-orientation research](https://doi.org/10.1007/s41109-019-0189-1) distinguishes street geometry from the ability to make directional journeys.
- [Melia’s filtered permeability](https://uwe-repository.worktribe.com/output/946882/filtered-and-unfiltered-permeability-the-european-and-anglo-saxon-approaches), [Brandes’ betweenness algorithm](https://doi.org/10.1080/0022250X.2001.9990249) and [Jenelius and colleagues on single-link vulnerability](https://doi.org/10.1016/j.tra.2005.11.003) provide context for mode differences, path counting, and closure effects.

Width-threshold routing, multi-edge failures, an arterial-dependence index, modeled demand, added links, and motorcycle routing remain deferred.
