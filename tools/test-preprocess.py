"""Smoke checks for the OSM access and cross-extract node ingestion rules."""
import runpy
from pathlib import Path

import osmium

build = runpy.run_path(Path(__file__).with_name("build-atlas.py"))
profile = build["road_profile"]
barrier = build["node_profile"]
extract = build["Extract"]()

# Adjacent provinces each have monotonic ID order. Their combined stream does not.
for node_id in (100000, 100001, 100009, 100003, 100010, 100001, 100009, 100011):
    extract.locations.set(node_id, osmium.osm.Location(106 + node_id / 1e7, -6.25))
assert extract.location(100003).valid()
assert extract.location(100011).valid()
assert extract.location(99999) is None

assert profile({"highway": "footway"})[2] == 12
assert profile({"highway": "residential", "access": "private", "foot": "yes"})[2] == 12
assert profile({"highway": "residential", "oneway": "-1"})[2] == 14
assert profile({"highway": "residential", "oneway": "yes", "oneway:motorcar": "no"})[2] == 15
assert profile({"highway": "motorway", "toll": "yes", "bridge": "yes", "layer": "1"})[2] == 81
assert profile({"highway": "service", "service": "parking_aisle"})[2] == 12
assert barrier({"barrier": "gate"}) == 5
assert barrier({"barrier": "bollard"}) == 1
assert barrier({"barrier": "gate", "access": "private", "foot": "yes"}) == 1
assert barrier({"barrier": "gate", "locked": "yes", "foot": "no"}) == 7
print("Passed access flags, OSM overlap indexing, and barrier fixtures.")
