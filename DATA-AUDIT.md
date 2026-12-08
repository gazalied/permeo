# PERMEO data audit

## Kemanggisan physical road coverage

This comparison uses the 7 December 2026 OSM France Jakarta PBF, the published 0.2.0 graph rebuilt from that snapshot, and original OSM API 0.6 map objects queried on 8 December 2026. The audit includes named Ilir IX segments, the public Raya and Utama controls, and streets intersecting the mapped Komplek BI land-use feature. The Bima way in the table is inside that source geometry. The current and packaged way versions matched throughout this sample.

The previous builder retained only roads eligible in at least one public mode. Its car-derived context had no separate reference layer for the excluded ways. The revised atlas retains all 16 audited ways as physical geometry. Twelve now appear as restricted reference streets. Eleven have destination-only access and one is tagged private. The public controls and public IX A segment appear in both modal networks. These exclusions model public through-travel.

| OSM way | Name | Highway | Access | Motor override | In 0.2.0 graph | Physical | Walk | Car | OSM version |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [28909835](https://www.openstreetmap.org/way/28909835) | Jalan Kemanggisan Utama | primary | — | — | Yes | Yes | Yes | Yes | 24 / 24 |
| [30176769](https://www.openstreetmap.org/way/30176769) | Jalan Kemanggisan Raya | primary | — | — | Yes | Yes | Yes | Yes | 18 / 18 |
| [30176771](https://www.openstreetmap.org/way/30176771) | Jalan Bima | residential | private | — | — | Yes | — | — | 10 / 10 |
| [30176849](https://www.openstreetmap.org/way/30176849) | Jalan Kemanggisan Ilir IX C | residential | destination | — | — | Yes | — | — | 8 / 8 |
| [30176850](https://www.openstreetmap.org/way/30176850) | Jalan Kemanggisan Ilir IX A | residential | destination | — | — | Yes | — | — | 12 / 12 |
| [30176851](https://www.openstreetmap.org/way/30176851) | Jalan Kemanggisan Ilir IX E | residential | destination | — | — | Yes | — | — | 9 / 9 |
| [30176852](https://www.openstreetmap.org/way/30176852) | Jalan Kemanggisan Ilir IX A | residential | destination | — | — | Yes | — | — | 8 / 8 |
| [494561821](https://www.openstreetmap.org/way/494561821) | Jalan Kemanggisan Ilir IX | tertiary | — | — | Yes | Yes | Yes | Yes | 5 / 5 |
| [494561825](https://www.openstreetmap.org/way/494561825) | Jalan Kemanggisan Ilir IX A | living_street | destination | no | — | Yes | — | — | 9 / 9 |
| [732777657](https://www.openstreetmap.org/way/732777657) | Jalan Kemanggisan Ilir IX A | residential | destination | private | — | Yes | — | — | 4 / 4 |
| [745581697](https://www.openstreetmap.org/way/745581697) | Jalan Kemanggisan Ilir IX A | residential | destination | — | — | Yes | — | — | 3 / 3 |
| [745584278](https://www.openstreetmap.org/way/745584278) | Jalan Kemanggisan Ilir IX E | residential | destination | — | — | Yes | — | — | 4 / 4 |
| [746541334](https://www.openstreetmap.org/way/746541334) | Jalan Kemanggisan Ilir IX A | residential | destination | — | — | Yes | — | — | 3 / 3 |
| [749366567](https://www.openstreetmap.org/way/749366567) | Jalan Kemanggisan Ilir IX A | residential | destination | — | — | Yes | — | — | 4 / 4 |
| [749366568](https://www.openstreetmap.org/way/749366568) | Jalan Kemanggisan Ilir IX A | residential | destination | — | — | Yes | — | — | 3 / 3 |
| [1046725724](https://www.openstreetmap.org/way/1046725724) | Jalan Kemanggisan Ilir IX A | residential | — | — | Yes | Yes | Yes | Yes | 2 / 2 |

The version column lists the current API and packaged versions. The bbox is 106.781, −6.1932, 106.7915, −6.1839 in longitude/latitude order. The checker inspects both archived input and actual zoom-15 vector features. Run `tools/check-atlas-assets.py --current <OSM XML> --old-graph <0.2.0 atlas-data directory> --source <Jakarta PBF>` to reproduce. [Current OSM geometry request](https://api.openstreetmap.org/api/0.6/map?bbox=106.781,-6.1932,106.7915,-6.1839)

## Width completeness

Percentages are weighted by represented street length for the 7 December 2026 snapshot. Recorded includes usable scalar `width` and `width:carriageway` tags. Estimated includes usable `est_width` where a recorded value is absent. Unknown includes width forms this release cannot parse as one scalar. Totals may differ by 0.1 percentage point after rounding.

| Geography | Recorded | Estimated | Unknown |
| --- | ---: | ---: | ---: |
| Jabodetabek extract | 11.4% | 6.0% | 82.6% |
| Kota Jakarta Barat | 63.1% | 4.3% | 32.7% |
| Kecamatan Palmerah | 58.5% | 5.0% | 36.6% |
| Kecamatan Jagakarsa | 46.9% | 2.5% | 50.6% |
| Kecamatan Ciputat | 1.0% | 9.4% | 89.6% |

| Road class across the extract | Recorded | Estimated | Unknown |
| --- | ---: | ---: | ---: |
| Motorway | 8.5% | 35.3% | 56.2% |
| Primary | 26.9% | 37.5% | 35.6% |
| Tertiary | 24.2% | 27.3% | 48.6% |
| Local | 12.2% | 3.0% | 84.8% |
| Service | 1.8% | 0.4% | 97.8% |
| Path | 2.8% | 0.5% | 96.7% |

Widths are available in road inspection and a coverage map. The machine-readable output includes every published class and area, segment counts and lengths. The availability and spatial imbalance motivate deferring width-threshold routing. [Width data](https://gazalied.github.io/permeo/explore/widths.json.gz)
