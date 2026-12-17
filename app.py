import os
import io
from html import escape
import numpy as np
import streamlit as st
import matplotlib
matplotlib.use('Agg')
matplotlib.rcParams.update({'pdf.fonttype': 42, 'svg.fonttype': 'none', 'font.sans-serif': ['Arial', 'Liberation Sans', 'DejaVu Sans']})
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as MplPolygon, FancyBboxPatch, Rectangle, PathPatch
from matplotlib.path import Path
from matplotlib.colors import LinearSegmentedColormap
import geopandas as gpd
from shapely.geometry import box, Point
from scipy.ndimage import map_coordinates
import folium

import terrain
from coords import format_dd, format_dms as dd_to_dms, parse_coord

# Page configuration
st.set_page_config(
    page_title="TaxonMap Pro - Taxonomy Map Studio",
    page_icon="🌿",
    layout="wide",
    initial_sidebar_state="expanded"
)

# Paths
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
OUT_DIR = os.path.join(BASE_DIR, "figures")
os.makedirs(OUT_DIR, exist_ok=True)

MARKERS = {'*': '* (Star)', '^': '^ (Triangle)', 'o': 'o (Circle)', 's': 's (Square)', 'D': 'D (Diamond)', 'X': 'X (Cross)'}
STATUSES = ["Holotype", "Isotype", "Lectotype", "Isolectotype", "Neotype", "Epitype", "Paratype", "Syntype", "Topotype", "Voucher", "Other"]
COLORS = ['#D7191C', '#0055FF', '#2CA02C', '#E65100', '#6A1B9A', '#C2185B', '#00838F', '#5D4037']

def new_uid():
    st.session_state.next_uid = st.session_state.get('next_uid', 0) + 1
    return st.session_state.next_uid

# Cache static datasets
@st.cache_resource
def load_spatial_data():
    india_highres = gpd.read_file(os.path.join(DATA_DIR, "india-composite.geojson"))
    states = gpd.read_file(os.path.join(DATA_DIR, "india_states_smooth.geojson"))
    districts = gpd.read_file(os.path.join(DATA_DIR, "india_districts_smooth.geojson"))
    land_10m = gpd.read_file(os.path.join(DATA_DIR, "sri_lanka_smooth.geojson"))
    rivers = gpd.read_file(os.path.join(DATA_DIR, "rivers_india_smooth.geojson"))
    ne_countries = terrain.outside_india(gpd.read_file(os.path.join(DATA_DIR, "ne_110m_countries.geojson")), india_highres)
    
    return india_highres, states, districts, land_10m, rivers, ne_countries

@st.cache_resource(show_spinner="Preparing elevation data (downloaded once, about a minute)...")
def load_terrain():
    return terrain.load_dem("south"), terrain.load_dem("india"), terrain.load_india_raster()

india_highres, states_gdf, districts_gdf, land_10m, rivers_gdf, ne_countries = load_spatial_data()
try:
    dem_south, dem_india, (raster_india, meta_india) = load_terrain()
except terrain.TerrainError as exc:
    st.error(f"{exc}. Elevation data is needed once: check the internet connection and reload the page.")
    st.stop()

# Helper: Convert Shapely to Matplotlib Path
def shapely_to_mpl_path(geom):
    if geom is None or geom.is_empty: return None
    polys = [geom] if geom.geom_type == 'Polygon' else list(geom.geoms) if geom.geom_type == 'MultiPolygon' else []
    verts, codes = [], []
    for poly in polys:
        ext = np.asarray(poly.exterior.coords)
        if len(ext) < 3: continue
        verts.extend(ext)
        codes.append(Path.MOVETO)
        codes.extend([Path.LINETO] * (len(ext) - 2))
        codes.append(Path.CLOSEPOLY)
        for interior in poly.interiors:
            inte = np.asarray(interior.coords)
            if len(inte) < 3: continue
            verts.extend(inte)
            codes.append(Path.MOVETO)
            codes.extend([Path.LINETO] * (len(inte) - 2))
            codes.append(Path.CLOSEPOLY)
    return Path(verts, codes) if verts else None

# Session state initialization for plants and specimens
if 'taxa' not in st.session_state:
    st.session_state.taxa = [
        {
            'name': 'Plant Species Alpha',
            'symbol': '*',
            'color': '#D7191C',
            'specimens': [
                {
                    'label': 'Nilgiri Shola (Locality 1)',
                    'lat_str': '11.4100',
                    'lon_str': '76.7000',
                    'status': 'Holotype',
                    'alt_m': 2240
                }
            ]
        },
        {
            'name': 'Plant Species Beta',
            'symbol': '^',
            'color': '#0055FF',
            'specimens': [
                {
                    'label': 'Shevaroy Hills (Locality 2)',
                    'lat_str': '11°46\'31.1"N',
                    'lon_str': '78°12\'33.5"E',
                    'status': 'Paratype',
                    'alt_m': 1515
                }
            ]
        }
    ]

