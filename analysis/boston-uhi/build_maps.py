"""Rebuild the Boston Urban Heat Island maps and numbers from public data.

    pip install numpy rasterio geopandas pillow
    python build_maps.py

Downloads go to ./data (not committed). Maps and overlay.json go to
project_popups/assets/boston-uhi, and every number on the page goes to numbers.json.
All five maps share one grid: UTM zone 19N, 30 m cells, same corners.
"""
import json
import urllib.request
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
from PIL import Image, ImageDraw
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform, transform_bounds
from shapely.ops import polylabel

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
OUT = HERE.parents[1] / "project_popups/assets/boston-uhi"
DATA.mkdir(exist_ok=True)

CRS = "EPSG:32619"  # the Landsat scene's own grid, so pixels are never resampled
WEST, NORTH, WIDTH, HEIGHT = 297315, 4711335, 1830, 1610  # metres, metres, cells, cells
T = from_origin(WEST, NORTH, 30, 30)
EAST, SOUTH = WEST + 30 * WIDTH, NORTH - 30 * HEIGHT

STAC = "https://planetarycomputer.microsoft.com/api"
TRACTS = "https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_25_tract_500k.zip"
# City of Boston, public domain (PDDL). Kept here because the site refuses scripted downloads:
# https://data.boston.gov/dataset/5997399b-c665-4600-848f-a2a32834f009
NEIGHBORHOODS = HERE / "neighborhoods.geojson"
COUNTIES = ["005", "009", "017", "021", "023", "025"]


# ---------- download ----------
def fetch(url, name):
    path = DATA / name
    if not path.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "boston-uhi-maps/1.0"})
        path.write_bytes(urllib.request.urlopen(req, timeout=180).read())
    return path


def landsat(band):
    """One band of the July 19, 2024 scene. Row 031 first, gaps filled from row 030."""
    cache = DATA / f"{band}.npy"
    if cache.exists():
        return np.load(cache)
    token = json.load(urllib.request.urlopen(f"{STAC}/sas/v1/token/landsat-c2-l2"))["token"]
    empty = 1 if band == "qa_pixel" else 0
    out = np.full((HEIGHT, WIDTH), empty, "uint16")
    for row in ("031", "030"):
        item = json.load(urllib.request.urlopen(
            f"{STAC}/stac/v1/collections/landsat-c2-l2/items/LC08_L2SP_012{row}_20240719_02_T1"))
        with rasterio.open("/vsicurl/" + item["assets"][band]["href"] + "?" + token) as src:
            win = rasterio.windows.from_bounds(WEST, SOUTH, EAST, NORTH, src.transform)
            win = win.round_offsets().round_lengths()
            assert src.crs.to_string() == CRS
            assert abs(src.window_transform(win).c - WEST) < 1 and abs(src.window_transform(win).f - NORTH) < 1
            part = src.read(1, window=win, boundless=True, fill_value=empty)
        out = np.where(out == empty, part, out)
    np.save(cache, out)
    return out


def land_cover():
    b = transform_bounds(CRS, "EPSG:5070", WEST - 500, SOUTH - 500, EAST + 500, NORTH + 500)
    path = fetch(
        "https://www.mrlc.gov/geoserver/mrlc_download/wcs?service=WCS&version=2.0.1&request=GetCoverage"
        "&coverageId=mrlc_download__NLCD_2021_Land_Cover_L48&format=image/geotiff"
        f"&subset=X({b[0]:.0f},{b[2]:.0f})&subset=Y({b[1]:.0f},{b[3]:.0f})", "nlcd_2021.tif")
    out = np.zeros((HEIGHT, WIDTH), "uint8")
    with rasterio.open(path) as src:
        reproject(src.read(1), out, src_transform=src.transform, src_crs=src.crs,
                  dst_transform=T, dst_crs=CRS, resampling=Resampling.nearest)
    return out


def income():
    """Median household income by tract, ACS 2020-2024 (table B19013)."""
    out = {}
    for c in COUNTIES:
        path = fetch("https://api.censusreporter.org/1.0/data/show/latest?table_ids=B19013"
                     f"&geo_ids=140|05000US25{c}", f"income_{c}.json")
        j = json.loads(path.read_text())
        assert j["release"]["years"] == "2020-2024", j["release"]
        out.update({k[-11:]: v["B19013"]["estimate"]["B19013001"] for k, v in j["data"].items()})
    return out


# ---------- measurements ----------
thermal, red, nir, qa = (landsat(b) for b in ("lwir11", "red", "nir08", "qa_pixel"))
lst = np.where(thermal > 0, thermal * 0.00341802 + 149.0 - 273.15, np.nan)
red, nir = red * 2.75e-5 - 0.2, nir * 2.75e-5 - 0.2
ndvi = np.clip((nir - red) / (nir + red), -1, 1)
cloud = (qa & 0b11110) > 0  # dilated cloud, cirrus, cloud, cloud shadow
cover = land_cover()
ok = np.isfinite(lst) & ~cloud
water = cover == 11
land = ok & ~water

