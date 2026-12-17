# 🌿 TaxonMap Pro

**Publication-Ready Taxonomy Map Studio for Indian Flora & Fauna**  
*100% Survey of India (SOI) Political Boundary Compliant | Camera-Ready 300 DPI, Vector SVG & PDF Output*

🌐 **Live Web Application (GitHub Pages):**  
👉 **[https://sureshmagnolia.github.io/taxonmapmaker/](https://sureshmagnolia.github.io/taxonmapmaker/)**

---

## 🌟 Overview

Taxonomic publications in premier botany and zoology journals (*Phytotaxa*, *Rheedea*, *Taxon*, *Kew Bulletin*, *Nordic Journal of Botany*, *Zootaxa*) require high-resolution distribution maps with clear topography, precise coordinates, and proper typification symbology. 

For studies within the Indian subcontinent, maps **must strictly comply with official Survey of India (SOI) political boundaries** (correct depiction of the Union Territory of Ladakh including Aksai Chin, the Union Territory of Jammu & Kashmir, and Arunachal Pradesh).

**TaxonMap Pro** provides an intuitive, web-based and desktop studio where taxonomists can generate publication-grade distribution maps in seconds—without touching complex GIS software.

---

## 🚀 Key Features (Web App)

* **Taxa and localities:** any number of taxa, each with its own colour and symbol (star, triangle, circle, square, diamond, cross), and type status for every locality.
* **Coordinates:** decimal degrees, decimal minutes or DMS, such as `11.4100`, `11°46'31.1"N` or a pasted `11.41, 76.70`. Entries that cannot be read are reported and never guessed. You can also pick or drag points on the map.
* **Elevation:** leave it blank and it is filled from terrain data. The state or UT of each point is shown, so swapped coordinates are easy to spot.
* **Elevation relief:** four colour styles (Phytotaxa, Nordic grayscale, Swiss, Coromandel) drawn from real elevation data, with a matching elevation bar. There is also a plain outline style.
* **Files:** open CSV files (including Darwin Core headings), download CSV, and save or reopen a whole project. Work is also kept in your browser between visits.
* **Figures:** live preview at true printed size (174 mm or 84 mm wide), with scale bar, north arrow, inset of India, coordinate grid and labels that avoid each other.
  * **PNG** at 300 or 600 DPI, with the resolution recorded in the file
  * **SVG** with editable text and lines (the relief is an embedded image)
  * **Figure caption** with species names in italics when pasted into Word

* **Phones:** full-screen map with bottom tabs, point placing with a centre cross or your GPS position, and full-size exports.

The desktop app also exports **PDF**.

---

## 💻 Local Desktop Setup (Python / Streamlit)

Python 3.10 or later is needed:

```bash
pip install -r requirements.txt
streamlit run app.py
```

On Windows you can double-click `run_taxonmap.bat` instead. The studio opens at `http://localhost:8501`.

The first start downloads elevation data (about 80 small tiles) into `data/`. After that the figure maker works offline. To download it ahead of time, run `python terrain.py`.

To try the web app on your own computer, run `python -m http.server` in this folder and open `http://localhost:8000`. Opening `index.html` directly will not load the map layers.

### Tests

```bash
node --test
python -m unittest discover tests
```

---

## 📁 Repository Structure

```text
├── index.html                # Web app page
├── assets/
│   ├── css/app.css
│   ├── js/core.js            # Coordinates, CSV, geometry (no browser needed, unit tested)
│   ├── js/relief.js          # Elevation tiles, colouring and hill shading
│   ├── js/figure.js          # Publication figure (PNG and SVG share one drawing)
│   ├── js/app.js             # User interface
│   └── geojson/              # Boundaries, rivers, Sri Lanka, neighbouring land
├── app.py                    # Desktop app (Streamlit)
├── terrain.py, coords.py     # Elevation data and coordinate parsing for the Python tools
├── generate_*.py             # Scripts behind figures/
├── prepare_web_layers.py     # Builds sri_lanka.geojson and region_land.geojson
├── tests/
├── data/                     # Source GIS layers
└── figures/                  # Finished figures
```

---

## 📜 Survey of India (SOI) Compliance Note

All national boundaries and administrative delineations strictly adhere to the official guidelines issued by the **Survey of India, Department of Science & Technology, Government of India**. The Union Territory of Ladakh (including Aksai Chin and Pakistan-administered Kashmir), Jammu & Kashmir, and Arunachal Pradesh are depicted completely and accurately within the sovereign territory of the Republic of India.

---

## 🗂️ Data Sources

* Elevation: [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) (SRTM, GMTED2010, ETOPO1)
* Rivers, Sri Lanka and neighbouring land: [Natural Earth](https://www.naturalearthdata.com/) (public domain)
* Optional online base maps: Esri; © OpenStreetMap contributors. These draw their own international borders, so use them for finding places, not for publication.

---

## ⚖️ License

The code is distributed under the [MIT License](LICENSE). Map data remains under the terms of its own sources.