# Stable ids keep each input attached to its own row when another row is deleted.
for _taxon in st.session_state.taxa:
    _taxon.setdefault('uid', new_uid())
    for _spec in _taxon['specimens']:
        _spec.setdefault('uid', new_uid())

# -------------------------------------------------------------
# APPLICATION HEADER
# -------------------------------------------------------------
st.title("🌿 TaxonMap Pro")
st.markdown("**Camera-Ready Taxonomy Map Studio for Indian Flora & Fauna** | Survey of India boundaries")

# -------------------------------------------------------------
# SIDEBAR CONTROLS
# -------------------------------------------------------------
with st.sidebar:
    st.header("⚙️ Map Settings & Layers")
    
    # 1. Color Theme Selection
    st.subheader("🎨 Elevation Color Theme")
    theme_choice = st.selectbox(
        "Select Cartographic Palette",
        [
            "Phytotaxa Standard (Verdant to Montane Umber)",
            "Nordic Monochromatic (Grayscale for Print)",
            "Swiss Alpine Shaded Relief",
            "Coromandel & Deccan Warm Earth",
            "Clean Minimalist (Vector Contours)"
        ]
    )
    
    st.subheader("🔎 Area Shown")
    area_choice = st.selectbox("Map Extent", ["Automatic (fits all localities)", "Peninsular India", "All India"])

    # 2. Layer Toggles
    st.subheader("🗺️ Layer Toggles")
    show_rivers = st.checkbox("Water Bodies & River Networks", value=True)
    show_sl = st.checkbox("Smooth Sri Lanka Coastline (10m)", value=True)
    show_districts = st.checkbox("District Boundaries (Dotted)", value=True)
    highlight_districts = st.checkbox("Highlight Collection Districts", value=True)
    show_mountains = st.checkbox("Mountain Ranges (Western Ghats, etc.)", value=True)
    show_places = st.checkbox("Major State & Water Labels", value=True)
    
    # 3. Scientific Accoutrements
    st.subheader("📐 Map Elements")
    show_scalebar = st.checkbox("Scale Bar", value=True)
    show_compass = st.checkbox("True North Compass Needle", value=True)
    show_elev_bar = st.checkbox("Hypsometric Elevation Colorbar", value=True)
    show_legend = st.checkbox("Map Legend Box (Off by Default)", value=False)
    
    # 4. National Inset Map of India
    st.subheader("🇮🇳 National Inset of India")
    show_inset = st.checkbox("Display Survey of India Inset Map", value=True)
    inset_pos = st.selectbox("Inset Position", ["Top-Right", "Top-Left", "Bottom-Right", "Bottom-Left"], index=0)

# -------------------------------------------------------------
# MAIN CONTENT AREA
# -------------------------------------------------------------
tab_data, tab_preview, tab_interactive = st.tabs(["📋 1. Taxa & Coordinate Input", "🗺️ 2. Publication Figure Preview", "📍 3. Coordinate Finder"])

