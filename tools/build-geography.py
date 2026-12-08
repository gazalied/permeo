"""Build searchable OSM administrative relations and a restrained reference map."""
import argparse
import gzip
import json
from pathlib import Path

import osmium
import shapely
from shapely.geometry import LineString, Point, box, mapping

BOUNDS = box(106.28, -6.88, 107.38, -5.14)


def geo_feature(geometry, **properties):
    return {"type": "Feature", "geometry": mapping(geometry), "properties": properties}



class Geography(osmium.SimpleHandler):
    def __init__(self, administrative, context):
        super().__init__()
        self.admin = administrative
        self.context = context
        self.factory = osmium.geom.WKBFactory()

    def record(self, key, geometry, name, kind):
        if geometry.is_empty:
            return
        feature = geo_feature(geometry.simplify(.000027, preserve_topology=True),
                              name=name, kind=kind)
        self.context[key] = feature

    def node(self, node):
        tags = node.tags
        name = tags.get("name", "")
        if not name:
            return
        kind = self.point_type(tags)
        if not kind or not node.location.valid():
            return
        point = Point(node.lon, node.lat)
        if BOUNDS.covers(point):
            self.record(("n", node.id), point, name, kind)

    @staticmethod
    def point_type(tags):
        if tags.get("railway") == "station" and tags.get("station") not in ("freight", "yard"):
            return "station"
        if tags.get("aeroway") == "aerodrome" or tags.get("tourism") in ("zoo", "theme_park") or tags.get("historic") == "monument":
            return "landmark"
        return None

    def way(self, way):
        tags = way.tags
        if tags.get("railway") in ("rail", "light_rail", "subway", "monorail") and not tags.get("service"):
            kind = "rail"
        elif tags.get("waterway") in ("river", "canal"):
            kind = "waterway"
        else:
            return
        coordinates = [(p.lon, p.lat) for p in way.nodes if p.location.valid()]
        if len(coordinates) < 2:
            return
        clipped = LineString(coordinates).intersection(BOUNDS)
        if clipped.geom_type in ("LineString", "MultiLineString"):
            self.record(("w", way.id), clipped, tags.get("name", ""), kind)

    def area(self, area):
        tags = area.tags
        name = tags.get("name", "")
        level = tags.get("admin_level", "")
        admin = (not area.from_way() and tags.get("boundary") == "administrative"
                 and level in ("4", "5", "6", "7") and name)
        water = tags.get("natural") == "water" or tags.get("waterway") == "riverbank"
        point = self.point_type(tags) if name else None
        if not (admin or water or point):
            return
        try:
            geom = shapely.from_wkb(self.factory.create_multipolygon(area))
        except (RuntimeError, ValueError, shapely.GEOSException):
            return
        if geom.is_empty or not geom.is_valid or not geom.intersects(BOUNDS):
            return
        key = area.orig_id()
        if admin:
            current = self.admin.get(key)
            # Provincial extracts can duplicate a relation. Prefer a valid larger assembly.
            if current is None or geom.area > current[2].area:
                self.admin[key] = (name, int(level), geom, tags.get("border_status", ""),
                                   tags.get("official_name:id") or tags.get("official_name", ""), tags.get("place", ""))
        if water and geom.area >= .000001:
            variant = geom.intersection(BOUNDS)
            if variant.geom_type in ("Polygon", "MultiPolygon"):
                self.record(("a", area.id), variant, name, "water")
        elif point:
            point_geom = geom.representative_point()
            if BOUNDS.covers(point_geom):
                self.record(("a", area.id), point_geom, name, point)


def write_gzip(path, value):
    path.write_bytes(gzip.compress(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0))


def build(sources, output):
    admin, context = {}, {}
    for source in sources:
        Geography(admin, context).apply_file(str(source), locations=True, idx="flex_mem")
        print(source.name, len(admin), len(context), flush=True)
    output.mkdir(parents=True, exist_ok=True)
    areas = output / "areas"
    areas.mkdir(exist_ok=True)
    index = []
    by_level = {level: [(key, value[2]) for key, value in admin.items() if value[1] == level]
                for level in (4, 5, 6, 7)}
    trees = {level: shapely.STRtree([point for _, point in rows]) for level, rows in by_level.items()}
    for key, (name, level, geom, status, official, place) in sorted(admin.items()):
        point = geom.representative_point()
        parent = None
        if level > 4:
            matches = trees[level - 1].query(point, predicate="covered_by")
            if len(matches):
                parent = min((by_level[level - 1][i] for i in matches), key=lambda row: row[1].area)[0]
        prefix = {4: "Provinsi", 5: "Kota" if place == "city" else "Kota / Kabupaten",
                  6: "Kecamatan", 7: "Kelurahan / Desa"}[level]
        recognized = {4: ("provinsi ",), 5: ("kota ", "kabupaten "), 6: ("kecamatan ",), 7: ("kelurahan ", "desa ")}[level]
        formal = official if official.lower().startswith(recognized) else name
        title = formal if formal.lower().startswith(recognized) else prefix + " " + formal
        if level == 5 and formal.lower().startswith(("kab ", "kab. ")):
            title = "Kabupaten " + formal.split(" ", 1)[1]
        props = {"id": key, "name": name, "title": title, "level": level, "parent": parent,
                 "center": [round(point.x, 6), round(point.y, 6)], "bounds": geom.bounds,
                 "relation": key, "status": status}
        index.append(props)
        write_gzip(areas / f"{key}.json.gz", geo_feature(geom, **props))
    for name, ids in {"Jagakarsa": (7415048, 5802221)}.items():
        lookup = {entry["id"]: entry for entry in index}
        if not all(i in lookup for i in ids) or lookup[ids[1]]["parent"] != ids[0]:
            raise RuntimeError(f"Incomplete or inconsistent OSM geometry for {name}")
    write_gzip(output / "index.json.gz", {"source": "OpenStreetMap administrative relations (ODbL 1.0)",
                                        "levels": [4, 5, 6, 7], "areas": index})
    write_gzip(output / "context.json.gz", {"type": "FeatureCollection", "features": list(context.values())})
    print("Administrative levels", {k: len(v) for k, v in by_level.items()}, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", nargs="+", type=Path)
    parser.add_argument("--output", type=Path, default=Path("dist/geography"))
    args = parser.parse_args()
    build(args.inputs, args.output)
