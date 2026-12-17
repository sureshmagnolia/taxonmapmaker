"""Elevation data for the desktop app and the figure scripts.

Terrain is downloaded once from the open AWS Terrain Tiles (SRTM, GMTED2010, ETOPO1) and kept in
data/terrain_*.npz. To download it ahead of time:  python terrain.py

The source tiles are in Web Mercator. They are resampled here to even steps of latitude, because the
maps draw them with a plain latitude/longitude extent. (Without that step relief is displaced by about
3 km in southern India and by more than 100 km on the all-India map.)
"""
import io
import math
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
FIGURES_DIR = ROOT / "figures"
TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

# zoom, west, east, south, north
REGIONS = {
    "south": (8, 74.0, 80.85, 7.8, 14.5),
    "india": (6, 67.5, 98.3, 6.0, 37.7),
}


class TerrainError(RuntimeError):
    """Elevation data could not be downloaded."""


def tile_x(lon, zoom):
    return (lon + 180.0) / 360.0 * 2 ** zoom


def tile_y(lat, zoom):
    return (1.0 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2.0 * 2 ** zoom


def tile_lat(y, zoom):
    return math.degrees(math.atan(math.sinh(math.pi * (1.0 - 2.0 * y / 2 ** zoom))))


def decode(png):
    from PIL import Image
    a = np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.float32)
    return a[:, :, 0] * 256.0 + a[:, :, 1] + a[:, :, 2] / 256.0 - 32768.0


def fetch_tile(session, z, x, y):
    url = TILE_URL.format(z=z, x=x, y=y)
    for attempt in range(3):
        try:
            r = session.get(url, timeout=20)
            r.raise_for_status()
            return decode(r.content)
        except Exception as exc:  # network or damaged image: retry, then report
            if attempt == 2:
                raise TerrainError(f"Could not download elevation tile {z}/{x}/{y}: {exc}") from exc
            time.sleep(1 + attempt)


def to_even_latitude(mercator, y_top, zoom):
    """Resample a Mercator grid (rows from tile row y_top) to evenly spaced latitudes."""
    h = mercator.shape[0]
    top, bottom = tile_lat(y_top, zoom), tile_lat(y_top + h / 256, zoom)
    lats = top - (np.arange(h) + 0.5) / h * (top - bottom)
    rows = np.clip((tile_y(lats, zoom) - y_top) * 256 - 0.5, 0, h - 1.001)
    i = np.floor(rows).astype(int)
    f = (rows - i).astype(np.float32)[:, None]
    return mercator[i] * (1 - f) + mercator[i + 1] * f, top, bottom


def build(region):
    import requests
    z, west, east, south, north = REGIONS[region]
    x0, x1 = int(tile_x(west, z)), int(tile_x(east, z))
    y0, y1 = int(tile_y(north, z)), int(tile_y(south, z))
    grid = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), dtype=np.float32)
    jobs = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    print(f"Downloading {len(jobs)} elevation tiles ({region})...")
    with requests.Session() as session, ThreadPoolExecutor(8) as pool:
        for (x, y), tile in zip(jobs, pool.map(lambda j: fetch_tile(session, z, *j), jobs)):
            grid[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = tile
    elev, top, bottom = to_even_latitude(grid, y0, z)
    bounds = np.array([x0 / 2 ** z * 360 - 180, (x1 + 1) / 2 ** z * 360 - 180, bottom, top])
    DATA_DIR.mkdir(exist_ok=True)
    tmp = DATA_DIR / f"terrain_{region}.part.npz"
    np.savez_compressed(tmp, elev=np.round(elev).astype(np.int16), bounds=bounds)
    tmp.replace(DATA_DIR / f"terrain_{region}.npz")       # never leave a half-written file behind


def load_dem(region):
    """Return (elevation in metres, meta). Downloads on first use. region is 'south' or 'india'."""
    path = DATA_DIR / f"terrain_{region}.npz"
    if not path.exists():
        build(region)
    with np.load(path) as f:
        elev, b = f["elev"].astype(np.float32), f["bounds"]
    return elev, {"lon_left": float(b[0]), "lon_right": float(b[1]), "lat_bottom": float(b[2]), "lat_top": float(b[3])}


def hillshade(elev, dx_m, dy_m):
    from scipy.ndimage import gaussian_filter, sobel
    smooth = gaussian_filter(elev, sigma=1.0)
    zy, zx = sobel(smooth, axis=0) / (8.0 * dy_m), sobel(smooth, axis=1) / (8.0 * dx_m)
    slope, aspect = np.arctan(np.hypot(zx, zy)), np.arctan2(-zy, zx)

    def light(altitude, azimuth):
        a, z = math.radians(altitude), math.radians(azimuth)
        return np.clip(np.sin(a) * np.cos(slope) + np.cos(a) * np.sin(slope) * np.cos(z - aspect), 0, 1)

    hs = 0.7 * light(45, 315) + 0.3 * light(35, 225)
    return (hs - hs.min()) / (hs.max() - hs.min() + 1e-5)


def load_india_raster():
    """Coloured, shaded relief of all India for inset and overview maps. Returns (rgb, meta)."""
    from matplotlib.colors import LinearSegmentedColormap
    elev, meta = load_dem("india")
    dy = (meta["lat_top"] - meta["lat_bottom"]) * 110574.0 / elev.shape[0]
    dx = (meta["lon_right"] - meta["lon_left"]) * 111320.0 * math.cos(math.radians(22)) / elev.shape[1]
    cmap = LinearSegmentedColormap.from_list("india", [
        (0.00, "#a1d99b"), (0.05, "#c7e9c0"), (0.12, "#edf8b1"), (0.25, "#fed976"), (0.40, "#feb24c"),
        (0.55, "#fd8d3c"), (0.70, "#e6550d"), (0.85, "#a63603"), (1.00, "#f7f4f9")])
    rgb = cmap(np.clip(elev, 0, 7500) / 7500.0)[:, :, :3]
    rgb = np.clip(rgb * (0.35 + 0.65 * hillshade(elev, dx, dy)[:, :, None]) * 1.15, 0, 1)
    rgb[elev <= 0] = (219 / 255, 234 / 255, 248 / 255)
    return rgb, meta


def outside_india(countries, india):
    """Neighbouring countries with everything inside India's own boundary removed.

    Natural Earth draws parts of Jammu & Kashmir, Ladakh and Arunachal Pradesh under other countries,
    and those shapes would otherwise cover Indian territory on the map.
    """
    others = countries[countries["SOVEREIGNT"] != "India"].copy()
    others["geometry"] = others.geometry.make_valid().difference(india.geometry.make_valid().union_all())
    return others[~others.geometry.is_empty]


if __name__ == "__main__":
    for name in REGIONS:
        dem, info = load_dem(name)
        print(f"{name}: {dem.shape[1]} x {dem.shape[0]}, highest point {dem.max():.0f} m, "
              f"{info['lat_bottom']:.2f} to {info['lat_top']:.2f} N, {info['lon_left']:.2f} to {info['lon_right']:.2f} E")