with tab_data:
    st.subheader("Add and Manage Study Taxa & Collection Localities")
    
    col_t1, col_t2 = st.columns([3, 1])
    with col_t2:
        if st.button("➕ Add Another Plant / Taxon"):
            new_idx = len(st.session_state.taxa) + 1
            st.session_state.taxa.append({
                'name': f'Study Taxon {new_idx}',
                'symbol': list(MARKERS)[(new_idx - 1) % len(MARKERS)],
                'color': COLORS[(new_idx - 1) % len(COLORS)],
                'specimens': [{'label': f'Specimen {new_idx}', 'lat_str': '11.0', 'lon_str': '77.0', 'status': 'Voucher', 'alt_m': 250}]
            })
            st.rerun()

    # Iterate through Taxa
    for t_idx, taxon in enumerate(st.session_state.taxa):
        t_key = taxon['uid']
        with st.expander(f"🌿 Taxon {t_idx + 1}: {taxon['name']}", expanded=True):
            c1, c2, c3, c4 = st.columns([3, 2, 2, 1])
            with c1:
                taxon['name'] = st.text_input("Taxon Scientific Name", value=taxon['name'], key=f"t_name_{t_key}")
            with c2:
                taxon['symbol'] = st.selectbox("Marker Symbol", list(MARKERS), index=list(MARKERS).index(taxon['symbol']),
                                               format_func=MARKERS.get, key=f"t_sym_{t_key}")
            with c3:
                taxon['color'] = st.color_picker("Marker Color", value=taxon['color'], key=f"t_col_{t_key}")
            with c4:
                if len(st.session_state.taxa) > 1:
                    if st.button("🗑️ Remove", key=f"del_t_{t_key}"):
                        st.session_state.taxa.pop(t_idx)
                        st.rerun()
            
            st.markdown("**Collection Localities / Specimens for this Taxon:**")
            for s_idx, spec in enumerate(taxon['specimens']):
                s_key = spec['uid']
                sc1, sc2, sc3, sc4, sc5, sc6 = st.columns([3, 2, 2, 2, 1.5, 1])
                with sc1:
                    spec['label'] = st.text_input("Locality Name", value=spec['label'], key=f"s_lbl_{s_key}")
                with sc2:
                    spec['lat_str'] = st.text_input("Latitude (DD or DMS)", value=spec['lat_str'], key=f"s_lat_{s_key}")
                with sc3:
                    spec['lon_str'] = st.text_input("Longitude (DD or DMS)", value=spec['lon_str'], key=f"s_lon_{s_key}")
                with sc4:
                    spec['status'] = st.selectbox("Type Status", STATUSES, index=STATUSES.index(spec['status']), key=f"s_st_{s_key}")
                with sc5:
                    spec['alt_m'] = st.number_input("Altitude (m)", value=int(spec['alt_m']), step=10, key=f"s_alt_{s_key}")
                with sc6:
                    if len(taxon['specimens']) > 1:
                        if st.button("❌", key=f"del_s_{s_key}"):
                            taxon['specimens'].pop(s_idx)
                            st.rerun()
            
            if st.button(f"➕ Add Locality to {taxon['name']}", key=f"add_s_{t_key}"):
                taxon['specimens'].append({
                    'label': 'New Collection Site',
                    'lat_str': '10.5',
                    'lon_str': '78.5',
                    'status': 'Voucher',
                    'alt_m': 100
                })
                st.rerun()

with tab_interactive:
    st.subheader("Interactive Map and Coordinate Finder")
    st.info("Click the map to read the latitude and longitude of a point, then copy them into tab 1.")
    
    # Create Folium Map
    m_int = folium.Map(location=[11.0, 78.0], zoom_start=7, tiles='Esri.WorldTopoMap')
    folium.TileLayer('Esri.WorldShadedRelief', name='Shaded Relief').add_to(m_int)
    folium.TileLayer('Esri.WorldImagery', name='Satellite').add_to(m_int)
    
    folium.LatLngPopup().add_to(m_int)

    # Plot all specimens
    for taxon in st.session_state.taxa:
        for spec in taxon['specimens']:
            try:
                lat = parse_coord(spec['lat_str'], True)
                lon = parse_coord(spec['lon_str'], False)
                folium.Marker(
                    location=[lat, lon],
                    popup=folium.Popup(f"<b>{escape(taxon['name'])}</b><br>{escape(spec['label'])}<br>{format_dd(lat, True)}, {format_dd(lon, False)}<br>Alt: {spec['alt_m']} m ({spec['status']})", max_width=280),
                    tooltip=escape(f"{taxon['name']}: {spec['label']}"),
                    icon=folium.Icon(icon_color=taxon['color'], color='white', icon='circle', prefix='fa')
                ).add_to(m_int)
            except ValueError:
                pass  # reported on the preview tab
                
    folium.LayerControl().add_to(m_int)
    map_html = m_int.get_root().render()
    if hasattr(st, "iframe"):
        st.iframe(map_html, height=520)
    else:  # Streamlit before 1.56
        import streamlit.components.v1 as components
        components.html(map_html, height=520)

