"""Build the two small land layers the web app uses beside the Survey of India boundary.

  assets/geojson/sri_lanka.geojson     Sri Lanka only (stray pieces of the Tamil Nadu coast removed)
  assets/geojson/region_land.geojson   neighbouring land, with no international borders drawn

The Survey of India boundary itself is read, never modified.
Run from anywhere:  python prepare_web_layers.py
"""
import json
from pathlib import Path

import geopandas as gpd
from shapely import set_precision
from shapely.geometry import box, mapping
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "assets" / "geojson"
DATA = ROOT / "data"


def parts(geom):
    return list(geom.geoms) if hasattr(geom, "geoms") else [geom]


def write(path, geoms, name):
    features = [{"type": "Feature", "properties": {"name": name}, "geometry": mapping(g)} for g in geoms]
    path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    print(f"{path.relative_to(ROOT)}: {len(features)} shapes, {path.stat().st_size / 1024:.0f} KB")


india = gpd.read_file(WEB / "india_soi_boundary.geojson").geometry.union_all()

# Sri Lanka lies east of 79.5 E; anything west of that in this layer is the Indian coast.
source = gpd.read_file(DATA / "sri_lanka_smooth.geojson")
lanka = [p for g in source.geometry for p in parts(g)
         if p.bounds[0] > 79.5 and p.intersection(india).area < 0.01 * p.area]
for target in (WEB / "sri_lanka.geojson", DATA / "sri_lanka_smooth.geojson"):
    write(target, lanka, "Sri Lanka")

land = gpd.read_file(DATA / "ne_10m_land.geojson").geometry.make_valid().union_all().intersection(box(55, -3, 112, 48))
outside = land.difference(india)
# Opening removes thin slivers where the two coastlines disagree; the overlap sits beneath India on the map.
outside = outside.buffer(-0.04).buffer(0.06).intersection(unary_union([land, india]))
outside = set_precision(outside.simplify(0.01), 0.001)
write(WEB / "region_land.geojson", [p for p in parts(outside) if p.geom_type == "Polygon" and p.area > 0.002], "Land")
