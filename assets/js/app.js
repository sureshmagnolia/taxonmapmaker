/* TaxonMap Pro - user interface. */
(function () {
    'use strict';
    const C = window.TaxonCore, R = window.TaxonRelief, F = window.TaxonFigure, L = window.L, X = C.escapeXml;
    const $ = id => document.getElementById(id);
    const STORE = 'taxonmap-pro-project';

    const DEFAULTS = {
        theme: 'phytotaxa', elevRange: 'auto',
        rivers: true, country: true, states: true, lanka: true, mountains: true,
        inset: true, insetPos: 'auto', elevBar: true, scale: true, legend: false, grid: true,
        showBadges: true, includeTaxon: true, includeLocality: true, includeStatus: true,
        includeElevation: false, includeCoords: false, format: 'stacked', labelSize: 'large',
        framing: 'coasts', widthMm: '174', dpi: '300'
    };
    const EXAMPLE = [
        { name: 'Plant Species Alpha', color: '#d7191c', symbol: 'star', specimens: [{ label: 'Nilgiri Shola (Locality 1)', lat: 11.41, lon: 76.70, alt: 2240, status: 'Holotype' }] },
        { name: 'Plant Species Beta', color: '#0055ff', symbol: 'triangle', specimens: [{ label: 'Shevaroy Hills (Locality 2)', lat: 11.7753, lon: 78.2093, alt: 1515, status: 'Paratype' }] }
    ];

    let taxa = [], settings = { ...DEFAULTS };
    const small = window.matchMedia('(max-width: 820px), (max-height: 500px) and (pointer: coarse)');
    const openSpecs = new Set();       // localities expanded on a phone
    const layers = {};                 // GeoJSON, filled as files arrive
    let picking = null;                // { taxon, spec } while choosing a point on the map

    // ---------------------------------------------------------------- project storage
    function readSettings(raw) {
        const s = { ...DEFAULTS };
        for (const k in DEFAULTS) {
            if (!raw || typeof raw[k] !== typeof DEFAULTS[k]) continue;
            if (typeof raw[k] === 'string') {
                const el = document.querySelector(`select[data-setting="${k}"]`);
                if (!el || ![...el.options].some(o => o.value === raw[k])) continue;
            }
            s[k] = raw[k];
        }
        return s;
    }
    const projectData = () => ({ app: 'TaxonMap Pro', version: 1, settings, taxa });
    let saveTimer;
    function save() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            try { localStorage.setItem(STORE, JSON.stringify(projectData())); } catch (e) { /* private mode or full: the project file still works */ }
        }, 250);
    }
    function load() {
        try {
            const p = JSON.parse(localStorage.getItem(STORE));
            if (p && Array.isArray(p.taxa) && p.taxa.length) { taxa = C.normaliseTaxa(p.taxa); settings = readSettings(p.settings); return; }
        } catch (e) { /* fall through to the example */ }
        taxa = C.normaliseTaxa(EXAMPLE);
    }

    // ---------------------------------------------------------------- messages
    let toastTimer;
    function toast(message, undo) {
        const t = $('toast');
        t.innerHTML = `<span>${X(message)}</span>${undo ? '<button type="button" class="btn btn-sm">Undo</button>' : ''}`;
        if (undo) t.querySelector('button').onclick = () => { undo(); t.classList.remove('show'); };
        t.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 8000 : 5000);
    }
    function withUndo(message, change) {
        const before = JSON.stringify(projectData());
        change();
        refreshAll();
        toast(message, () => { const p = JSON.parse(before); taxa = C.normaliseTaxa(p.taxa); settings = readSettings(p.settings); showSettings(); refreshAll(); });
    }
    function download(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }

    // ---------------------------------------------------------------- map
    const map = L.map('map', { zoomSnap: 0.25, zoomDelta: 0.5, zoomControl: false, maxZoom: 16, minZoom: 3, renderer: L.canvas({ padding: 0.3 }) });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    L.control.zoom({ position: 'topleft' }).addTo(map);
    const scaleControl = L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 130 });

    const esri = (path, native, credit) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${path}/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: native, maxZoom: 16, crossOrigin: true, attribution: `Tiles &copy; Esri${credit}` });
    const basemaps = {
        esri_relief: esri('World_Shaded_Relief', 13, ''),
        esri_topo: esri('World_Topo_Map', 16, ' and contributors'),
        satellite: esri('World_Imagery', 16, ', Maxar, Earthstar Geographics'),
        osm: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 16, crossOrigin: true, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' })
    };
    const OWN_BORDERS = ['esri_topo', 'osm'];
    const CREDITS = {
        esri_relief: 'Shaded relief: Esri', esri_topo: 'Base map: Esri and contributors',
        satellite: 'Imagery: Esri, Maxar, Earthstar Geographics', osm: 'Base map: © OpenStreetMap contributors'
    };

    map.getPane('markerPane').style.zIndex = 655;      // symbols stay above labels
    map.createPane('names').style.zIndex = 590;
    map.createPane('land').style.zIndex = 210;
    let base = null, baseKey = '', tileFailed = false;
    function updateBase() {
        const relief = F.isRelief(settings.theme), max = F.elevMax(settings, taxa);
        const key = settings.theme + (relief ? max : '');
        if (key === baseKey) return;
        baseKey = key;
        if (base) map.removeLayer(base);
        base = relief ? new R.ReliefLayer({ palette: settings.theme, maxElev: max }) : basemaps[settings.theme] || null;
        if (base) {
            base.off('tileerror');
            base.on('tileerror', () => { if (!tileFailed) { tileFailed = true; toast('Some map tiles did not load. Check your connection; localities and boundaries still work.'); } });
            base.addTo(map);
        }
        drawVectors();
    }

    const vectors = {};
    const STYLE = {
        region: { stroke: false, fillColor: '#efefec', fillOpacity: 1, pane: 'land' },
        land: { stroke: false, fillColor: '#ffffff', fillOpacity: 1, pane: 'land' },
        rivers: { color: '#2f7fb5', weight: 1.1, opacity: 0.85 },
        states: { color: '#2a2a2a', weight: 1.1, opacity: 0.8, fill: false },
        lanka: { color: '#555555', weight: 1, fill: false },
        country: { color: '#000000', weight: 2, fill: false }
    };
    function drawVectors() {
        const minimal = settings.theme === 'minimal';
        const want = { region: minimal, land: minimal, rivers: settings.rivers, states: settings.states, lanka: settings.lanka, country: settings.country };
        for (const k in want) {
            const data = layers[k === 'land' ? 'country' : k];
            if (want[k] && data && !vectors[k]) {
                vectors[k] = L.geoJSON(data, { interactive: false, smoothFactor: 1.2, style: STYLE[k], pane: STYLE[k].pane || 'overlayPane' });
            }
            if (!vectors[k]) continue;
            if (want[k]) vectors[k].addTo(map); else map.removeLayer(vectors[k]);
        }
        ['rivers', 'states', 'lanka', 'country'].forEach(k => { if (vectors[k] && map.hasLayer(vectors[k])) vectors[k].bringToFront(); });
        $('map').style.backgroundColor = F.isRelief(settings.theme) ? R.PALETTES[settings.theme].sea : '#e6eff5';
    }

    const files = { country: 'india_soi_boundary', states: 'india_states', lanka: 'sri_lanka', rivers: 'rivers_india', region: 'region_land' };
    const ready = Promise.all(Object.entries(files).map(async ([k, f]) => {
        const res = await fetch(`assets/geojson/${f}.geojson`);
        if (!res.ok) throw new Error(`${f} (${res.status})`);
        layers[k] = await res.json();
        drawVectors();
        if (k === 'states') updatePlaces();
        drawInset();
    }));
    ready.catch(e => { console.error(e); toast('A boundary layer could not be loaded. Reload the page before exporting.'); });

    // ---------------------------------------------------------------- markers
    const markers = L.layerGroup().addTo(map), names = L.layerGroup().addTo(map);
    const icon = t => L.divIcon({
        className: 'svg-marker', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -10],
        html: `<svg width="30" height="30" viewBox="-15 -15 30 30" aria-hidden="true"><path d="${C.symbolPath(t.symbol, 10)}" fill="${t.color}" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>`
    });
    function drawMarkers() {
        markers.clearLayers();
        updateSummaries();
        const lons = points().map(s => s.lon), middle = (Math.min(...lons) + Math.max(...lons)) / 2;
        taxa.forEach(t => t.specimens.forEach(s => {
            const m = L.marker([s.lat, s.lon], { icon: icon(t), draggable: true, title: s.label, alt: `${t.name}, ${s.label}` }).addTo(markers);
            const lines = C.labelLines(t, s, settings);
            if (lines.length) {
                m.bindTooltip(lines.map(l => `<div class="${l.isTaxon ? 'tip-taxon' : 'tip-line'}"${l.isTaxon ? ` style="color:${t.color}"` : ''}>${X(l.text)}</div>`).join(''),
                    { permanent: true, direction: small.matches && lons.length > 1 && s.lon <= middle ? 'left' : 'right', offset: [small.matches && lons.length > 1 && s.lon <= middle ? -12 : 12, 0], className: 'taxon-map-callout-tooltip' });
            }
            m.bindPopup(() => `<b style="color:${t.color}"><i>${X(t.name)}</i></b><br>${X(s.label)} (${X(s.status)})<br>${X(C.formatPair(s))}<br>` +
                `${X(C.formatDMS(s.lat, true))}, ${X(C.formatDMS(s.lon, false))}<br>${C.hasElevation(s.alt) ? `${Math.round(s.alt)} m a.s.l.` : 'Elevation not recorded'}`);
            m.on('dragend', () => { const p = m.getLatLng(); moveSpecimen(s, p.lat, p.lng); });
        }));
        drawLegend();
        updateBase();
    }
    function drawNames() {
        names.clearLayers();
        if (!settings.mountains) return;
        const b = map.getBounds(), span = b.getEast() - b.getWest();
        F.RANGES.forEach(([name, la, lo, wide, narrow, rot]) => {
            if (span > wide * 1.6 || span < narrow || !b.contains([la, lo])) return;
            L.marker([la, lo], { pane: 'names', interactive: false, keyboard: false, icon: L.divIcon({ className: 'range-name', iconSize: [0, 0], html: `<span style="transform:translate(-50%,-50%) rotate(${rot}deg)">${name}</span>` }) }).addTo(names);
        });
    }
    function drawLegend() {
        $('map-legend').hidden = !settings.legend;
        $('map-legend').innerHTML = taxa.filter(t => t.specimens.length).map(t => `<div><svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true"><path d="${C.symbolPath(t.symbol, 6)}" fill="${t.color}" stroke="#000"/></svg><i>${X(t.name)}</i></div>`).join('');
    }
    function drawInset() {
        const box = $('inset-map-container');
        box.hidden = !settings.inset || !layers.country;
        box.className = settings.insetPos === 'auto' ? 'inset-top-right' : settings.insetPos;
        if (box.hidden) return;
        const s = F.insetSize(180), b = map.getBounds();
        const c = (v, a, z) => Math.min(z, Math.max(a, v));
        const view = { west: c(b.getWest(), 60, 110), east: c(b.getEast(), 60, 110), south: c(b.getSouth(), 0, 45), north: c(b.getNorth(), 0, 45) };
        box.innerHTML = `<svg viewBox="0 0 ${s.w} ${s.h}" role="img" aria-label="Position of the map within India">${F.insetSvg(0, 0, s.w, layers, view, 'screen-inset')}</svg>`;
    }
    function drawElevBar() {
        const show = settings.elevBar && F.isRelief(settings.theme);
        $('elev-colorbar').hidden = !show;
        if (!show) return;
        const max = F.elevMax(settings, taxa);
        $('elev-ramp').style.background = `linear-gradient(to right, ${R.PALETTES[settings.theme].stops.map(s => `${s[1]} ${s[0] * 100}%`).join(', ')})`;
        $('elev-ticks').innerHTML = F.elevTicks(max).map(v => `<span style="left:${v / max * 100}%">${v}</span>`).join('');
    }
    function drawScale() {
        if (settings.scale) scaleControl.addTo(map); else scaleControl.remove();
        $('compass').hidden = !settings.scale;
    }
    map.on('moveend', () => { drawInset(); drawNames(); });

    const toLatLng = b => [[b.south, b.west], [b.north, b.east]];
    const points = () => taxa.flatMap(t => t.specimens);
    function fitPoints() {
        const p = points();
        if (p.length) map.fitBounds(toLatLng(C.boundsOf(p, 0.25, 1)), { paddingTopLeft: [30, 30], paddingBottomRight: [30 + shift[0] * 2, 30 + shift[1] * 2] });
    }
    // On a phone the open sheet covers part of the map. shift moves the map so its centre sits in the uncovered part.
    let shift = [0, 0];
    function applyShift() {
        const was = shift, bar = $('sidebar'), open = small.matches && document.body.dataset.tab !== 'map';
        shift = !open ? [0, 0] : bar.offsetWidth < window.innerWidth * 0.9 ? [bar.offsetWidth / 2, 0] : [0, bar.offsetHeight / 2];
        map.panBy([shift[0] - was[0], shift[1] - was[1]], { animate: false });
    }
    const visibleCentre = () => { const z = map.getSize(); return map.containerPointToLatLng([z.x / 2 - shift[0], z.y / 2 - shift[1]]); };

    // ---------------------------------------------------------------- specimens
    const find = el => {
        const t = taxa.find(x => x.id === Number(el.closest('[data-taxon]').dataset.taxon));
        const item = el.closest('[data-spec]');
        return { t, s: item && t ? t.specimens.find(x => x.id === Number(item.dataset.spec)) : null };
    };
    const itemEl = s => document.querySelector(`[data-spec="${s.id}"]`);

    async function fillElevation(s) {
        const { lat, lon } = s;
        s.altAuto = true;
        s.alt = null;
        const show = () => { const el = itemEl(s); if (el) el.querySelector('.spec-alt').value = C.hasElevation(s.alt) ? s.alt : ''; };
        show();
        try {
            const e = await R.elevationAt(lat, lon);
            if (!s.altAuto || s.lat !== lat || s.lon !== lon) return;      // moved or typed over meanwhile
            s.alt = Math.max(0, e);
            show();
            updateSummaries();
            if (settings.includeElevation) drawMarkers();
            drawElevBar();
            updateBase();
            save();
        } catch (e) { /* leave it blank */ }
    }
    function moveSpecimen(s, lat, lon) {
        s.lat = lat; s.lon = lon;
        const el = itemEl(s);
        if (el) {
            el.querySelector('.spec-lat').value = lat.toFixed(5);
            el.querySelector('.spec-lon').value = lon.toFixed(5);
            showError(el, '');
        }
        if (s.altAuto || !C.hasElevation(s.alt)) fillElevation(s);
        else toast('Point moved. Its elevation was typed in, so it was not changed. Clear it to use the terrain value.');
        updatePlaces();
        drawMarkers();
        save();
    }
    function stateOf(s) {
        if (!layers.states) return null;
        const f = C.findFeature(layers.states, s.lon, s.lat);
        return f ? f.properties.st_nm : '';
    }
    function updatePlaces() {
        points().forEach(s => {
            const el = itemEl(s), state = stateOf(s);
            if (!el || state === null) return;
            const p = el.querySelector('.spec-place');
            p.textContent = state || 'Outside India, or in the sea. Check latitude and longitude.';
            p.classList.toggle('warn', !state);
        });
    }
    function updateSummaries() {
        points().forEach(s => {
            const el = itemEl(s);
            if (!el) return;
            el.querySelector('.spec-summary b').textContent = s.label || 'Unnamed locality';
            el.querySelector('.spec-summary small').textContent = C.formatPair(s) + (C.hasElevation(s.alt) ? `, ${Math.round(s.alt)} m` : '');
        });
    }
    function showError(el, message) {
        const e = el.querySelector('.spec-error');
        e.textContent = message;
        e.hidden = !message;
    }

    function renderSidebar() {
        const opt = (list, v) => list.map(o => `<option${o === v ? ' selected' : ''}>${o}</option>`).join('');
        const glyph = { star: '★ Star', triangle: '▲ Triangle', circle: '● Circle', square: '■ Square', diamond: '◆ Diamond', cross: '✚ Cross' };
        $('plants-container').innerHTML = taxa.map(t => `
            <div class="card plant-card" data-taxon="${t.id}" style="border-left-color:${t.color}">
                <div class="plant-header">
                    <input type="text" class="form-control taxon-name" value="${X(t.name)}" placeholder="Scientific name" aria-label="Scientific name">
                    <button type="button" class="btn btn-danger btn-sm" data-act="del-taxon" aria-label="Delete taxon" title="Delete taxon"><i class="fa-solid fa-trash"></i></button>
                </div>
                <div class="plant-style">
                    <input type="color" class="taxon-color" value="${t.color}" aria-label="Marker colour">
                    <select class="form-control taxon-symbol" aria-label="Marker symbol">${C.SYMBOLS.map(s => `<option value="${s}"${s === t.symbol ? ' selected' : ''}>${glyph[s]}</option>`).join('')}</select>
                </div>
                ${t.specimens.map(s => `
                <div class="specimen-item${openSpecs.has(s.id) ? ' open' : ''}" data-spec="${s.id}">
                    <button type="button" class="spec-summary" data-act="toggle" aria-expanded="${openSpecs.has(s.id)}"><span><b></b><small></small></span><i class="fa-solid fa-chevron-down"></i></button>
                    <div class="spec-head">
                        <input type="text" class="form-control spec-label" value="${X(s.label)}" placeholder="Locality" aria-label="Locality name">
                        <button type="button" class="btn btn-secondary btn-sm" data-act="pick" aria-label="Choose on map" title="Choose on map"><i class="fa-solid fa-crosshairs"></i></button>
                        <button type="button" class="btn btn-danger btn-sm" data-act="del-spec" aria-label="Delete locality" title="Delete locality">&times;</button>
                    </div>
                    <div class="row-2">
                        <input type="text" class="form-control spec-lat" value="${s.lat.toFixed(5)}" placeholder="Latitude" aria-label="Latitude">
                        <input type="text" class="form-control spec-lon" value="${s.lon.toFixed(5)}" placeholder="Longitude" aria-label="Longitude">
                    </div>
                    <div class="spec-error" role="alert" hidden></div>
                    <div class="row-2">
                        <select class="form-control spec-status" aria-label="Type status">${opt(C.STATUSES, s.status)}</select>
                        <input type="number" class="form-control spec-alt" value="${C.hasElevation(s.alt) ? s.alt : ''}" placeholder="Elevation (m)" aria-label="Elevation in metres">
                    </div>
                    <div class="spec-place"></div>
                </div>`).join('')}
                <button type="button" class="btn btn-secondary btn-sm btn-block" data-act="add-spec"><i class="fa-solid fa-location-dot"></i> Add locality</button>
            </div>`).join('');
        updatePlaces();
    }
    function refreshAll() { renderSidebar(); drawMarkers(); drawElevBar(); drawInset(); drawNames(); drawScale(); save(); }

    function newSpecimen(n) {
        const c = visibleCentre();
        return C.normaliseTaxa([{ specimens: [{ label: `Locality ${n}`, lat: c.lat, lon: c.lng, altAuto: true }] }])[0].specimens[0];
    }
    function startPicking(t, s) {
        picking = { t, s };
        $('pick-banner').classList.add('show');
        document.body.classList.add('picking');
        map.getContainer().style.cursor = 'crosshair';
        if (small.matches) { setTab('map'); map.setView([s.lat, s.lon], Math.max(map.getZoom(), 8), { animate: false }); }
    }
    function placePicked(lat, lon) {
        const { s } = picking;
        stopPicking();
        moveSpecimen(s, lat, lon);
        if (small.matches) editOnPhone(s);
    }
    function editOnPhone(s) {
        openSpecs.clear();
        openSpecs.add(s.id);
        renderSidebar();
        setTab('data');
        reveal(s);
    }
    /** Bring a locality's card into view, and its point into the part of the map above the sheet. */
    function reveal(s) {
        const el = itemEl(s);
        if (el) el.scrollIntoView({ block: 'center' });
        map.setView([s.lat, s.lon], map.getZoom(), { animate: false });
        map.panBy(shift, { animate: false });
    }
    function stopPicking() {
        picking = null;
        $('pick-banner').classList.remove('show');
        document.body.classList.remove('picking');
        map.getContainer().style.cursor = '';
    }
    map.on('click', e => { if (picking && !small.matches) placePicked(e.latlng.lat, e.latlng.lng); });
    $('btn-pick-here').onclick = () => { if (picking) { const c = map.getCenter(); placePicked(c.lat, c.lng); } };
    $('btn-cancel-pick').onclick = () => { if (!picking) return; const { s } = picking; stopPicking(); if (small.matches) editOnPhone(s); };
    $('btn-pick-gps').onclick = () => {
        if (!navigator.geolocation) { toast('This browser cannot give your location.'); return; }
        toast('Finding your location…');
        navigator.geolocation.getCurrentPosition(p => {
            if (!picking) return;
            const { latitude, longitude, accuracy } = p.coords;
            placePicked(latitude, longitude);
            toast(`Placed at your location, accurate to about ${Math.round(accuracy)} m.`);
        }, e => toast(e.code === 1 ? 'Location is blocked for this site. Allow it in your browser settings, or place the point by hand.' : 'Your location could not be found. Try outdoors, or place the point by hand.'),
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    };
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (picking) stopPicking(); else closeModal(); } });

    $('plants-container').addEventListener('click', e => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const { t, s } = find(b);
        if (b.dataset.act === 'toggle') {
            const open = !openSpecs.has(s.id);
            if (open) openSpecs.add(s.id); else openSpecs.delete(s.id);
            b.parentNode.classList.toggle('open', open);
            b.setAttribute('aria-expanded', open);
            if (open) reveal(s);
        } else if (b.dataset.act === 'add-spec') {
            const n = newSpecimen(t.specimens.length + 1);
            t.specimens.push(n);
            refreshAll();
            fillElevation(n);
            startPicking(t, n);
        } else if (b.dataset.act === 'pick') startPicking(t, s);
        else if (b.dataset.act === 'del-spec') withUndo(`Deleted ${s.label}.`, () => { stopPicking(); t.specimens = t.specimens.filter(x => x !== s); });
        else if (b.dataset.act === 'del-taxon') withUndo(`Deleted ${t.name}.`, () => { stopPicking(); taxa = taxa.filter(x => x !== t); });
    });
    $('plants-container').addEventListener('change', e => {
        const el = e.target, { t, s } = find(el), is = c => el.classList.contains(c);
        if (is('taxon-name')) t.name = el.value.trim() || 'Unnamed taxon';
        else if (is('taxon-color')) { t.color = el.value; el.closest('.plant-card').style.borderLeftColor = el.value; }
        else if (is('taxon-symbol')) t.symbol = el.value;
        else if (is('spec-label')) s.label = el.value.trim();
        else if (is('spec-status')) s.status = el.value;
        else if (is('spec-alt')) {
            const v = el.value.trim();
            if (v === '') { fillElevation(s); } else { s.alt = Number(v); s.altAuto = false; }
        } else if (is('spec-lat') || is('spec-lon')) {
            const item = el.closest('[data-spec]'), latEl = item.querySelector('.spec-lat'), lonEl = item.querySelector('.spec-lon');
            const pair = C.splitPair(el.value);
            if (pair) { latEl.value = pair[0]; lonEl.value = pair[1]; }
            const lat = C.parseCoord(latEl.value, 'lat'), lon = C.parseCoord(lonEl.value, 'lon');
            if (lat.error || lon.error) { showError(item, `${lat.error || lon.error}. The point has not moved.`); return; }
            if (Math.abs(lat.value) > 85) { showError(item, 'Latitude is outside the mapped area. The point has not moved.'); return; }
            moveSpecimen(s, lat.value, lon.value);
            if (small.matches) reveal(s); else if (!map.getBounds().contains([s.lat, s.lon])) map.panTo([s.lat, s.lon]);
            return;
        }
        drawMarkers();
        drawElevBar();
        save();
    });
    $('btn-add-plant').onclick = () => {
        const used = taxa.map(t => t.color), color = C.COLORS.find(c => !used.includes(c)) || C.COLORS[taxa.length % C.COLORS.length];
        const symbol = C.SYMBOLS.find(y => !taxa.some(t => t.symbol === y)) || 'circle';
        const t = C.normaliseTaxa([{ name: `New taxon ${taxa.length + 1}`, color, symbol }])[0], s = newSpecimen(1);
        t.specimens.push(s);
        taxa.push(t);
        refreshAll();
        fillElevation(s);
        startPicking(t, s);
    };

    // ---------------------------------------------------------------- settings
    function showSettings() {
        document.querySelectorAll('[data-setting]').forEach(el => {
            const v = settings[el.dataset.setting];
            if (el.type === 'checkbox') el.checked = v; else el.value = v;
        });
        $('theme-note').hidden = $('export-border-note').hidden = !OWN_BORDERS.includes(settings.theme);
        document.querySelectorAll('.label-options').forEach(el => { el.classList.toggle('off', !settings.showBadges); });
    }
    document.addEventListener('change', e => {
        const k = e.target.dataset && e.target.dataset.setting;
        if (!k) return;
        settings[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
        showSettings();
        drawMarkers(); drawVectors(); drawElevBar(); drawInset(); drawNames(); drawScale();
        save();
        if ($('export-modal').classList.contains('show')) updatePreview();
    });

    // ---------------------------------------------------------------- files
    $('btn-export-csv').onclick = () => download(new Blob([C.toCsv(taxa)], { type: 'text/csv;charset=utf-8' }), 'TaxonMap_Specimens.csv');
    $('btn-save-project').onclick = () => download(new Blob([JSON.stringify(projectData(), null, 2)], { type: 'application/json' }), 'TaxonMap_Project.json');
    $('btn-open-file').onclick = () => $('file-input').click();
    $('file-input').onchange = async e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const body = await file.text();
        if (/^\s*\{/.test(body)) {
            let p, list = [];
            try { p = JSON.parse(body); list = C.normaliseTaxa(p.taxa); } catch (err) { /* handled below */ }
            if (!list.length) { toast('This is not a TaxonMap project file.'); return; }
            withUndo(`Opened ${file.name}.`, () => { taxa = list; settings = readSettings(p.settings); showSettings(); });
        } else {
            const r = C.parseSpecimenCsv(body);
            if (!r.count) { toast(r.errors[0] || 'No localities found in this file.'); return; }
            const many = r.count > 15;
            withUndo(`Added ${r.count} ${r.count === 1 ? 'locality' : 'localities'}.` + (many ? ' Labels are off and the legend is on, to keep the map readable.' : '') +
                (r.errors.length ? ` Skipped ${r.errors.length}: ${r.errors.slice(0, 2).join(' ')}` : ''), () => {
                const untouched = JSON.stringify(taxa.map(t => t.name)) === JSON.stringify(EXAMPLE.map(t => t.name));
                taxa = untouched ? [] : taxa.filter(t => t.specimens.length);
                r.taxa.forEach(n => {
                    const same = taxa.find(t => t.name === n.name);
                    if (same) { same.specimens.push(...n.specimens); return; }
                    n.color = C.COLORS[taxa.length % C.COLORS.length];
                    n.symbol = C.SYMBOLS[taxa.length % C.SYMBOLS.length];
                    taxa.push(n);
                });
                if (many) { settings.showBadges = false; settings.legend = true; showSettings(); }
            });
            points().filter(s => !C.hasElevation(s.alt)).slice(0, 40).forEach(fillElevation);
        }
        fitPoints();
    };
    $('btn-new-project').onclick = () => withUndo('Started a new map.', () => {
        stopPicking();
        taxa = C.normaliseTaxa([{ name: 'New taxon 1' }]);
    });

    // ---------------------------------------------------------------- export
    function captionParts() {
        const b = C.joinList;
        const list = taxa.filter(t => t.specimens.length);
        const where = s => { const st = stateOf(s); return st && !s.label.includes(st) ? `${s.label}, ${st}` : s.label; };
        const loc = list.map(t => ({ name: t.name, text: t.specimens.map(s => `${where(s)} (${C.formatPair(s)}${C.hasElevation(s.alt) ? `, ${Math.round(s.alt)} m` : ''}${s.status !== 'Other' ? `, ${s.status.toLowerCase()}` : ''})`).join('; ') }));
        const notes = [];
        if (settings.country || settings.states) notes.push(OWN_BORDERS.includes(settings.theme) ? 'The base map shows its own boundaries, which may differ from those of the Survey of India.' : 'National and state boundaries follow the Survey of India.');
        if (F.isRelief(settings.theme)) notes.push('Elevation: Terrain Tiles (SRTM, GMTED2010).');
        else if (CREDITS[settings.theme]) notes.push(`${CREDITS[settings.theme]}.`);
        return { names: list.map(t => t.name), join: b, loc, notes };
    }
    function caption(html) {
        const p = captionParts(), e = html ? X : String, it = n => (html ? `<i>${X(n)}</i>` : n);
        const head = `${html ? '<b>FIGURE 1.</b>' : 'FIGURE 1.'} Distribution of ${p.names.length > 1 ? p.names.slice(0, -1).map(it).join(', ') + ' and ' + it(p.names[p.names.length - 1]) : p.names.map(it).join('')}.`;
        const loc = p.loc.map(l => (p.loc.length > 1 ? `${it(l.name)}: ` : '') + e(l.text)).join('. ');
        return `${head} ${loc}. ${p.notes.map(e).join(' ')}`;
    }
    const viewBounds = () => { const b = map.getBounds(); return { west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() }; };
    const figure = () => F.compose(settings, taxa, layers, viewBounds());

    let previewRun = 0;
    async function updatePreview() {
        const run = ++previewRun, box = $('figure-preview'), note = $('figure-note');
        $('caption-preview').innerHTML = points().length ? caption(true) : '';
        box.classList.add('busy');
        try {
            await ready;
            const fig = figure();
            const cv = await F.toCanvas(fig, settings, basemaps, 130);
            if (run !== previewRun) return;
            box.replaceChildren(cv);
            const mm = v => Math.round(v * 25.4 / 72), px = v => Math.round(v * settings.dpi / 72);
            note.textContent = `${mm(fig.layout.width)} × ${mm(fig.layout.height)} mm, ${px(fig.layout.width)} × ${px(fig.layout.height)} pixels at ${settings.dpi} DPI.` +
                (fig.hidden ? ` ${fig.hidden} ${fig.hidden === 1 ? 'locality is' : 'localities are'} outside this frame.` : '');
            note.classList.toggle('warn', fig.hidden > 0);
        } catch (e) {
            if (run !== previewRun) return;
            console.error(e);
            box.textContent = '';
            note.textContent = 'The preview could not be made because some map data did not load. Check your connection and try again, or choose the Outline style, which needs no online tiles.';
            note.classList.add('warn');
        } finally { if (run === previewRun) box.classList.remove('busy'); }
    }
    let opener = null;
    function closeModal() { $('export-modal').classList.remove('show'); if (opener) opener.focus(); opener = null; }
    function openExport(from) { opener = from; $('export-modal').classList.add('show'); $('export-modal').querySelector('.modal-content').scrollTop = 0; $('btn-close-modal').focus(); updatePreview(); }
    $('btn-open-export').onclick = e => openExport(e.currentTarget);
    $('btn-close-modal').onclick = closeModal;
    $('export-modal').addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });

    async function exportWith(btn, make, ext) {
        const html = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Preparing…';
        try {
            await ready;
            download(await make(figure()), `TaxonMap_${taxa.filter(t => t.specimens.length).map(t => t.name).join('_').replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 60) || 'Figure'}.${ext}`);
        } catch (e) {
            console.error(e);
            toast(`Export failed: ${e.message}. Nothing was downloaded.`);
        } finally { btn.disabled = false; btn.innerHTML = html; }
    }
    $('btn-download-png').onclick = e => exportWith(e.currentTarget, f => F.toPng(f, settings, basemaps, Number(settings.dpi)), 'png');
    $('btn-download-svg').onclick = e => exportWith(e.currentTarget, f => F.toSvg(f, settings, basemaps), 'svg');
    $('btn-copy-caption').onclick = async () => {
        const plain = caption(false);
        try {
            if (window.ClipboardItem && navigator.clipboard.write) {
                await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([caption(true)], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]);
            } else await navigator.clipboard.writeText(plain);
            toast('Caption copied, with species names in italics.');
        } catch (e) {
            const r = document.createRange();
            r.selectNodeContents($('caption-preview'));
            const sel = window.getSelection();
            sel.removeAllRanges(); sel.addRange(r);
            toast('Copying is blocked here. The caption is selected, so copy it yourself.');
        }
    };

    // ---------------------------------------------------------------- layout controls
    function setSidebar(open) {
        document.body.classList.toggle('sidebar-closed', !open);
        $('btn-expand-sidebar').hidden = open;
        map.invalidateSize();
    }
    function setTab(tab) {
        document.body.dataset.tab = tab;
        $('sheet-title').textContent = tab === 'style' ? 'Map style' : 'Localities';
        document.querySelectorAll('#tabbar button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === tab));
        document.querySelector('.sidebar-content').scrollTop = 0;
        applyShift();
    }
    $('tabbar').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (picking) stopPicking();
        if (b.dataset.tab === 'export') { setTab('map'); openExport(b); } else setTab(document.body.dataset.tab === b.dataset.tab ? 'map' : b.dataset.tab);
    });
    $('btn-sheet-done').onclick = () => setTab('map');
    small.addEventListener('change', () => { map.invalidateSize(); applyShift(); drawMarkers(); });
    $('btn-collapse-sidebar').onclick = () => setSidebar(false);
    $('btn-expand-sidebar').onclick = () => setSidebar(true);
    $('btn-fit-coasts').onclick = () => map.fitBounds(toLatLng(F.PENINSULA));
    $('btn-fit-points').onclick = fitPoints;
    window.addEventListener('resize', () => map.invalidateSize());

    // ---------------------------------------------------------------- start
    load();
    showSettings();
    map.fitBounds(toLatLng(F.PENINSULA));
    setTab('map');
    if (points().some(p => !map.getBounds().contains([p.lat, p.lon]))) fitPoints();
    refreshAll();
})();
