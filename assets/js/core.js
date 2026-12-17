/*
 * TaxonMap Pro - core logic with no browser dependencies.
 * Loaded as a plain script in index.html (window.TaxonCore) and by the Node tests.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.TaxonCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const SYMBOLS = ['star', 'triangle', 'circle', 'square', 'diamond', 'cross'];
    const STATUSES = ['Holotype', 'Isotype', 'Lectotype', 'Isolectotype', 'Neotype', 'Epitype',
        'Paratype', 'Syntype', 'Topotype', 'Voucher', 'Other'];
    const COLORS = ['#d7191c', '#0055ff', '#2e7d32', '#e65100', '#6a1b9a', '#c2185b', '#00838f', '#5d4037'];

    // ------------------------------------------------------------------ coordinates

    /**
     * Parse one latitude or longitude in decimal degrees, degrees + decimal minutes, or DMS.
     * axis is 'lat' or 'lon'. Returns { value } or { error } and never guesses.
     */
    function parseCoord(input, axis) {
        const name = axis === 'lon' ? 'Longitude' : 'Latitude';
        if (typeof input === 'number') input = String(input);
        let s = String(input === undefined || input === null ? '' : input).trim();
        if (!s) return { error: `${name} is empty` };

        s = s.replace(/[\u2212\u2013\u2014]/g, '-')
            .replace(/''/g, '"')
            .replace(/[\u00b0\u00ba\u02da]/g, ' ')
            .replace(/['\u2018\u2019\u2032`\u00b4"\u201c\u201d\u2033:]/g, ' ')
            .replace(/\b(degrees?|deg|minutes?|min|seconds?|sec)\b\.?/gi, ' ')
            .trim();

        const m = s.match(/^([NSEW])?\s*([+-])?\s*(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?(?:\s+(\d+(?:\.\d+)?))?\s*([NSEW])?$/i);
        if (!m) return { error: `${name} not understood` };
        if (m[1] && m[6]) return { error: `${name} has two direction letters` };

        const dir = (m[1] || m[6] || '').toUpperCase();
        if (dir && (axis === 'lon') !== (dir === 'E' || dir === 'W')) {
            return { error: `${name} cannot end in ${dir}` };
        }
        const deg = parseFloat(m[3]);
        const min = m[4] === undefined ? 0 : parseFloat(m[4]);
        const sec = m[5] === undefined ? 0 : parseFloat(m[5]);
        if (m[4] !== undefined && !Number.isInteger(deg)) return { error: `${name} mixes decimal degrees and minutes` };
        if (m[5] !== undefined && !Number.isInteger(min)) return { error: `${name} mixes decimal minutes and seconds` };
        if (min >= 60 || sec >= 60) return { error: `${name} minutes and seconds must be below 60` };

        let v = deg + min / 60 + sec / 3600;
        if (m[2] === '-' || dir === 'S' || dir === 'W') v = -v;
        const max = axis === 'lon' ? 180 : 90;
        if (Math.abs(v) > max) return { error: `${name} must be within ±${max}°` };
        return { value: v };
    }

    /** Split a pasted "lat, lon" pair. Returns [latText, lonText] or null when it is a single value. */
    function splitPair(text) {
        const s = String(text || '').trim();
        const parts = s.split(/[,;\t]/).map(p => p.trim()).filter(Boolean);
        if (parts.length === 2) return parts;
        const m = s.match(/^(.*?\d.*?[NS])\s*(\d.*?[EW])$/i) || s.match(/^([NS]\s*\d.*?)\s*([EW]\s*\d.*)$/i);
        return m ? [m[1], m[2]] : null;
    }

    function formatDMS(dd, isLat) {
        const tenths = Math.round(Math.abs(dd) * 36000);      // work in 0.1" so 59.96" carries over
        const deg = Math.floor(tenths / 36000);
        const min = Math.floor((tenths % 36000) / 600);
        const sec = ((tenths % 600) / 10).toFixed(1);
        const dir = isLat ? (dd >= 0 ? 'N' : 'S') : (dd >= 0 ? 'E' : 'W');
        return `${deg}°${String(min).padStart(2, '0')}'${sec.padStart(4, '0')}"${dir}`;
    }

    function formatDD(dd, isLat, digits) {
        const dir = isLat ? (dd >= 0 ? 'N' : 'S') : (dd >= 0 ? 'E' : 'W');
        return `${Math.abs(dd).toFixed(digits === undefined ? 4 : digits)}°${dir}`;
    }

    const formatPair = s => `${formatDD(s.lat, true)}, ${formatDD(s.lon, false)}`;

    // ------------------------------------------------------------------ text and data

    const escapeXml = s => String(s === undefined || s === null ? '' : s)
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    function hasElevation(v) { return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)); }

    function joinList(a) {
        if (a.length < 2) return a.join('');
        return a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
    }

    function labelLines(taxon, spec, o) {
        if (!o.showBadges) return [];
        const name = (taxon.name || '').trim();
        const loc = (spec.label || '').trim();
        const status = spec.status && spec.status !== 'Other' ? spec.status : '';
        const elev = hasElevation(spec.alt) ? `${Math.round(spec.alt)} m` : '';
        const coords = formatPair(spec);
        const T = text => ({ text, isTaxon: true });
        const P = text => ({ text, isTaxon: false });
        const pick = parts => parts.filter(Boolean);

        if (o.format === 'taxon_only') return name ? [T(name)] : [];
        if (o.format === 'locality_status') {
            const a = pick([loc, o.includeStatus && status && `(${status})`]).join(' ');
            const l = pick([a, o.includeElevation && elev, o.includeCoords && coords]).join(' · ');
            return l ? [P(l)] : [];
        }
        if (o.format === 'taxon_locality') return pick([name && T(name), loc && P(loc)]);
        if (o.format === 'single_line') {
            const l = pick([o.includeTaxon && name, o.includeLocality && loc, o.includeStatus && status,
                o.includeElevation && elev, o.includeCoords && coords]).join(' · ');
            return l ? [P(l)] : [];
        }
        const out = [];
        if (o.includeTaxon && name) out.push(T(name));
        const a = o.includeLocality ? loc : '';
        const b = o.includeStatus && status ? `(${status})` : '';
        if (a && b && (a + b).length > 28) out.push(P(a), P(b));
        else if (a || b) out.push(P(pick([a, b]).join(' ')));
        const c = pick([o.includeElevation && elev, o.includeCoords && coords]).join(' · ');
        if (c) out.push(P(c));
        return out;
    }

    // Accepts our own export and common Darwin Core headings.
    const CSV_FIELDS = {
        taxon: ['taxon', 'species', 'scientificname', 'name', 'plant'],
        label: ['locality', 'label', 'site', 'location', 'verbatimlocality'],
        lat: ['latitudedd', 'latitude', 'lat', 'decimallatitude', 'verbatimlatitude', 'latitudedms'],
        lon: ['longitudedd', 'longitude', 'lon', 'lng', 'long', 'decimallongitude', 'verbatimlongitude', 'longitudedms'],
        alt: ['elevationm', 'elevation', 'altitudem', 'altitude', 'alt', 'minimumelevationinmeters', 'verbatimelevation'],
        status: ['typestatus', 'status', 'type']
    };

    function parseCsvRows(text) {
        text = String(text).replace(/^\ufeff/, '');
        const first = text.split(/\r?\n/, 1)[0];
        const count = c => first.split(c).length;
        const sep = ['\t', ';', ','].reduce((a, b) => (count(b) >= count(a) ? b : a));
        const rows = [];
        let row = [], cell = '', quoted = false;
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (quoted) {
                if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
                else if (c === '"') quoted = false;
                else cell += c;
            } else if (c === '"' && cell === '') quoted = true;
            else if (c === sep) { row.push(cell); cell = ''; }
            else if (c === '\n' || c === '\r') {
                if (c === '\r' && text[i + 1] === '\n') i++;
                row.push(cell); rows.push(row); row = []; cell = '';
            } else cell += c;
        }
        if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
        return rows.filter(r => r.some(c => c.trim() !== ''));
    }

    /** Returns { taxa, count, errors }. Rows with unusable coordinates are reported and left out. */
    function parseSpecimenCsv(text) {
        const rows = parseCsvRows(text);
        if (!rows.length) return { taxa: [], count: 0, errors: ['The file is empty.'] };
        const heads = rows[0].map(h => h.toLowerCase().replace(/[^a-z]/g, ''));
        const col = {};
        for (const key in CSV_FIELDS) {
            const hit = CSV_FIELDS[key].find(n => heads.includes(n));
            col[key] = hit ? heads.indexOf(hit) : -1;
        }
        const missing = ['taxon', 'lat', 'lon'].filter(k => col[k] < 0);
        if (missing.length) {
            const label = { taxon: 'Taxon', lat: 'Latitude', lon: 'Longitude' };
            return { taxa: [], count: 0, errors: [`Missing column: ${missing.map(k => label[k]).join(', ')}.`] };
        }
        const errors = [], byName = new Map();
        let count = 0;
        rows.slice(1).forEach((r, i) => {
            const get = k => (col[k] < 0 ? '' : (r[col[k]] || '').trim());
            const lat = parseCoord(get('lat'), 'lat'), lon = parseCoord(get('lon'), 'lon');
            if (lat.error || lon.error) { errors.push(`Row ${i + 2}: ${lat.error || lon.error}.`); return; }
            const name = get('taxon') || 'Unnamed taxon';
            if (!byName.has(name)) byName.set(name, { name, specimens: [] });
            const elev = get('alt').replace(/,(?=\d{3}\b)/g, '').match(/-?\d+(\.\d+)?/);
            byName.get(name).specimens.push({
                label: get('label') || `Locality ${byName.get(name).specimens.length + 1}`,
                lat: lat.value, lon: lon.value, alt: elev ? Number(elev[0]) : null,
                status: STATUSES.find(s => s.toLowerCase() === get('status').toLowerCase()) || (get('status') ? 'Other' : 'Voucher')
            });
            count++;
        });
        return { taxa: normaliseTaxa([...byName.values()]), count, errors };
    }

    function toCsv(taxa) {
        const q = v => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
        const lines = ['Taxon,Locality,Latitude_DD,Longitude_DD,Latitude_DMS,Longitude_DMS,Elevation_m,Type_Status'];
        taxa.forEach(t => t.specimens.forEach(s => lines.push([
            q(t.name), q(s.label), s.lat.toFixed(6), s.lon.toFixed(6),
            q(formatDMS(s.lat, true)), q(formatDMS(s.lon, false)), hasElevation(s.alt) ? s.alt : '', q(s.status)
        ].join(','))));
        return '\ufeff' + lines.join('\r\n') + '\r\n';      // BOM so Excel reads ° correctly
    }

    let nextId = 1;
    /** Coerce untrusted project data (saved file, CSV, browser storage) into a safe, complete shape. */
    function normaliseTaxa(list) {
        if (!Array.isArray(list)) return [];
        return list.filter(t => t && typeof t === 'object').map((t, i) => ({
            id: nextId++,
            name: String(t.name || `Taxon ${i + 1}`),
            color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color.toLowerCase() : COLORS[i % COLORS.length],
            symbol: SYMBOLS.includes(t.symbol) ? t.symbol : SYMBOLS[i % SYMBOLS.length],
            specimens: (Array.isArray(t.specimens) ? t.specimens : [])
                .filter(s => s && Number.isFinite(s.lat) && Number.isFinite(s.lon) && Math.abs(s.lat) <= 85 && Math.abs(s.lon) <= 180)
                .map((s, j) => ({
                    id: nextId++,
                    label: String(s.label || `Locality ${j + 1}`),
                    lat: s.lat, lon: s.lon,
                    alt: hasElevation(s.alt) ? Number(s.alt) : null,
                    altAuto: s.altAuto === true,
                    status: STATUSES.includes(s.status) ? s.status : 'Voucher'
                }))
        }));
    }

    // ------------------------------------------------------------------ geometry

    const mercX = lon => (lon + 180) / 360;
    const mercY = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;
    const unmercX = x => x * 360 - 180;
    const unmercY = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;

    /** Grow lat/lon bounds about their centre so width/height (Mercator) lies within [minAspect, maxAspect]. */
    function fitAspect(b, minAspect, maxAspect) {
        let x0 = mercX(b.west), x1 = mercX(b.east), y0 = mercY(b.north), y1 = mercY(b.south);
        let w = x1 - x0, h = y1 - y0;
        if (w / h < minAspect) { const d = (h * minAspect - w) / 2; x0 -= d; x1 += d; }
        else if (w / h > maxAspect) { const d = (w / maxAspect - h) / 2; y0 -= d; y1 += d; }
        return { west: unmercX(x0), east: unmercX(x1), north: unmercY(y0), south: unmercY(y1) };
    }

    function boundsOf(points, padFraction, minSpan) {
        let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
        points.forEach(p => { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); });
        const cx = (w + e) / 2, cy = (s + n) / 2;
        const hx = Math.max((e - w) * (0.5 + padFraction), minSpan / 2);
        const hy = Math.max((n - s) * (0.5 + padFraction), minSpan / 2);
        return { west: cx - hx, east: cx + hx, south: cy - hy, north: cy + hy };
    }

    /** Sutherland-Hodgman clip of a closed ring [[x,y],...] to a rectangle. */
    function clipRing(ring, r) {
        const edges = [
            [p => p[0] >= r.x0, (a, b) => [r.x0, a[1] + (b[1] - a[1]) * (r.x0 - a[0]) / (b[0] - a[0])]],
            [p => p[0] <= r.x1, (a, b) => [r.x1, a[1] + (b[1] - a[1]) * (r.x1 - a[0]) / (b[0] - a[0])]],
            [p => p[1] >= r.y0, (a, b) => [a[0] + (b[0] - a[0]) * (r.y0 - a[1]) / (b[1] - a[1]), r.y0]],
            [p => p[1] <= r.y1, (a, b) => [a[0] + (b[0] - a[0]) * (r.y1 - a[1]) / (b[1] - a[1]), r.y1]]
        ];
        let pts = ring;
        for (const [inside, cross] of edges) {
            const out = [];
            for (let i = 0; i < pts.length; i++) {
                const a = pts[(i + pts.length - 1) % pts.length], b = pts[i];
                if (inside(b)) { if (!inside(a)) out.push(cross(a, b)); out.push(b); }
                else if (inside(a)) out.push(cross(a, b));
            }
            pts = out;
            if (!pts.length) break;
        }
        return pts;
    }

    function thin(pts, tol) {
        const out = [];
        let last = null;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i];
            if (!last || i === pts.length - 1 || Math.abs(p[0] - last[0]) >= tol || Math.abs(p[1] - last[1]) >= tol) { out.push(p); last = p; }
        }
        return out;
    }

    const toPath = pts => 'M' + pts.map(p => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L');

    /** Convert GeoJSON to an SVG path in figure units, clipped to rect r. project(lon, lat) -> [x, y]. */
    function geoToPath(geojson, project, r, tol) {
        const out = [];
        const line = cs => {
            let run = [];
            const flush = () => { if (run.length > 1) out.push(toPath(thin(run, tol))); run = []; };
            let prev = null, prevIn = false;
            cs.forEach(c => {
                const p = project(c[0], c[1]);
                const isIn = p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1;
                if (isIn) { if (!prevIn && prev) run.push(prev); run.push(p); }
                else if (prevIn) { run.push(p); flush(); }
                prev = p; prevIn = isIn;
            });
            flush();
        };
        const poly = rings => rings.forEach(ring => {
            const pts = thin(clipRing(ring.slice(0, -1).map(c => project(c[0], c[1])), r), tol);
            if (pts.length > 2) out.push(toPath(pts) + 'Z');
        });
        const geom = g => {
            if (!g) return;
            if (g.type === 'Polygon') poly(g.coordinates);
            else if (g.type === 'MultiPolygon') g.coordinates.forEach(poly);
            else if (g.type === 'LineString') line(g.coordinates);
            else if (g.type === 'MultiLineString') g.coordinates.forEach(line);
            else if (g.type === 'GeometryCollection') g.geometries.forEach(geom);
        };
        (geojson.features || [geojson]).forEach(f => geom(f.geometry || f));
        return out.join('');
    }

    function inRing(x, y, ring) {
        let c = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const a = ring[i], b = ring[j];
            if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
        }
        return c;
    }

    function findFeature(geojson, lon, lat) {
        const inPoly = rings => inRing(lon, lat, rings[0]) && !rings.slice(1).some(h => inRing(lon, lat, h));
        return geojson.features.find(f => {
            const g = f.geometry;
            return g && (g.type === 'Polygon' ? inPoly(g.coordinates) : g.type === 'MultiPolygon' && g.coordinates.some(inPoly));
        }) || null;
    }

    // ------------------------------------------------------------------ figure helpers

    /** Largest 1/2/5 x 10^n that does not exceed max. */
    function niceStep(max) {
        const p = Math.pow(10, Math.floor(Math.log10(max) + 1e-9));
        return [5, 2, 1].map(k => k * p).find(v => v <= max * (1 + 1e-9)) || p;
    }

    const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
        Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

    /**
     * Place label boxes near their points, avoiding each other, all markers and `obstacles`.
     * items: [{ x, y, w, h }]. Returns [{ x, y, w, h }] in the same order.
     */
    function placeLabels(items, frame, radius, obstacles) {
        const marks = items.map(i => ({ x: i.x - radius, y: i.y - radius, w: radius * 2, h: radius * 2 }));
        const placed = [];
        items.forEach((it, idx) => {
            let best = null;
            for (const gap of [radius * 0.8, radius * 2.2, radius * 4.5, radius * 8, radius * 13]) {
                const d = radius + gap;
                const spots = [
                    [it.x + d, it.y - it.h / 2], [it.x - d - it.w, it.y - it.h / 2],
                    [it.x + d * 0.7, it.y - d * 0.7 - it.h], [it.x + d * 0.7, it.y + d * 0.7],
                    [it.x - d * 0.7 - it.w, it.y - d * 0.7 - it.h], [it.x - d * 0.7 - it.w, it.y + d * 0.7],
                    [it.x - it.w / 2, it.y - d - it.h], [it.x - it.w / 2, it.y + d]
                ];
                spots.forEach(([x, y], k) => {
                    const b = {
                        x: Math.min(Math.max(x, frame.x + 2), frame.x + frame.w - it.w - 2),
                        y: Math.min(Math.max(y, frame.y + 2), frame.y + frame.h - it.h - 2), w: it.w, h: it.h
                    };
                    let cost = k * 0.02 * it.h + gap * 0.6;
                    placed.forEach(p => { cost += overlap(b, p) * 4; });
                    marks.forEach((m, j) => { cost += overlap(b, m) * (j === idx ? 20 : 8); });
                    (obstacles || []).forEach(o => { cost += overlap(b, o) * 6; });
                    if (!best || cost < best.cost) best = { cost, b };
                });
            }
            placed.push(best.b);
        });
        return placed;
    }

    /** SVG path for a marker centred on 0,0 with nominal radius r. Used on screen, in legends and in figures. */
    function symbolPath(symbol, r) {
        const f = v => (v * r).toFixed(2);
        const poly = a => 'M' + a.map(p => `${f(p[0])} ${f(p[1])}`).join('L') + 'Z';
        if (symbol === 'star') {
            return poly(Array.from({ length: 10 }, (_, i) => {
                const a = i * Math.PI / 5 - Math.PI / 2, d = i % 2 ? 0.5 : 1.15;
                return [Math.cos(a) * d, Math.sin(a) * d];
            }));
        }
        if (symbol === 'triangle') return poly([[0, -1.1], [1.05, 0.8], [-1.05, 0.8]]);
        if (symbol === 'square') return poly([[-0.85, -0.85], [0.85, -0.85], [0.85, 0.85], [-0.85, 0.85]]);
        if (symbol === 'diamond') return poly([[0, -1.1], [1, 0], [0, 1.1], [-1, 0]]);
        if (symbol === 'cross') {
            const a = 0.36, b = 1;
            return poly([[-a, -b], [a, -b], [a, -a], [b, -a], [b, a], [a, a], [a, b], [-a, b], [-a, a], [-b, a], [-b, -a], [-a, -a]]);
        }
        return `M${f(-0.95)} 0A${f(0.95)} ${f(0.95)} 0 1 0 ${f(0.95)} 0A${f(0.95)} ${f(0.95)} 0 1 0 ${f(-0.95)} 0Z`;
    }

    /** Insert a pHYs chunk so editors and journals read the true print resolution. Takes and returns Uint8Array. */
    function pngWithDpi(png, dpi) {
        const chunk = new Uint8Array(21), v = new DataView(chunk.buffer);
        v.setUint32(0, 9);
        chunk.set([0x70, 0x48, 0x59, 0x73], 4);
        const ppm = Math.round(dpi / 0.0254);
        v.setUint32(8, ppm); v.setUint32(12, ppm); chunk[16] = 1;
        let crc = 0xffffffff;
        for (let i = 4; i < 17; i++) {
            crc ^= chunk[i];
            for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
        }
        v.setUint32(17, (crc ^ 0xffffffff) >>> 0);
        const out = new Uint8Array(png.length + 21);      // signature (8) + IHDR (25) come first
        out.set(png.subarray(0, 33)); out.set(chunk, 33); out.set(png.subarray(33), 54);
        return out;
    }

    return {
        SYMBOLS, STATUSES, COLORS, parseCoord, splitPair, formatDMS, formatDD, formatPair, escapeXml, hasElevation,
        joinList, labelLines, parseCsvRows, parseSpecimenCsv, toCsv, normaliseTaxa, mercX, mercY, unmercX, unmercY,
        fitAspect, boundsOf, clipRing, geoToPath, findFeature, niceStep, placeLabels, overlap, symbolPath, pngWithDpi
    };
});
