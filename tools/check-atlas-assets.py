"""Regression checks and an optional original-way Kemanggisan coverage audit."""
import argparse
from collections import defaultdict
import gzip
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET

import mapbox_vector_tile
import osmium
from shapely.geometry import LineString, Polygon, shape

KEMANGGISAN = (106.781, -6.1932, 106.7915, -6.1839)
EXPECTED = {
    30176849: (True, False, False), 30176850: (True, False, False),
    30176851: (True, False, False), 30176852: (True, False, False),
    30176771: (True, False, False), 494561821: (True, True, True),
    1046725724: (True, True, True), 30176769: (True, True, True),
    28909835: (True, True, True),
}


def read(path):
    raw = path.read_bytes()
    return gzip.decompress(raw) if raw.startswith(b"\x1f\x8b") else raw


def tile_index(lon, lat, z):
    return (math.floor((lon + 180) / 360 * 2**z),
            math.floor((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**z))


def vector_features(root, box, z):
    west, south, east, north = box
    x0, y0 = tile_index(west, north, z)
    x1, y1 = tile_index(east, south, z)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            path = root / f"explore/tiles/{z}/{x}/{y}.pbf"
            if path.exists():
                yield from mapbox_vector_tile.decode(read(path)).get("roads", {}).get("features", [])


def all_ways(root):
    found = defaultdict(list)
    for record in vector_features(root, KEMANGGISAN, 15):
        props = record["properties"]
        found[props["way"]].append(props)
    return found


def assess(root):
    geographies = json.loads(read(root / "geography/index.json.gz"))
    by_id = {at["id"]: at for at in geographies["areas"]}
    assert set(at["level"] for at in by_id.values()) == {4, 5, 6, 7}
    assert by_id[5802221]["parent"] == 7415048
    jagakarsa = shape(json.loads(read(root / "geography/areas/7415048.json.gz"))["geometry"])
    assert jagakarsa.is_valid and jagakarsa.area < jagakarsa.envelope.area * .92
    by_zoom = json.loads(read(root / "explore/tiles.json.gz"))["zooms"]
    assert set(map(int, by_zoom)) == set(range(8, 16))
    major = list(vector_features(root, (106.56, -6.55, 107.08, -6.08), 10))
    assert len(major) > 100 and max(line["properties"]["h"] for line in major) <= 2
    assert any(line["properties"]["f"] & 16 for line in major)
    widths = json.loads(read(root / "explore/widths.json.gz"))["areas"]
    assert widths["Jabodetabek extract"]["local"]["km"][0] > widths["Jabodetabek extract"]["local"]["km"][1]
    assert "Kecamatan Jagakarsa" in widths
    assert max(path.stat().st_size for path in (root / 'explore/tiles').rglob('*.pbf')) < 2_400_000
    assert sum(entry.stat().st_size for entry in (root / "explore").rglob("*") if entry.is_file()) < 700_000_000
    ways = all_ways(root)
    for way, allowed in EXPECTED.items():
        assert way in ways, f"OSM way {way} missing from physical vectors"
        assert any(tuple(bool(p.get(mode)) for mode in "pwc") == allowed for p in ways[way]), way
    reference = ways[30176771][0]
    records = json.loads(read(root / f'explore/ways/{reference["r"] // 4096}.json.gz'))
    assert records[reference["r"] % 4096][5]["access"] == "private"
    assert any(p.get("wg") for rows in ways.values() for p in rows), "dependent clusters appear before selection"
    print(f"Verified {len(by_id)} polygons, z8–15 level of detail, unknown width, and {len(EXPECTED)} real OSM way fixtures.")
    return ways


def packaged_ids(data, box):
    west, south, east, north = box
    tiles = json.loads((data / "index.json").read_bytes())
    step = tiles["step"]
    ways = set()
    for x in range(math.floor(west / step), math.floor(east / step) + 1):
        for y in range(math.floor(south / step), math.floor(north / step) + 1):
            path = data / f"{x}_{y}.json.gz"
            if path.exists():
                ways.update(row[0] for row in json.loads(read(path))[1])
    return ways


class Versions(osmium.SimpleHandler):
    def __init__(self, ids):
        super().__init__()
        self.versions = {int(key): None for key in ids}

    def way(self, way):
        if way.id in self.versions:
            self.versions[way.id] = [way.version, way.timestamp.isoformat()]


def audit(current, old, new, packaged, source):
    response = ET.parse(current).getroot()
    nodes = {item.get("id"): (float(item.get("lon")), float(item.get("lat"))) for item in response.findall("node")}
    comp_members = response.find(".//way[@id='156921639']")
    complex_limit = Polygon([nodes[item.get("ref")] for item in comp_members.findall("nd")])
    candidates = {}
    for item in response.findall("way"):
        way = int(item.get("id"))
        tags = {tag.get("k"): tag.get("v") for tag in item.findall("tag")}
        name = tags.get("name", "")
        if not tags.get("highway"):
            continue
        line = [nodes[node.get("ref")] for node in item.findall("nd") if node.get("ref") in nodes]
        in_complex = len(line) >= 2 and LineString(line).intersection(complex_limit).length > 1e-5
        if way in EXPECTED or "Kemanggisan Ilir IX" in name or in_complex:
            candidates[way] = (item, tags)
    versions = Versions(candidates)
    versions.apply_file(str(source))
    previous = packaged_ids(old, KEMANGGISAN)
    current_tiles = packaged_ids(packaged, KEMANGGISAN)
    print("way|name|highway|access|foot|car override|old graph|physical|walk|car|current version|extract version")
    for way, (item, tags) in sorted(candidates.items()):
        vectors = new.get(way, ())
        access = tags.get("motorcar") or tags.get("motor_vehicle") or tags.get("vehicle")
        name = tags.get("name") or "Unnamed"
        row = [way, name, tags["highway"], tags.get("access") or "—", tags.get("foot") or "—",
               access or "—", way in previous, way in current_tiles and bool(vectors),
               any(p.get("w") for p in vectors), any(p.get("c") for p in vectors), item.get("version"),
               (versions.versions.get(way) or ["—"])[0]]
        print("|".join(map(str, row)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=Path("dist"))
    parser.add_argument("--current", type=Path)
    parser.add_argument("--old-graph", type=Path)
    parser.add_argument("--source", type=Path)
    args = parser.parse_args()
    records = assess(args.dist)
    if args.current:
        if not args.old_graph or not args.source:
            parser.error("The optional audit needs --current, --old-graph and --source.")
        audit(args.current, args.old_graph, records, args.dist / "atlas-data", args.source)