CLASSES = {
    "water": [11], "forest": [41, 42, 43], "wetland": [90, 95],
    "other": [31, 52, 71, 81, 82],
    "dev_open": [21], "dev_low": [22], "dev_medium": [23], "dev_high": [24],
}
developed = np.isin(cover, [21, 22, 23, 24])
mean = lambda m: round(float(lst[m].mean()), 2)
N = {"cloud_share": round(float((~ok).mean()), 4)}
N["class_mean"] = {k: mean(ok & np.isin(cover, v)) for k, v in CLASSES.items()}
N["class_ndvi"] = {k: round(float(ndvi[ok & np.isin(cover, v)].mean()), 2) for k, v in CLASSES.items()}
N["class_land_share"] = {k: round(float((land & np.isin(cover, v)).sum() / land.sum()), 3) for k, v in CLASSES.items()}
N["developed_mean"] = mean(ok & developed)
N["r_ndvi_lst_land"] = round(float(np.corrcoef(ndvi[land], lst[land])[0, 1]), 3)

ZONES = [28, 34, 41]
zone = np.digitize(np.nan_to_num(lst), ZONES)
N["zone_share_of_land"] = [round(float((zone[land] == i).mean()), 3) for i in range(4)]
N["zone_share_of_dev_high"] = [round(float((zone[land & (cover == 24)] == i).mean()), 3) for i in range(4)]

edges = np.arange(0.0, 0.951, 0.05)
b = np.digitize(ndvi[land], edges) - 1
N["ndvi_curve"] = []
for i in range(len(edges) - 1):
    v = lst[land][b == i]
    if v.size >= 2000:
        lo, hi = np.percentile(v, [10, 90])
        N["ndvi_curve"].append([round(float(edges[i] + 0.025), 3), round(float(v.mean()), 2),
                                round(float(lo), 2), round(float(hi), 2), int(v.size)])

# neighborhoods
hoods = gpd.read_file(NEIGHBORHOODS).to_crs(CRS)
name = next(c for c in hoods.columns if "neigh" in c.lower())
hood_id = rasterize([(g, i + 1) for i, g in enumerate(hoods.geometry)], (HEIGHT, WIDTH), transform=T, dtype="uint8")
N["neighborhoods"] = sorted(([r[name], mean(land & (hood_id == i + 1))] for i, r in hoods.iterrows()), key=lambda x: -x[1])
N["boston_mean"] = mean(land & (hood_id > 0))

# census tracts. Ones cut by the map edge are drawn, but only those centred on the map are counted.
tr = gpd.read_file(f"zip://{fetch(TRACTS, 'tracts.zip')}").to_crs(CRS)
tr = tr.cx[WEST:EAST, SOUTH:NORTH].reset_index(drop=True)
centre = tr.representative_point()
tr["counted"] = centre.x.between(WEST, EAST) & centre.y.between(SOUTH, NORTH)
tid = rasterize([(g, i + 1) for i, g in enumerate(tr.geometry)], (HEIGHT, WIDTH), transform=T, dtype="int32")
count = np.bincount(tid[land], minlength=len(tr) + 1)[1:]
total = np.bincount(tid[land], lst[land], minlength=len(tr) + 1)[1:]
seen = np.bincount(tid[ok], minlength=len(tr) + 1)[1:] / np.maximum(np.bincount(tid.ravel(), minlength=len(tr) + 1)[1:], 1)
tr["lst"] = np.where((count > 50) & (seen > 0.5), total / np.maximum(count, 1), np.nan)
tr["income"] = tr.GEOID.map(income())
tr["boston"] = centre.within(hoods.union_all())
N["tracts_counted"] = int((tr.counted & tr.lst.notna()).sum())
N["income"] = {}
for label, group in (("map", tr[tr.counted]), ("boston", tr[tr.boston])):
    g = group.dropna(subset=["lst", "income"])
    q = g.groupby(g.income.rank(method="first").sub(1).floordiv(len(g) / 4).astype(int))
    N["income"][label] = {"tracts": len(g), "r": round(float(g.lst.corr(g.income)), 3),
                          "quarter_lst": q.lst.mean().round(2).tolist(),
                          "quarter_median_income": q.income.median().round(0).tolist()}
(HERE / "numbers.json").write_text(json.dumps(N, indent=1))


