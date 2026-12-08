"""Package original-node dependency results into static vector tiles and inspection records."""
import argparse
import gzip
import json
from pathlib import Path
import runpy
import subprocess

import numpy as np
import orjson
import shapely
import shapely.geometry

MODES = "pwcn"
SHARD = 4096
COORD = 10_000_000
ROAD_ZOOMS = (8, 9, 10, 11, 12, 13, 14, 15)
ROAD_CLASSES = ("motorway", "trunk", "primary", "secondary", "tertiary", "local", "service", "path")


def read_gzip(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def save(path, value):
    path.write_bytes(gzip.compress(orjson.dumps(value), compresslevel=5, mtime=0))


def feature(geom, props, level, layer):
    return {"type": "Feature", "geometry": geom, "properties": props,
            "tippecanoe": {"minzoom": level, "layer": layer}}


def road_class(kind):
    base = kind.removesuffix("_link")
    if base in ROAD_CLASSES[:5]:
        return ROAD_CLASSES.index(base)
    if base in ("service", "track", "escape", "busway", "bus_guideway"):
        return 6
    if base in ("residential", "unclassified", "living_street", "road"):
        return 5
    return 7


def width_values(attrs, parse):
    measured = parse(attrs.get("width"))
    carriageway = parse(attrs.get("width:carriageway"))
    estimate = parse(attrs.get("est_width"))
    return measured, carriageway, estimate


def road_properties(way, index, flags, values):
    return {"way": way[0], "r": index, "name": way[1], "h": road_class(way[2]), "f": flags,
            "size": 1 if values[0] or values[1] else 2 if values[2] else 0}


def add_modal_properties(target, row):
    for mode, item in zip(MODES, row):
        category, ordinal, cut, group = map(int, item)
        if not category:
            continue
        target[mode] = category
        target[mode + 'b'] = ordinal
        if cut:
            target[mode + 'x'] = cut
        if group:
            target[mode + 'g'] = group


def lines(nodes, edges, ways, profiles, values, binary):
    indices = edges[:, 3]
    breaks = np.flatnonzero(np.r_[True, indices[1:] != indices[:-1], True])

    def point(index):
        return [int(nodes[index, 0]) / COORD, int(nodes[index, 1]) / COORD]

    def write_line(path, way, way_index, start, end):
        flags = way[3]
        details = road_properties(way, way_index, flags, values[way_index])
        add_modal_properties(details, profiles[:, start])
        details["o"] = int(edges[start, 4])
        details["end"] = int(edges[end, 4])
        level = ROAD_ZOOMS[details["h"]]
        if any(details.get(m) == 3 or details.get(m + "g") for m in MODES):
            level = min(level, 13)
        binary.write(orjson.dumps(feature({"type": "LineString", "coordinates": path}, details, level, "roads")) + b"\n")

    for start, stop in zip(breaks, breaks[1:]):
        way_index = int(indices[start])
        way = ways[way_index]
        path = [point(edges[start, 0]), point(edges[start, 1])]
        start_segment = start
        if stop - start > 1:
            changed = np.any(profiles[:, start + 1:stop] != profiles[:, start:stop - 1], axis=(0, 2))
            changed |= edges[start + 1:stop, 0] != edges[start:stop - 1, 1]
            splits = np.flatnonzero(changed) + start + 1
            for end in (*splits, stop):
                path.extend(point(a) for a in edges[start_segment + 1:end, 1])
                write_line(path, way, way_index, start_segment, end - 1)
                if end < stop:
                    start_segment = end
                    path = [point(edges[end, 0]), point(edges[end, 1])]
        else:
            write_line(path, way, way_index, start, start)


def points(nodes, edges, binary):
    degrees = []
    flags = edges[:, 2]
    ends = edges[:, :2]
    for mask, mode, barrier in [(np.ones(len(edges), dtype=bool), "p", 0), (flags & 12 != 0, "w", 2),
                                (flags & 3 != 0, "c", 1), ((flags & 3 != 0) & (flags & 16 == 0), "n", 1)]:
        count = np.bincount(ends[mask].flatten(), minlength=len(nodes))
        degrees.append(np.where(nodes[:, 2] & barrier != 0, 0, count))
    for index in np.flatnonzero((degrees[0] >= 3) | (nodes[:, 2] & 27 != 0)):
        x, y, flags = map(int, nodes[index])
        props = {"f": flags, **{mode: int(d[index]) for mode, d in zip(MODES, degrees) if d[index] >= 3}}
        kind = "barriers" if flags & 27 else "junctions"
        binary.write(orjson.dumps(feature({"type": "Point", "coordinates": [x / COORD, y / COORD]},
                                          props, 15, kind)) + b"\n")


def write_records(source, output, ways, values):
    metadata = output / "ways"
    metadata.mkdir(parents=True, exist_ok=True)
    for start in range(0, len(ways), SHARD):
        rows = [[*w[:5], w[5], list(v)] for w, v in zip(ways[start:start + SHARD], values[start:start + SHARD])]
        save(metadata / f"{start // SHARD}.json.gz", rows)
    for mode in MODES:
        cuts = np.fromfile(source / f"cuts-{mode}.bin", dtype="<u4").reshape((-1, 10))
        cuts = cuts[np.argsort(cuts[:, 0])]
        groups = cuts[:, 0] // SHARD
        limits = np.flatnonzero(np.r_[True, groups[1:] != groups[:-1], True])
        folder = output / "cuts" / mode
        folder.mkdir(parents=True, exist_ok=True)
        if not len(cuts):
            continue
        for lo, hi in zip(limits, limits[1:]):
            save(folder / f"{groups[lo]}.json.gz", cuts[lo:hi].tolist())


def completeness(nodes, edges, ways, values, geo):
    lengths = np.hypot((nodes[edges[:, 0], 0] - nodes[edges[:, 1], 0]) * .994,
                       nodes[edges[:, 0], 1] - nodes[edges[:, 1], 1]) * .0111195
    way_classes = np.array([road_class(row[2]) for row in ways])
    known = np.array([1 if a or b else 2 if c else 0 for a, b, c in values], dtype="int8")
    index = edges[:, 3]
    mx = (nodes[edges[:, 0], 0] + nodes[edges[:, 1], 0]) / (2 * COORD)
    my = (nodes[edges[:, 0], 1] + nodes[edges[:, 1], 1]) / (2 * COORD)
    result = {}

    def summarize(mask):
        selected = index[mask]
        group = way_classes[selected] * 3 + known[selected]
        meters = np.bincount(group, weights=lengths[mask], minlength=24)
        counts = np.bincount(group, minlength=24)
        return { ROAD_CLASSES[i]: {"km": [round(float(d) / 1000, 4) for d in meters[i * 3:i * 3 + 3]],
                                     "segments": counts[i * 3:i * 3 + 3].tolist()} for i in range(8) }

    result["Jabodetabek extract"] = summarize(slice(None))
    for props in read_gzip(geo / "index.json.gz")["areas"]:
        if props["level"] != 5 and (props["level"] != 6 or props["name"].casefold() not in {"jagakarsa", "ciputat", "palmerah"}):
            continue
        geom = shapely.geometry.shape(read_gzip(geo / "areas" / f'{props["id"]}.json.gz')["geometry"])
        shapely.prepare(geom)
        keep = shapely.contains_xy(geom, mx, my)
        if keep.any():
            result[props["title"]] = summarize(keep)
    return {"columns": ["unknown", "recorded", "estimated"],
            "units": "mapped segment length in km and original segment counts",
            "assignment": "administrative polygon at segment midpoint",
            "areas": result}


def build(source, output, geo, tippecanoe):
    parse = runpy.run_path(Path(__file__).with_name("build-atlas.py"))["meters_from_tag"]
    nodes = np.memmap(source / "nodes.bin", dtype="<i4", mode="r").reshape((-1, 3))
    edges = np.memmap(source / "edges.bin", dtype="<u4", mode="r").reshape((-1, 5))
    ways = json.loads((source / "ways.json").read_bytes())
    profiles = np.stack([np.memmap(source / f"mode-{mode}.bin", dtype="<u4", mode="r").reshape((-1, 4)) for mode in MODES])
    values = [width_values(way[5], parse) for way in ways]
    output.mkdir(parents=True, exist_ok=True)
    widths = completeness(nodes, edges, ways, values, geo)
    save(output / "widths.json.gz", widths)
    write_records(source, output, ways, values)
    stream = source / "atlas.ndjson"
    with stream.open("wb") as binary:
        lines(nodes, edges, ways, profiles, values, binary)
        points(nodes, edges, binary)
    print(f"{len(edges):,} physical segments prepared; {stream.stat().st_size / 1e6:.1f} MB of source vectors", flush=True)
    tiles = output / "tiles"
    cmd = [str(tippecanoe), "-e", str(tiles), "-f", "-Z8", "-z15", "-P", "-q", "-pf", "-pk", "-pS",
           "--maximum-tile-bytes=2400000", "--attribution=© OpenStreetMap contributors", str(stream)]
    subprocess.run(cmd, check=True)
    by_zoom = {}
    for path in sorted(tiles.glob("*/*/*.pbf")):
        z, x, y = path.relative_to(tiles).with_suffix("").parts
        by_zoom.setdefault(z, []).append(f"{x}/{y}")
    if any(str(z) not in by_zoom for z in range(8, 16)):
        raise RuntimeError("An expected atlas zoom is empty")
    save(output / "tiles.json.gz", {"version": 1, "zooms": by_zoom, "maxZoom": 15})
    print("Vector tile counts", {int(z): len(rows) for z, rows in by_zoom.items()}, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("dist/explore"))
    parser.add_argument("--geography", type=Path, default=Path("dist/geography"))
    parser.add_argument("--tippecanoe", type=Path, default=Path("tippecanoe"))
    args = parser.parse_args()
    build(args.source, args.output, args.geography, args.tippecanoe)
