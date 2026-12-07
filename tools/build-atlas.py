"""Build tiled PERMEO graphs from original OSM node and way references."""
import argparse
from collections import defaultdict
import gzip
import hashlib
import json
from pathlib import Path

import osmium

# The rectangular source coverage includes a margin outside Jabodetabek.
BOUNDS = (106.28, -6.88, 107.38, -5.14)
STEP = 300_000  # 0.03° in OSM integer coordinates
COORD = 10_000_000
CAR = set("motorway trunk primary secondary tertiary residential unclassified living_street service road track".split())
CAR |= {kind + "_link" for kind in ("motorway", "trunk", "primary", "secondary", "tertiary")}
WALK = (CAR - {"motorway", "motorway_link", "trunk", "trunk_link"}) | set(
    "pedestrian footway path steps cycleway bridleway corridor platform".split()
)
ALLOWED = {"yes", "designated", "permissive", "official"}
RESTRICTED = {"no", "private", "destination", "customers", "permit", "delivery",
              "agricultural", "forestry", "discouraged", "use_sidepath", "military"}
CAR_BARRIERS = set("bollard block bus_trap cycle_barrier jersey_barrier gate lift_gate swing_gate chain planter sally_port stile kissing_gate turnstile kent_carriage_gap log rope".split())
WALK_BARRIERS = {"wall", "fence", "hedge", "retaining_wall", "sally_port", "jersey_barrier", "block"}
GATES = {"gate", "lift_gate", "swing_gate", "chain", "sally_port"}
TAGS = set("highway name ref area access motorcar motor_vehicle vehicle foot oneway oneway:motorcar oneway:motor_vehicle oneway:vehicle oneway:foot foot:forward foot:backward motorcar:forward motorcar:backward motor_vehicle:forward motor_vehicle:backward vehicle:forward vehicle:backward access:forward access:backward junction toll toll:motorcar toll:motor_vehicle bridge tunnel layer service sidewalk sidewalk:both sidewalk:left sidewalk:right barrier locked motorroad".split())


def access(tags, keys):
    return next((tags[key] for key in keys if tags.get(key)), None)


def road_profile(tags):
    kind = tags.get("highway")
    if not kind or tags.get("area") == "yes":
        return None
    if kind in {"construction", "proposed", "abandoned", "raceway", "busway", "escape",
                "elevator", "crossing", "planned", "razed", "demolished"}:
        return None
    specific_car = access(tags, ("motorcar", "motor_vehicle", "vehicle"))
    specific_foot = tags.get("foot")
    general = tags.get("access")
    car = (kind in CAR or specific_car in ALLOWED) and (specific_car or general) not in RESTRICTED
    if kind == "service" and tags.get("service") in {"driveway", "parking_aisle", "drive-through", "emergency_access"}:
        car = specific_car in ALLOWED and car
    walk_default = kind in WALK or any(tags.get(key) in ("yes", "both", "left", "right") for key in
                                       ("sidewalk", "sidewalk:both", "sidewalk:left", "sidewalk:right"))
    walk = (walk_default or specific_foot in ALLOWED) and (specific_foot or general) not in RESTRICTED
    if kind in {"motorway", "motorway_link"} or tags.get("motorroad") == "yes":
        walk = specific_foot in ALLOWED and walk
    # Lower two bits are vehicular travel directions and the next two walking.
    flags = 0
    for enabled, keys, oneway, implicit, shift in [
        (car, ("motorcar", "motor_vehicle", "vehicle", "access"),
         access(tags, ("oneway:motorcar", "oneway:motor_vehicle", "oneway:vehicle", "oneway")),
         kind == "motorway" or tags.get("junction") in {"roundabout", "circular"}, 0),
        (walk, ("foot", "access"), tags.get("oneway:foot"), False, 2),
    ]:
        if not enabled:
            continue
        if oneway in {"reversible", "alternating"}:
            flags |= 32
            continue
        for direction, allowed, bit in [
            ("forward", oneway != "-1", 1),
            ("backward", oneway not in {"true", "1", "yes"} and (oneway is not None or not implicit), 2),
        ]:
            directional = access(tags, (key + ":" + direction for key in keys))
            if allowed and directional not in RESTRICTED:
                flags |= bit << shift
    if not flags & 15:
        return None
    if access(tags, ("toll:motorcar", "toll:motor_vehicle", "toll")) == "yes":
        flags |= 16
    if any(key.endswith(":conditional") for key in tags) or tags.get("highway") == "road":
        flags |= 32
    if tags.get("bridge") not in (None, "no"):
        flags |= 64
    if tags.get("tunnel") not in (None, "no"):
        flags |= 128
    return (tags.get("name") or tags.get("ref") or "", kind, flags, tags.get("layer", ""))


def node_profile(tags):
    """Return blocked car/foot bits and an uncertainty bit for signed gates."""
    barrier = tags.get("barrier")
    locked = tags.get("locked") == "yes"
    motor = access(tags, ("motorcar", "motor_vehicle", "vehicle", "access"))
    foot = access(tags, ("foot", "access"))
    if not barrier and motor not in RESTRICTED and foot not in RESTRICTED:
        return 4 if any(key.endswith(":conditional") for key in tags) else 0
    block_car = motor in RESTRICTED or motor not in ALLOWED and (locked or barrier in CAR_BARRIERS or barrier in WALK_BARRIERS)
    block_walk = foot in RESTRICTED or foot not in ALLOWED and (locked or barrier in WALK_BARRIERS)
    uncertain = (barrier in GATES and (motor is None or foot is None)
                 or any(key.endswith(":conditional") for key in tags))
    return int(block_car) + 2 * int(block_walk) + 4 * int(uncertain)


