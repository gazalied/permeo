# PERMEO methodology

## Coverage and access

The initial data is a rectangular Jabodetabek extract with a margin around the administrative region. Graph tiles come from the original highway ways and referenced nodes in [OSM France extracts](https://download.openstreetmap.fr/extracts/asia/indonesia/). The manifest records their timestamps and checksums. Adjacent provincial inputs can have slightly different timestamps. The shaded regional outline is a visual reference.

Car and walking projections use separate baseline [OSM access](https://wiki.openstreetmap.org/wiki/Key:access), [one-way](https://wiki.openstreetmap.org/wiki/Key:oneway), and [barrier](https://wiki.openstreetmap.org/wiki/Key:barrier) rules. The projection models public through-travel. It excludes ways flagged private, destination-only, or similarly restricted unless mode-specific tags override the restriction. Unknown car gates are treated as closed to through-travel. Unknown pedestrian access at a standard gate is treated as passable and flagged. Explicit modal access overrides physical defaults. Cars use tagged and common implied one-ways. Walking uses pedestrian-specific direction tags and excludes motorways by default. Walls, bollards, and other tagged barriers split the graph for the affected mode. Mode-specific directional access is applied to the appropriate arcs. Bridge and tunnel crossings join only at shared OSM node IDs.

OSM data can lack gates, crossings, distinctions between carriageways and sidewalks, or complete access tagging. Untagged access uses the documented highway and barrier defaults in the builder. Turn restriction relations, opening hours, conditional access, and temporary restrictions are outside the model. This is suitable for structural exploration and fieldwork questions. Check physical and legal access separately for navigation or engineering decisions.

The study rectangle is 0.4–16 km per side. The working graph extends by 25% of the longer side, clamped to 0.9–2.6 km, and clipped to data coverage. Street segments clipped by the working rectangle end at separate frontier nodes. The app refuses work that exceeds 22 MB of compressed tiles or 220,000 eligible working segments. It preserves the selected grid size. Paths can be longer or disconnected if an alternative lies outside the working rectangle. Compare windows with consistent reporting size, buffer rules, grid, and mode. Test sensitivity by enlarging the window or repeating the study at an adjacent center.

## Topology and dependency

The topology layer treats the selected modal edge set as an undirected multigraph. Iterative [depth-first low-link search](https://doi.org/10.1137/0201010) finds components, articulation points, and bridges. Parallel edges and loops still count as alternatives. Map sections consist of consecutive segments of one OSM way between junctions, common barriers, way changes, or the frontier. Junction counts use nodes with at least three incident edges. In a multigraph a self-loop contributes two to degree.

- **Cycle / connected through** means the graph has an alternate connection. It does not guarantee a legal detour on the directed car network.
- **Terminal branch** identifies sections removed by recursive leaf pruning that protects frontier nodes. A whole isolated tree can fall into this category.
- **Cut connection** identifies another bridge section. **Context-sensitive cut** means both sides reach the working boundary and an exterior alternate route could exist.

Removing all segments of a selected cut section yields two endpoint sides. The app reports their mapped street lengths and junction counts in the study and working windows and highlights the selected side’s streets. When only one side touches the frontier, the other side is the default. Otherwise the default is the side with less working-graph road length, with side A breaking ties. Junction counts use baseline degree. A second entrance can remove one cut while both entrances still depend on a common downstream connection. The extent depicts mapped street geometry. It does not estimate the affected population, buildings, or parcels.

## Sampling, directness, and modal hierarchy

A 5 × 5, 7 × 7, or 9 × 9 regular geographic lattice samples cell centers inside the reporting rectangle. Each point snaps to the nearest eligible segment inside that rectangle within 65% of cell spacing, up to 350 m. Duplicate or unsnappable points are omitted and reported. The same geographic lattice can snap to different streets in different modes or hierarchy subsets. The snapped coordinates are held constant within scenario comparisons. Every ordered pair of distinct snapped locations at least 250 m apart is eligible.

Routing weights are mapped segment lengths measured with a local equirectangular distance approximation. OD bearings use longitude scaled to local latitude and 45° sectors. Directness is straight-line distance divided by routed distance, and circuity is its reciprocal. Directions are reported within the bands 0.25–0.75, 0.75–1.5, 1.5–3.5, 3.5–6.5, 6.5–11, and 11+ km. Each bin has a raw pair count, reachability, mean directness, and median and 90th percentile circuity. The app marks bins with fewer than five pairs. Straight-line and route averages describe reachable pairs.

The side-by-side axis comparison groups both bearings on each axis. It splits the chosen distance band into 250 m strata. Strata represented on both axes are weighted by the smaller axis count, giving both axes the same distance-range weights. The app suppresses the comparison with fewer than five matched-stratum observations on either axis. Directness comparisons further use only strata with reachable pairs on both axes. Combinations of distance and direction are descriptive and do not establish statistical significance.

Major roads are OSM motorway, trunk, primary, secondary, tertiary, and their links. The local subset contains the remaining eligible classes. Largest component share measures the proportion of reporting-area road length belonging to the largest connected component within the working graph. The hierarchy describes mapped road class. The model contains no road-width or capacity measurements.

## Shortest-path load and closures

Dijkstra uses directed adjacency and metric length. Each reachable ordered OD pair contributes one path. Exact equal-cost ties keep the first deterministic predecessor in the heap and stable OSM edge order. Each traversed original segment increments once per journey, including where an OD split subdivides the segment. Display sections color and size by the peak constituent load within the study. This sampled load is related to edge betweenness and Space Syntax choice through shortest-path counting. It uses this app’s area-based OD sample, metric costs, and single-path tie rule. It contains no estimates of trips, demand, congestion, population, or employment.

A closure disables both directed traversals of the selected full section, including any virtual OD arcs on it. Analysis reuses the original snapped sample positions, graph mode, network subset, and cost. It reports lost reachability, longer distances, and directness across pairs that remain connected. A highlighted OD marker is an endpoint of at least one lost ordered pair. It does not by itself imply the marker is fully isolated. One selected closure is a sensitivity experiment. It does not establish network-wide resilience.

## References and release scope

- Barrington-Leigh and Millard-Ball, [A global assessment of street-network sprawl](https://doi.org/10.1371/journal.pone.0223078) (2019), [Global trends toward urban street-network sprawl](https://doi.org/10.1073/pnas.1905232116) (2020), and [papers and supplements](https://cpbl.sci.mcgill.ca/publications/2020-PNAS-sprawl/). The papers use degree, dendricity, circuity, and sinuosity in their global index. PERMEO reports local graph properties and sampled routes separately. Its terminal-branch and frontier rules are specific to this atlas.
- Boeing, [Urban spatial order](https://doi.org/10.1007/s41109-019-0189-1) (2019). Street-bearing orientation and routed directional performance answer different questions. PERMEO compares routed OD pairs.
- [Brandes, A Faster Algorithm for Betweenness Centrality](https://doi.org/10.1080/0022250X.2001.9990249) (2001). PERMEO uses one deterministic path for each sampled OD pair. [Space Syntax angular choice](https://www.spacesyntax.online/term/angular-choice/) uses angular deviation as its route cost.

- Melia, [Filtered and unfiltered permeability](https://uwe-repository.worktribe.com/output/946882/filtered-and-unfiltered-permeability-the-european-and-anglo-saxon-approaches) (2012). Modal projections show how selective access changes network continuity.
- Jenelius, Petersen and Mattsson, [Importance and exposure in road network vulnerability analysis](https://doi.org/10.1016/j.tra.2005.11.003) (2006). PERMEO applies the single-failure experiment to sampled route distance and reachability.

## Verification windows

The real-data check uses matching 5 × 5 km reporting rectangles, a 7 × 7 grid, and excludes roads tagged as toll routes in car mode. The coordinate pair is latitude, longitude. These are study centers and do not represent district boundaries.

| Preset | Center | Location source |
| --- | --- | --- |
| Permata Bintaro, Ciputat | −6.2901821, 106.6991754 | [OSM mapped residential area](https://www.openstreetmap.org/way/1522797292) |
| Cipete Raya, South Jakarta | −6.27841, 106.79730 | [Cipete Raya MRT](https://www.geonames.org/13405442/cipete-raya-mrt.html) |
| The Breeze BSD, Sampora | −6.30158, 106.65514 | [The Breeze](https://eatout.id/tempat/food-court-the-breeze-bsd-city-bsd-city) |
| Pondok Cina, Depok | −6.36906, 106.83208 | [OSM station node](https://www.openstreetmap.org/node/4149398980) |

The atlas lists Jalan Trulek in Pondok Aren as a separate Permata Bintaro preset, using the [Kemenag landmark coordinates](https://simas.kemenag.go.id/profil/masjid/01.6.12.08.03.000097).

## Deferred

Motorcycle routing, added links, multi-edge cuts, building counts, travel-time costs, global data, and whole-city scores are deferred.