with tab_preview:
    st.subheader("Publication Map Preview (300 DPI High-Resolution)")
    
    # Parse all coordinates to calculate bounding box
    all_lats, all_lons = [], []
    valid_points = []
    
    for taxon in st.session_state.taxa:
        for spec in taxon['specimens']:
            try:
                lat = parse_coord(spec['lat_str'], True)
                lon = parse_coord(spec['lon_str'], False)
                all_lats.append(lat)
                all_lons.append(lon)
                valid_points.append({
                    'taxon': taxon['name'],
                    'symbol': taxon['symbol'],
                    'color': taxon['color'],
                    'label': spec['label'],
                    'lat': lat,
                    'lon': lon,
                    'status': spec['status'],
                    'alt': spec['alt_m'],
                    'lat_dms': dd_to_dms(lat, True),
                    'lon_dms': dd_to_dms(lon, False)
                })
            except ValueError as e:
                st.error(f"{taxon['name']}, {spec['label']}: {e}. This locality is not on the map.")

    # Set map bounds. PENINSULA is the reference frame that the fixed layout below was designed on.
    PEN_LON, PEN_LAT = (74.4, 80.8), (8.0, 14.2)
    lon_min, lon_max, lat_min, lat_max = *PEN_LON, *PEN_LAT
    if area_choice == "All India":
        lon_min, lon_max, lat_min, lat_max = 67.5, 98.0, 6.0, 37.6
    elif area_choice.startswith("Automatic") and all_lats:
        lon_min, lon_max = min(lon_min, min(all_lons) - 0.8), max(lon_max, max(all_lons) + 0.8)
        lat_min, lat_max = min(lat_min, min(all_lats) - 0.8), max(lat_max, max(all_lats) + 0.8)
    grow = max((lon_max - lon_min) / 6.4, (lat_max - lat_min) / 6.2)
    if grow > 1:  # keep the page shape
        lon_mid, lat_mid = (lon_min + lon_max) / 2, (lat_min + lat_max) / 2
        lon_min, lon_max = lon_mid - 3.2 * grow, lon_mid + 3.2 * grow
        lat_min, lat_max = lat_mid - 3.1 * grow, lat_mid + 3.1 * grow
    if grow > 2.6:  # nearly national: show the whole country rather than cutting it off
        lon_min, lon_max, lat_min, lat_max = 67.5, 98.0, 6.0, 37.6
        grow = (lon_max - lon_min) / 6.4
    regional = grow <= 1.2

    def X(lon):
        return lon_min + (lon - PEN_LON[0]) * grow

    def Y(lat):
        return lat_min + (lat - PEN_LAT[0]) * grow

    def in_view(lon, lat):
        return lon_min <= lon <= lon_max and lat_min <= lat <= lat_max

    hidden = [p['label'] for p in valid_points if not in_view(p['lon'], p['lat'])]
    if hidden:
        st.warning(f"Outside this map extent: {', '.join(hidden)}. Choose Automatic under Area Shown to include them.")
    study_box = box(lon_min, lat_min, lon_max, lat_max)

    # Render Matplotlib Figure
    fig = plt.figure(figsize=(11.5, 12.0), facecolor='white')
    ax = fig.add_axes([0.08, 0.08, 0.88, 0.86])
    ax.set_facecolor('#dbeaf8')

    # Color themes
    if "Nordic Monochromatic" in theme_choice:
        colors_hyps = [(0.0, '#f0f0f0'), (0.3, '#d9d9d9'), (0.6, '#bdbdbd'), (0.8, '#737373'), (1.0, '#252525')]
    elif "Coromandel" in theme_choice:
        colors_hyps = [(0.0, '#e5f5e0'), (0.2, '#fff7bc'), (0.5, '#fec44f'), (0.8, '#d95f0e'), (1.0, '#4a1400')]
    elif "Swiss" in theme_choice:
        colors_hyps = [(0.0, '#c7e9c0'), (0.2, '#fed976'), (0.5, '#fd8d3c'), (0.8, '#e6550d'), (1.0, '#361d15')]
    else: # Phytotaxa standard
        colors_hyps = [(0.0, '#a1d99b'), (0.04, '#c7e9c0'), (0.12, '#edf8b1'), (0.24, '#fed976'),
                       (0.40, '#feb24c'), (0.60, '#fd8d3c'), (0.76, '#e6550d'), (0.90, '#a63603'), (1.00, '#4a1400')]
    
    cmap_hyp = LinearSegmentedColormap.from_list('dyn_hyps', [(p, c) for p, c in colors_hyps], N=256)

    # Sample the finest DEM that covers the frame (the sea fills anything outside it)
    covers = dem_south[1]
    inside = lon_min >= covers['lon_left'] and lon_max <= covers['lon_right'] and lat_min >= covers['lat_bottom'] and lat_max <= covers['lat_top']
    dem, meta = dem_south if inside else dem_india
    cols = (np.linspace(lon_min, lon_max, 1200, endpoint=False) - meta['lon_left']) / (meta['lon_right'] - meta['lon_left']) * dem.shape[1] - 0.5
    rows = (meta['lat_top'] - np.linspace(lat_max, lat_min, 1160, endpoint=False)) / (meta['lat_top'] - meta['lat_bottom']) * dem.shape[0] - 0.5
    dem_crop = map_coordinates(dem, np.meshgrid(rows, cols, indexing='ij'), order=1, mode='constant', cval=0.0)
    lat_centre = np.radians((lat_min + lat_max) / 2)
    hs = terrain.hillshade(dem_crop, (lon_max - lon_min) * 111320.0 * np.cos(lat_centre) / dem_crop.shape[1],
                           (lat_max - lat_min) * 110574.0 / dem_crop.shape[0])
    ELEV_MAX = 2600 if lat_max < 27 else 6000

    elev_c = np.clip(dem_crop, 0, ELEV_MAX)
    rgb_hyp = cmap_hyp(elev_c / ELEV_MAX)[:, :, :3]
    blended_land = np.clip(rgb_hyp * (0.40 + 0.60 * hs[:, :, np.newaxis]) * 1.15, 0, 1)

    # Vector Land Clipping for silky smooth coasts
    india_study = india_highres.clip(study_box)
    sl_study = land_10m.clip(study_box)
    comb_land = india_study.geometry.union_all()
    if show_sl and len(sl_study) > 0:
        comb_land = comb_land.union(sl_study.geometry.union_all())
    
    path_land = shapely_to_mpl_path(comb_land)
    im_relief = ax.imshow(blended_land, extent=[lon_min, lon_max, lat_min, lat_max], origin='upper', interpolation='bicubic', zorder=2)
    if not regional:
        ne_countries[ne_countries['SOVEREIGNT'] != 'India'].clip(study_box).plot(ax=ax, facecolor='#eae6df', edgecolor='none', zorder=1)
    if path_land:
        c_patch = PathPatch(path_land, facecolor='none', edgecolor='none', transform=ax.transData)
        ax.add_patch(c_patch)
        im_relief.set_clip_path(c_patch)

    # Outlines
    india_study.boundary.plot(ax=ax, color='#262626', linewidth=1.1, zorder=5)
    if show_sl and len(sl_study) > 0:
        sl_study.boundary.plot(ax=ax, color='#444444', linewidth=1.0, zorder=5)

    if show_districts and regional:
        dist_s = districts_gdf[districts_gdf.intersects(study_box)]
        dist_s.boundary.plot(ax=ax, color='#666666', linewidth=0.55, linestyle=':', alpha=0.50, zorder=3)

    if highlight_districts:
        # Find districts matching the points
        for pt in valid_points:
            p_geom = Point(pt['lon'], pt['lat'])
            m_dist = districts_gdf[districts_gdf.contains(p_geom)]
            if len(m_dist) > 0:
                m_dist.boundary.plot(ax=ax, color=pt['color'], linewidth=1.2, linestyle='--', alpha=0.85, zorder=4)

    states_study = states_gdf[states_gdf.intersects(study_box)]
    states_study.boundary.plot(ax=ax, color='#222222', linewidth=1.4, linestyle='-', zorder=5)

    if show_rivers:
        rivers_study = rivers_gdf[rivers_gdf.intersects(study_box)]
        rivers_study.plot(ax=ax, color='#1f78b4', linewidth=0.9, alpha=0.85, zorder=4)

    if show_places and regional:
        ax.text(78.5, 11.2, "TAMIL NADU", fontsize=13, fontweight='bold', color='#1a1a1a', alpha=0.85, zorder=6, ha='center')
        ax.text(76.3, 9.8, "KERALA", fontsize=12, fontweight='bold', color='#1a1a1a', alpha=0.85, zorder=6, ha='center', rotation=70)
        ax.text(76.5, 13.2, "KARNATAKA", fontsize=12, fontweight='bold', color='#1a1a1a', alpha=0.85, zorder=6, ha='center')
        ax.text(79.3, 13.6, "ANDHRA PRADESH", fontsize=11, fontweight='bold', color='#1a1a1a', alpha=0.85, zorder=6, ha='center')
        ax.text(75.2, 9.5, "ARABIAN SEA", fontsize=13, fontweight='bold', color='#3b6989', fontstyle='italic', zorder=6)
        ax.text(79.7, 12.3, "BAY OF BENGAL", fontsize=12, fontweight='bold', color='#3b6989', fontstyle='italic', zorder=6)
        if show_sl:
            ax.text(80.0, 9.05, "SRI LANKA", clip_on=True, fontsize=10, fontweight='bold', color='#444444', fontstyle='italic', zorder=6)

    if show_mountains and regional:
        ax.text(75.3, 11.8, "WESTERN GHATS", fontsize=10, fontweight='bold', color='#5c2e0b', fontstyle='italic', rotation=-45, zorder=6)
        ax.text(76.8, 11.5, "Nilgiri Hills", fontsize=8.5, color='#421e05', fontstyle='italic', zorder=6)
        ax.text(76.9, 10.3, "Anamalai Hills", fontsize=8.5, color='#421e05', fontstyle='italic', zorder=6)
        ax.text(76.9, 10.75, "Palakkad Gap", fontsize=8, color='#003366', fontweight='bold', zorder=6)

    # Plot Specimen Localities & Callouts. Boxes are (left, bottom, right, top) on the layout frame.
    taken = [(p['lon'] - 0.1 * grow, p['lat'] - 0.1 * grow, p['lon'] + 0.1 * grow, p['lat'] + 0.1 * grow) for p in valid_points]
    frame_box = lambda x0, y0, x1, y1: (X(x0), Y(y0), X(x1), Y(y1))
    if show_scalebar:
        taken.append(frame_box(74.6, 8.1, 76.6, 8.5))
    if show_compass:
        taken.append(frame_box(74.6, 13.5, 75.1, 14.1))
    if show_elev_bar:
        taken.append(frame_box(78.9, 8.1, 80.7, 8.95))
    if show_legend:
        taken.append(frame_box(74.6, 9.3, 76.95, 9.75 + 0.25 * len(st.session_state.taxa)))
    if show_inset and grow < 3:
        left = 78.45 if inset_pos.endswith("Right") else 74.6
        low = 12.0 if inset_pos.startswith("Top") else 8.8
        taken.append(frame_box(left, low, left + 2.35, low + 2.2))

    def place_callout(lon, lat):
        """Nearest free spot for a callout box around a point."""
        w, h, best = 1.05 * grow, 0.42 * grow, None
        for dist in (0.3, 0.6, 1.0, 1.5, 2.1):
            for dx, dy in ((1, 0), (-1, 0), (1, 1), (-1, 1), (1, -1), (-1, -1), (0, 1), (0, -1)):
                left = lon + dx * dist * grow - (w if dx < 0 else w / 2 if dx == 0 else 0)
                low = lat + dy * dist * grow - (h if dy < 0 else h / 2 if dy == 0 else 0)
                left = min(max(left, lon_min + 0.08 * grow), lon_max - w - 0.08 * grow)
                low = min(max(low, lat_min + 0.08 * grow), lat_max - h - 0.08 * grow)
                cost = dist * 0.02 * grow * grow + sum(
                    max(0, min(left + w, b[2]) - max(left, b[0])) * max(0, min(low + h, b[3]) - max(low, b[1])) for b in taken)
                if best is None or cost < best[0]:
                    best = (cost, left, low)
        taken.append((best[1], best[2], best[1] + w, best[2] + h))
        return best[1] + 0.05 * grow, best[2] + 0.05 * grow

    for pt in valid_points:
        if not in_view(pt['lon'], pt['lat']):
            continue
        ax.scatter([pt['lon']], [pt['lat']], s=220, marker=pt['symbol'], facecolor=pt['color'], edgecolor='black', linewidth=1.5, zorder=10)
        ax.scatter([pt['lon']], [pt['lat']], s=75, marker=pt['symbol'], facecolor='white', edgecolor='none', zorder=11)
        
        tx, ty = place_callout(pt['lon'], pt['lat'])
        note = (f"{pt['label']}\n{format_dd(pt['lat'], True)}, {format_dd(pt['lon'], False)}\n({pt['lat_dms']}, {pt['lon_dms']})"
                f"\nAlt: {pt['alt']} m | {pt['status']}").replace('$', r'\$')
        ax.annotate(
            note, xy=(pt['lon'], pt['lat']), xytext=(tx, ty),
            fontsize=8.2, fontfamily='sans-serif',
            bbox=dict(boxstyle="round,pad=0.4", facecolor='white', edgecolor=pt['color'], linewidth=1.3, alpha=0.96),
            arrowprops=dict(arrowstyle="->", color=pt['color'], linewidth=1.3),
            zorder=15
        )

    if show_scalebar:
        # A degree of longitude shortens away from the equator, so the length is set for the middle of the map.
        km_per_deg = 111.32 * np.cos(lat_centre)
        seg_km = next(k for k in (50, 100, 200, 250, 500) if k >= 45 * grow or k == 500)
        seg = seg_km / km_per_deg
        sb_x0, sb_y0 = X(74.80), Y(8.25)
        for i in range(3):
            ax.add_patch(Rectangle((sb_x0 + i * seg, sb_y0), seg, 0.04 * grow, facecolor='white' if i == 1 else 'black', edgecolor='black', linewidth=0.8, zorder=12))
        for i in range(4):
            ax.text(sb_x0 + i * seg, sb_y0 + 0.06 * grow, f"{i * seg_km}{' km' if i == 3 else ''}", fontsize=8, ha='center', fontweight='bold', zorder=12)
        ax.add_patch(FancyBboxPatch((sb_x0 - 0.15 * grow, sb_y0 - 0.10 * grow), 3 * seg + 0.45 * grow, 0.28 * grow, boxstyle=f"round,pad={0.04 * grow}", facecolor='white', edgecolor='#666666', linewidth=0.8, alpha=0.92, zorder=11))

    if show_compass:
        nx, ny, g = X(74.85), Y(13.65), grow
        ax.annotate('N', xy=(nx, ny + 0.28 * g), fontsize=12, fontweight='bold', ha='center', va='center', zorder=15)
        for side, face in ((-1, 'black'), (1, 'white')):
            ax.add_patch(MplPolygon([(nx, ny + 0.22 * g), (nx + side * 0.08 * g, ny), (nx, ny - 0.05 * g)], facecolor=face, edgecolor='black', linewidth=1.0, zorder=14))
        ax.add_patch(FancyBboxPatch((nx - 0.20 * g, ny - 0.10 * g), 0.40 * g, 0.48 * g, boxstyle=f"round,pad={0.03 * g}", facecolor='white', edgecolor='#666666', linewidth=0.8, alpha=0.92, zorder=13))

    if show_elev_bar:
        g = grow
        ax.add_patch(FancyBboxPatch((X(78.95), Y(8.15)), 1.70 * g, 0.70 * g, boxstyle=f"round,pad={0.04 * g}", facecolor='white', edgecolor='#666666', linewidth=0.8, alpha=0.92, zorder=11))
        ax.text(X(79.80), Y(8.70), "Elevation (m a.s.l.)", fontsize=8.5, fontweight='bold', ha='center', zorder=13)
        cb_x0, cb_y0, cb_w, cb_h = X(79.15), Y(8.42), 1.30 * g, 0.08 * g
        ax.imshow(np.linspace(0, 1, 256).reshape(1, -1), cmap=cmap_hyp, extent=[cb_x0, cb_x0 + cb_w, cb_y0, cb_y0 + cb_h], zorder=12)
        ax.add_patch(Rectangle((cb_x0, cb_y0), cb_w, cb_h, facecolor='none', edgecolor='black', linewidth=0.8, zorder=13))
        for elev_val in ((0, 500, 1000, 1800, 2600) if ELEV_MAX == 2600 else (0, 1500, 3000, 4500, 6000)):
            tx = cb_x0 + elev_val / ELEV_MAX * cb_w
            ax.plot([tx, tx], [cb_y0, cb_y0 - 0.025 * g], color='black', linewidth=0.8, zorder=13)
            ax.text(tx, cb_y0 - 0.12 * g, str(elev_val), fontsize=7, ha='center', zorder=13)

    if show_legend:
        g, named = grow, st.session_state.taxa
        leg_h = 0.30 + 0.25 * len(named)
        ax.add_patch(FancyBboxPatch((X(74.65), Y(9.35)), 2.25 * g, leg_h * g, boxstyle=f"round,pad={0.04 * g}", facecolor='white', edgecolor='#444444', linewidth=0.9, alpha=0.94, zorder=11))
        ax.text(X(75.77), Y(9.35 + leg_h - 0.16), "LEGEND", fontsize=9, fontweight='bold', ha='center', zorder=13)
        for i, taxon in enumerate(named):
            y_pos = Y(9.35 + leg_h - 0.38 - 0.25 * i)
            ax.scatter([X(74.85)], [y_pos], s=100, marker=taxon['symbol'], facecolor=taxon['color'], edgecolor='black', linewidth=0.8, zorder=13)
            ax.text(X(75.05), y_pos, taxon['name'].replace('$', r'\$'), fontsize=8, fontstyle='italic', va='center', zorder=13)

    ax.set_xlabel('')
    ax.set_ylabel('')
    ax.set_xlim(lon_min, lon_max)
    ax.set_ylim(lat_min, lat_max)
    ax.set_aspect(1 / np.cos(lat_centre))
    tick_step = next(t for t in (1, 2, 5, 10) if (lon_max - lon_min) / t <= 8 or t == 10)
    xt = np.arange(np.ceil(lon_min / tick_step) * tick_step, lon_max, tick_step)
    yt = np.arange(np.ceil(lat_min / tick_step) * tick_step, lat_max, tick_step)
    ax.set_xticks(xt)
    ax.set_yticks(yt)
    ax.set_xticklabels([f"{int(x)}°E" for x in xt], fontsize=9, fontweight='bold')
    ax.set_yticklabels([f"{int(y)}°N" for y in yt], fontsize=9, fontweight='bold')
    ax.grid(True, linestyle='--', linewidth=0.5, color='#999999', alpha=0.40, zorder=7)
    for spine in ax.spines.values():
        spine.set_edgecolor('black')
        spine.set_linewidth(1.3)

    # Inset Map of India
    if show_inset and grow < 3:
        # Determine inset coords
        ix = 0.65 if inset_pos.endswith("Right") else 0.06
        iy = 0.655 if inset_pos.startswith("Top") else 0.14
        ax_in = ax.inset_axes([ix, iy, 0.34, 0.335], zorder=16)
        ax_in.set_facecolor('#dbeaf8')
        in_l_min, in_l_max, in_b_min, in_b_max = 67.5, 98.0, 6.0, 37.5
        ibox = box(in_l_min, in_b_min, in_l_max, in_b_max)
        
        im_in = ax_in.imshow(raster_india, extent=[meta_india['lon_left'], meta_india['lon_right'], meta_india['lat_bottom'], meta_india['lat_top']],
                             origin='upper', interpolation='bicubic', zorder=1)
        
        land_in = land_10m[land_10m.intersects(ibox)].clip(ibox)
        all_in_land = land_in.geometry.union_all().union(india_highres.geometry.union_all())
        p_in = shapely_to_mpl_path(all_in_land)
        if p_in:
            cp_in = PathPatch(p_in, facecolor='none', edgecolor='none', transform=ax_in.transData)
            ax_in.add_patch(cp_in)
            im_in.set_clip_path(cp_in)

        ne_countries[ne_countries['SOVEREIGNT'] != 'India'].clip(ibox).plot(ax=ax_in, facecolor='#eae6df', edgecolor='#777777', linewidth=0.4, linestyle='--', zorder=2)
        states_gdf.plot(ax=ax_in, facecolor='none', edgecolor='#666666', linewidth=0.35, zorder=4)
        india_highres.boundary.plot(ax=ax_in, color='#000000', linewidth=1.2, zorder=6)

        ax_in.text(77.0, 35.0, "LADAKH", fontsize=5.5, fontweight='bold', color='#222222', ha='center', zorder=7)
        ax_in.text(74.5, 33.5, "J&K", fontsize=5, fontweight='bold', color='#222222', ha='center', zorder=7)
        ax_in.text(94.5, 28.2, "ARUNACHAL\nPRADESH", fontsize=4.5, fontweight='bold', color='#222222', ha='center', zorder=7)

        ax_in.add_patch(Rectangle((lon_min, lat_min), lon_max - lon_min, lat_max - lat_min, facecolor='#ff0000', edgecolor='#b30000', linewidth=1.5, alpha=0.30, zorder=8))
        ax_in.text(82.5, 36.8, "INDIA", fontsize=7, fontweight='bold', color='#000000', ha='center', va='top', bbox=dict(boxstyle='round,pad=0.2', facecolor='white', edgecolor='#444444', linewidth=0.6, alpha=0.92), zorder=11)
        ax_in.set_xlabel('')
        ax_in.set_ylabel('')
        ax_in.set_xlim(in_l_min, in_l_max)
        ax_in.set_ylim(in_b_min, in_b_max)
        ax_in.set_aspect(1 / np.cos(np.radians(21.8)), anchor='NE' if inset_pos == 'Top-Right' else 'C')
        ax_in.set_xticks([70, 80, 90])
        ax_in.set_yticks([10, 20, 30])
        ax_in.set_xticklabels(['70°E', '80°E', '90°E'], fontsize=6)
        ax_in.set_yticklabels(['10°N', '20°N', '30°N'], fontsize=6)
        ax_in.tick_params(axis='both', which='both', length=2.5, pad=1.5)
        for spine in ax_in.spines.values():
            spine.set_edgecolor('#222222')
            spine.set_linewidth(1.1)

    fig.text(0.50, 0.985, "Geographic Distribution of Study Localities", fontsize=14, fontweight='bold', ha='center', va='top')
    fig.text(0.50, 0.963, "Topographic Relief Map with Survey of India Administrative Boundaries", fontsize=10, fontstyle='italic', ha='center', va='top', color='#333333')

    # Display Figure
    st.pyplot(fig)

    # The files take several seconds to write, so make them only when asked.
    if st.button("📦 Prepare Download Files (PNG, SVG, PDF)", type="primary"):
        files = {}
        with st.spinner("Writing 300 DPI files..."):
            for fmt in ("png", "svg", "pdf"):
                buf = io.BytesIO()
                fig.savefig(buf, format=fmt, dpi=300, facecolor='white', bbox_inches='tight')
                files[fmt] = buf.getvalue()
        for col, fmt, label, mime in zip(st.columns(3), files, ("PNG (300 DPI)", "SVG (editable)", "PDF"), ("image/png", "image/svg+xml", "application/pdf")):
            col.download_button(f"📥 Download {label}", data=files[fmt], file_name=f"Taxonomy_Map.{fmt}", mime=mime, on_click="ignore")
    plt.close(fig)

    # Automated Manuscript Figure Caption
    st.markdown("### 📝 Auto-Generated Manuscript Caption (*Phytotaxa / Rheedea Style*)")
    names = [f"*{t['name']}*" for t in st.session_state.taxa]
    taxa_names = " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))
    localities = "; ".join(f"{p['label']} ({format_dd(p['lat'], True)}, {format_dd(p['lon'], False)}, {p['alt']} m, {p['status'].lower()})"
                           for p in valid_points if in_view(p['lon'], p['lat']))
    caption_text = (
        f"FIGURE 1. Distribution of {taxa_names}. Localities: {localities}. "
        "National and state boundaries follow the Survey of India. "
        "Elevation: Terrain Tiles (SRTM, GMTED2010)."
    )
    st.code(caption_text, language="text", wrap_lines=True)