def tags_of(element):
    return {tag.k: tag.v for tag in element.tags if tag.k in TAGS or tag.k.endswith(":conditional")}


class Extract(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.locations = osmium.index.create_map("sparse_mem_map")
        self.node_tags = {}
        self.node_count = 0
        self.ways = {}

    def location(self, node_id):
        try:
            return self.locations.get(node_id)
        except KeyError:
            return None

    def node(self, node):
        w, s, e, n = BOUNDS
        # Keep an overscan for road segments crossing the published data boundary.
        if node.location.valid() and w - .015 <= node.lon <= e + .015 and s - .015 <= node.lat <= n + .015:
            self.locations.set(node.id, node.location)
            self.node_count += 1
            if len(node.tags) or node.id in self.node_tags:
                previous = self.node_tags.get(node.id)
                if previous is None or node.version >= previous[1]:
                    self.node_tags[node.id] = (node_profile(tags_of(node)), node.version)

    def way(self, way):
        if not way.tags.get("highway"):
            return
        profile = road_profile(tags_of(way))
        if profile is None:
            return
        refs = tuple(node.ref for node in way.nodes)
        if any(self.location(ref) is not None for ref in refs):
            before = self.ways.get(way.id)
            if before is None or (way.version, len(refs)) > (before[0], len(before[1])):
                self.ways[way.id] = (way.version, refs, profile)


class ReadNodes(osmium.SimpleHandler):
    def __init__(self, extractor):
        super().__init__()
        self.node = extractor.node


class ReadWays(osmium.SimpleHandler):
    def __init__(self, extractor):
        super().__init__()
        self.way = extractor.way


class Tile:
    def __init__(self):
        self.nodes = []
        self.node_index = {}
        self.ways = []
        self.way_index = {}
        self.segments = []

    def add(self, first, last, a, b, way, offset, profile, node_tags):
        for key, location in ((first, a), (last, b)):
            if key not in self.node_index:
                self.node_index[key] = len(self.nodes)
                self.nodes.append([key, location.x, location.y, node_tags.get(key, (0,))[0]])
        if way not in self.way_index:
            self.way_index[way] = len(self.ways)
            self.ways.append([way, *profile])
        self.segments.extend((self.node_index[first], self.node_index[last], self.way_index[way], offset))


def source_info(path):
    with osmium.io.Reader(str(path)) as reader:
        header_stamp = reader.header().get("osmosis_replication_timestamp")
    state = path.with_suffix("").with_suffix(".state.txt")
    stamp = None
    if state.is_file():
        stamp = next((line.split("=", 1)[1].replace("\\:", ":") for line in state.read_text().splitlines()
                      if line.startswith("timestamp=")), None)
    with path.open("rb") as binary:
        checksum = hashlib.file_digest(binary, "sha256").hexdigest()
    return {"file": path.name, "timestamp": header_stamp or stamp,
            "stateTimestamp": stamp, "sha256": checksum}


def build(paths, output):
    data = Extract()
    for path in paths:
        ReadNodes(data).apply_file(str(path))
    print(f"{data.node_count:,} source node records in coverage", flush=True)
    for path in paths:
        ReadWays(data).apply_file(str(path))
    print(f"{len(data.ways):,} eligible highway ways", flush=True)
    tiles = defaultdict(Tile)
    unique = 0
    for way, (_, refs, profile) in sorted(data.ways.items()):
        locations = [data.location(ref) for ref in refs]
        for offset, (first, last) in enumerate(zip(refs, refs[1:])):
            a, b = locations[offset:offset + 2]
            if first == last or a is None or b is None:
                continue
            west, east = sorted((a.x, b.x))
            south, north = sorted((a.y, b.y))
            w, s, e, n = BOUNDS
            if west > e * COORD or east < w * COORD or south > n * COORD or north < s * COORD:
                continue
            for x in range(west // STEP, east // STEP + 1):
                for y in range(south // STEP, north // STEP + 1):
                    tiles[f"{x}_{y}"].add(first, last, a, b, way, offset, profile, data.node_tags)
            unique += 1
    if not tiles:
        raise SystemExit("No highway graph generated")
    output.mkdir(parents=True, exist_ok=True)
    for stale in output.glob("*.json.gz"):
        stale.unlink()
    tile_info = {}
    for key, tile in sorted(tiles.items()):
        raw = json.dumps([tile.nodes, tile.ways, tile.segments], ensure_ascii=False, separators=(",", ":"))
        path = output / f"{key}.json.gz"
        compressed = gzip.compress(raw.encode(), compresslevel=5, mtime=0)
        path.write_bytes(compressed)
        tile_info[key] = [len(tile.segments) // 4, len(compressed)]
    manifest = {
        "schema": 1, "bounds": BOUNDS, "step": STEP / COORD, "coordinateScale": COORD,
        "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors",
        "sources": [source_info(path) for path in paths],
        "segments": unique, "tiles": tile_info,
    }
    (output / "index.json").write_text(json.dumps(manifest, separators=(",", ":")))
    print(f"{unique:,} original segments in {len(tiles):,} graph tiles "
          f"({sum(row[1] for row in tile_info.values()) / 1e6:.1f} MB)", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", nargs="+", type=Path)
    parser.add_argument("--output", type=Path, default=Path("dist/atlas-data"))
    args = parser.parse_args()
    build(args.inputs, args.output)