# ---------- maps ----------
def ramp(values, lo, hi, stops):
    c = np.array([[int(s[i:i + 2], 16) for i in (1, 3, 5)] for s in stops], float)
    x = np.clip((np.nan_to_num(values, nan=lo) - lo) / (hi - lo), 0, 1) * (len(stops) - 1)
    i = np.minimum(x.astype(int), len(stops) - 2)
    f = (x - i)[..., None]
    return (c[i] * (1 - f) + c[i + 1] * f).astype("uint8")


rgb = lambda s: tuple(int(s[i:i + 2], 16) for i in (1, 3, 5))
HEAT = ["#fff6d5", "#fdd583", "#f79d45", "#de5130", "#9c1a3b", "#430b33"]
GREEN = ["#f6f2e4", "#d5e3ae", "#9cc479", "#57994f", "#216a38", "#07401f"]
SEA, NODATA = rgb("#cfdde8"), rgb("#bdbdbd")
COVER = {"water": "#a9cbe3", "forest": "#2f7d5b", "wetland": "#8fc7ad", "other": "#e6d58f",
         "dev_open": "#e4e1de", "dev_low": "#bdb8b5", "dev_medium": "#827c7a", "dev_high": "#35302f"}
ZONE = ["#fff1c4", "#f9b45c", "#d9482d", "#560d35"]


def save(a, filename, quality=80):
    im = a if isinstance(a, Image.Image) else Image.fromarray(a)
    im.save(OUT / filename, "WEBP", quality=quality, method=6)
    print(filename, im.size, round((OUT / filename).stat().st_size / 1e3), "KB")


m = ramp(lst, 15, 45, HEAT); m[~ok] = NODATA; save(m, "surface-temperature.webp")
m = ramp(ndvi, 0, 0.9, GREEN); m[~ok] = NODATA; m[water] = SEA; save(m, "vegetation.webp", 65)
m = np.zeros((HEIGHT, WIDTH, 3), "uint8") + 255
for k, v in CLASSES.items():
    m[np.isin(cover, v)] = rgb(COVER[k])
save(m, "land-cover.webp", 60)
m = np.array([rgb(c) for c in ZONE], "uint8")[zone]; m[~ok] = NODATA; save(m, "temperature-zones.webp")

# tracts: drawn at 2x, then cut to land so the coast stays readable
S = 2
im = Image.new("RGB", (WIDTH * S, HEIGHT * S), NODATA)
d = ImageDraw.Draw(im)
px = lambda ring: [((x - WEST) / 30 * S, (NORTH - y) / 30 * S) for x, y in ring.coords]
color = ramp(tr.lst.to_numpy()[None], 15, 45, HEAT)[0]  # same scale as the temperature map
polys = [(p, tuple(int(v) for v in c) if np.isfinite(t) else NODATA)
         for g, c, t in zip(tr.geometry, color, tr.lst) for p in getattr(g, "geoms", [g])]
for p, c in polys:
    d.polygon(px(p.exterior), fill=c)
for p, _ in polys:
    d.line(px(p.exterior), fill=(255, 255, 255), width=2)
a = np.array(im); a[np.kron(water, np.ones((S, S), bool))] = SEA
save(Image.fromarray(a).resize((WIDTH, HEIGHT), Image.LANCZOS), "census-tracts.webp")

# ---------- outlines and place names, in map cells ----------
cell = lambda x, y: [round((x - WEST) / 30, 1), round((NORTH - y) / 30, 1)]
rings = lambda g: [[cell(x, y) for x, y in p.exterior.coords] for p in getattr(g, "geoms", [g]) if p.area > 2e5]
near = hoods.simplify_coverage(25) if hasattr(hoods, "simplify_coverage") else hoods.simplify(25)
main = hoods[name] != "Harbor Islands"
middle = lambda g: polylabel(max(getattr(g, "geoms", [g]), key=lambda p: p.area), 20).coords[0]
by_size = hoods[main].assign(area=hoods.area).sort_values("area", ascending=False)  # where names collide, the page keeps the first
# town positions: USGS Geographic Names Information System, public domain
places = sorted(json.loads((HERE / "places.json").read_text()), key=lambda p: p["rank"])
xs, ys = transform("EPSG:4326", CRS, [p["lon"] for p in places], [p["lat"] for p in places])
overlay = {
    "width": WIDTH, "height": HEIGHT,
    "boston": rings(near[main].union_all().buffer(0)),
    "hoods": [r for g in near[main] for r in rings(g)],
    "labels": [[p["name"], *cell(x, y), p["rank"]] for p, x, y in zip(places, xs, ys)]
    + [[r[name], *cell(*middle(r.geometry)), 3] for _, r in by_size.iterrows()],
}
(OUT / "overlay.json").write_text(json.dumps(overlay, separators=(",", ":")))
print(json.dumps(N, indent=1))
