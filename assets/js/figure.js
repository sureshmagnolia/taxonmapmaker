/*
 * Builds the publication figure. All sizes are in points (1/72 inch), so a figure is laid out
 * once at its true printed size and both PNG and SVG come from the same drawing.
 */
(function () {
    'use strict';
    const C = window.TaxonCore;
    const R = window.TaxonRelief;
    const X = C.escapeXml;
    const FONT = 'Arial, Helvetica, sans-serif';
    const MM = 72 / 25.4;
    const PENINSULA = { west: 74.2, east: 80.8, south: 7.9, north: 14.2 };
    const INDIA = { west: 66.6, east: 99, south: 5.6, north: 38 };
    const SIZES = { medium: { text: 6.5, mark: 4 }, large: { text: 8, mark: 5 }, xlarge: { text: 10, mark: 6.2 } };

    // [name, lat, lon, widest map (degrees) it is useful on, narrowest map, rotation]
    const RANGES = [
        ['WESTERN GHATS', 13.3, 75.25, 16, 3, -68], ['EASTERN GHATS', 18.1, 82.4, 40, 5, -45],
        ['Nilgiri Hills', 11.55, 76.65, 8, 0, 0], ['Anaimalai Hills', 10.25, 77.0, 8, 0, 0], ['Palakkad Gap', 10.76, 76.6, 8, 0, 0],
        ['Cardamom Hills', 9.6, 77.1, 8, 0, 0], ['Agasthyamalai', 8.62, 77.25, 8, 0, 0], ['Shevaroy Hills', 11.83, 78.2, 8, 0, 0],
        ['Javadi Hills', 12.6, 78.85, 8, 0, 0], ['ARAVALLI RANGE', 25.3, 73.6, 40, 5, -50], ['VINDHYA RANGE', 23.5, 78.0, 40, 5, -15],
        ['SATPURA RANGE', 21.9, 77.3, 40, 5, -5], ['HIMALAYA', 30.6, 79.6, 40, 5, 32], ['Khasi Hills', 25.4, 91.7, 16, 0, 0]
    ];
    const SEAS = [
        ['ARABIAN SEA', [[10.4, 74.95], [9.4, 75.2], [15.5, 69.8], [12.5, 73.4]]],
        ['BAY OF BENGAL', [[11.3, 80.35], [12.6, 80.55], [15.5, 86.5], [14, 81.5]]]
    ];

    const ruler = document.createElement('canvas').getContext('2d');
    function textWidth(s, size, style) {
        ruler.font = `${style || ''} 100px ${FONT}`;
        return ruler.measureText(s).width * size / 100;
    }
    const n2 = v => (Math.round(v * 100) / 100).toString();
    function text(s, x, y, size, o) {
        o = o || {};
        const attr = `x="${n2(x)}" y="${n2(y)}" font-family="${FONT}" font-size="${size}"` +
            (o.bold ? ' font-weight="bold"' : '') + (o.italic ? ' font-style="italic"' : '') +
            (o.anchor ? ` text-anchor="${o.anchor}"` : '') + (o.spacing ? ` letter-spacing="${o.spacing}"` : '') +
            (o.rotate ? ` transform="rotate(${o.rotate} ${n2(x)} ${n2(y)})"` : '');
        // The halo is a separate element: Illustrator and Inkscape ignore paint-order.
        const halo = o.halo ? `<text ${attr} fill="none" stroke="#ffffff" stroke-opacity="0.75" stroke-width="${size * 0.28}" stroke-linejoin="round">${X(s)}</text>` : '';
        return `${halo}<text ${attr} fill="${o.fill || '#111111'}">${X(s)}</text>`;
    }
    const card = (b, extra) => `<rect x="${n2(b.x)}" y="${n2(b.y)}" width="${n2(b.w)}" height="${n2(b.h)}" rx="1.5" fill="#ffffff" fill-opacity="0.94" stroke="#333333" stroke-width="0.5"${extra || ''}/>`;

    function isRelief(theme) { return Object.prototype.hasOwnProperty.call(R.PALETTES, theme); }

    function elevMax(settings, taxa, bounds) {
        if (settings.elevRange !== 'auto') return Number(settings.elevRange);
        const himalaya = taxa.some(t => t.specimens.some(s => s.lat > 26 || s.alt > 2700)) || (bounds && bounds.north > 27);
        return himalaya ? 6000 : 2700;
    }
    const elevTicks = max => (max > 4000 ? [0, 1500, 3000, 4500, 6000] : [0, 500, 1000, 1500, 2000, 2700]).filter(v => v <= max);

    function frameBounds(settings, taxa, view) {
        const pts = taxa.flatMap(t => t.specimens);
        if (settings.framing === 'viewport' && view) return view;
        if (settings.framing === 'india' || !pts.length) return settings.framing === 'india' ? INDIA : PENINSULA;
        const around = C.boundsOf(pts, 0.18, 1.2);
        if (settings.framing === 'points') return around;
        const join = (a, b) => ({ west: Math.min(a.west, b.west), east: Math.max(a.east, b.east), south: Math.min(a.south, b.south), north: Math.max(a.north, b.north) });
        const wide = join(PENINSULA, around);      // coasts: the peninsula, widened for localities outside it
        // Once the map is nearly national, show the whole country rather than cutting it off.
        return Math.max(wide.north - wide.south, wide.east - wide.west) > 16 ? join(INDIA, wide) : wide;
    }

    // ---------------------------------------------------------------- locator inset
    function insetGeometry(width) {
        const k = width / (C.mercX(INDIA.east) - C.mercX(INDIA.west)), ox = C.mercX(INDIA.west), oy = C.mercY(INDIA.north);
        return { w: width, h: (C.mercY(INDIA.south) - oy) * k, project: (lon, lat) => [(C.mercX(lon) - ox) * k, (C.mercY(lat) - oy) * k] };
    }
    const insetPaths = {};
    function insetSvg(x, y, width, layers, focus, id) {
        const g = insetGeometry(width), head = width * 0.085 + 2, r = { x0: -2, y0: -2, x1: g.w + 2, y1: g.h + 2 };
        const key = width + (layers.region ? 'r' : '') + (layers.country ? 'c' : '') + (layers.states ? 's' : '') + (layers.lanka ? 'l' : '');
        const tol = width / 450;
        const p = insetPaths[key] || (insetPaths[key] = ['region', 'lanka', 'country', 'states'].map(k => (layers[k] ? C.geoToPath(layers[k], g.project, r, tol) : '')));
        const a = g.project(focus.west, focus.north), b = g.project(focus.east, focus.south);
        const u = width / 100;
        return `<g id="${id}" transform="translate(${n2(x)} ${n2(y)})">
<clipPath id="${id}-clip"><rect width="${n2(g.w)}" height="${n2(g.h)}"/></clipPath>
<rect width="${n2(g.w)}" height="${n2(g.h + head)}" fill="#ffffff"/>
${text('INDIA', g.w / 2, head * 0.76, n2(6.6 * u), { bold: true, anchor: 'middle', spacing: 0.5 * u })}
<g transform="translate(0 ${n2(head)})"><g clip-path="url(#${id}-clip)">
<rect width="${n2(g.w)}" height="${n2(g.h)}" fill="#dfebf4"/>
<path d="${p[0]}" fill="#e6e3dc"/><path d="${p[1]}" fill="#e6e3dc" stroke="#999999" stroke-width="${0.25 * u}"/>
<path d="${p[2]}" fill="#fbf8ee" fill-rule="evenodd"/>
<path d="${p[3]}" fill="none" stroke="#b3aea2" stroke-width="${0.3 * u}" stroke-linejoin="round"/>
<path d="${p[2]}" fill="none" stroke="#111111" stroke-width="${0.6 * u}" stroke-linejoin="round"/>
<rect class="focus" x="${n2(a[0])}" y="${n2(a[1])}" width="${n2(b[0] - a[0])}" height="${n2(b[1] - a[1])}" fill="#dc2626" fill-opacity="0.18" stroke="#dc2626" stroke-width="${1.1 * u}"/>
</g><path d="M0 0H${n2(g.w)}" stroke="#222222" stroke-width="${0.6 * u}"/></g>
<rect width="${n2(g.w)}" height="${n2(g.h + head)}" fill="none" stroke="#222222" stroke-width="${0.9 * u}"/></g>`;
    }
    function insetSize(width) { const g = insetGeometry(width); return { w: width, h: g.h + width * 0.085 + 2 }; }

    // ---------------------------------------------------------------- layout
    function layout(settings, taxa, view) {
        const width = Number(settings.widthMm) * MM;
        const single = width < 300;
        const tick = single ? 5.5 : 7;
        const bounds = C.fitAspect(frameBounds(settings, taxa, view), 0.78, 1.45);
        const span = Math.max(bounds.east - bounds.west, bounds.north - bounds.south);
        const step = [0.1, 0.2, 0.5, 1, 2, 5, 10].find(s => span / s <= 7) || 10;
        const widest = textWidth(step < 1 ? '88.8°N' : '88°N', tick);
        const m = settings.grid ? { l: widest + 4, r: 3, t: 3, b: tick * 1.7 } : { l: 1, r: 1, t: 1, b: 1 };
        const W = width - m.l - m.r;
        const k = W / (C.mercX(bounds.east) - C.mercX(bounds.west));
        const H = (C.mercY(bounds.south) - C.mercY(bounds.north)) * k;
        const ox = C.mercX(bounds.west), oy = C.mercY(bounds.north);
        return {
            width, height: H + m.t + m.b, single, tick, step, bounds, k, map: { x: m.l, y: m.t, w: W, h: H },
            project: (lon, lat) => [m.l + (C.mercX(lon) - ox) * k, m.t + (C.mercY(lat) - oy) * k]
        };
    }

    /**
     * Returns { svg(rasterHref), layout }. Without a raster the map area stays transparent,
     * so the same overlay can be painted over a canvas for PNG.
     */
    function compose(settings, allTaxa, layers, view) {
        const taxa = allTaxa.filter(t => t.specimens.length);
        const L = layout(settings, taxa, view), M = L.map, size = SIZES[settings.labelSize] || SIZES.large;
        const small = L.single ? 0.8 : 1;
        const rect = { x0: M.x - 6, y0: M.y - 6, x1: M.x + M.w + 6, y1: M.y + M.h + 6 };
        const path = key => (layers[key] ? C.geoToPath(layers[key], L.project, rect, 0.12) : '');
        const country = path('country'), lanka = path('lanka'), region = path('region');
        const span = L.bounds.east - L.bounds.west;
        const out = [];

        if (settings.theme === 'minimal') {
            out.push(`<g id="land"><rect x="${n2(M.x)}" y="${n2(M.y)}" width="${n2(M.w)}" height="${n2(M.h)}" fill="#e6eff5"/><path d="${region}" fill="#efefec"/><path d="${lanka}" fill="#efefec"/><path d="${country}" fill="#ffffff"/></g>`);
        }
        if (settings.rivers) out.push(`<path id="rivers" d="${path('rivers')}" fill="none" stroke="#2f7fb5" stroke-width="${0.55 * small}" stroke-linejoin="round" stroke-linecap="round"/>`);
        if (settings.states) out.push(`<path id="state-boundaries" d="${path('states')}" fill="none" stroke="#4a4a4a" stroke-width="${0.45 * small}" stroke-linejoin="round"/>`);
        if (settings.lanka) out.push(`<path id="sri-lanka" d="${lanka}" fill="none" stroke="#555555" stroke-width="${0.5 * small}" stroke-linejoin="round"/>`);
        if (settings.country) out.push(`<path id="india-boundary" d="${country}" fill="none" stroke="#000000" stroke-width="${0.85 * small}" stroke-linejoin="round"/>`);

        // coordinate grid
        const ticks = [];
        if (settings.grid) {
            const step = L.step;
            const dp = step < 1 ? 1 : 0, lines = [];
            for (let v = Math.ceil(L.bounds.west / step) * step; v <= L.bounds.east; v += step) {
                const x = L.project(v, 0)[0];
                lines.push(`M${n2(x)} ${n2(M.y)}v${n2(M.h)}`);
                if (x > M.x + 8 && x < M.x + M.w - 8) ticks.push(text(C.formatDD(v, false, dp), x, M.y + M.h + L.tick * 1.25, L.tick, { anchor: 'middle' }));
            }
            for (let v = Math.ceil(L.bounds.south / step) * step; v <= L.bounds.north; v += step) {
                const y = L.project(0, v)[1];
                lines.push(`M${n2(M.x)} ${n2(y)}h${n2(M.w)}`);
                if (y > M.y + 5 && y < M.y + M.h - 3) ticks.push(text(C.formatDD(v, true, dp), M.x - 2.5, y + L.tick * 0.35, L.tick, { anchor: 'end' }));
            }
            out.push(`<path id="graticule" d="${lines.join('')}" fill="none" stroke="#444444" stroke-opacity="0.35" stroke-width="0.35"/>`);
        }

        // markers
        const pts = [];
        taxa.forEach(t => t.specimens.forEach(s => {
            const [x, y] = L.project(s.lon, s.lat);
            if (x >= M.x && x <= M.x + M.w && y >= M.y && y <= M.y + M.h) pts.push({ t, s, x, y });
        }));
        const total = taxa.reduce((a, t) => a + t.specimens.length, 0);
        const r = size.mark * small;
        const marks = pts.map(p => ({ x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r }));

        // furniture: each piece takes the best free corner
        const used = [], furniture = [];
        const pad = 6;
        const corners = { tl: [0, 0], tr: [1, 0], bl: [0, 1], br: [1, 1] };
        const land = new Path2D(country);
        const landShare = b => {      // prefer open sea to covering part of India
            let hit = 0;
            for (let i = 0; i < 36; i++) if (ruler.isPointInPath(land, b.x + b.w * ((i % 6) + 0.5) / 6, b.y + b.h * (Math.floor(i / 6) + 0.5) / 6)) hit++;
            return hit / 36;
        };
        const dock = (w, h, order) => {
            let best = null;
            order.forEach((c, rank) => {
                for (let off = 0; off < M.h * 0.6; off += 4) {
                    const [cx, cy] = corners[c];
                    const b = { x: cx ? M.x + M.w - w - pad : M.x + pad, y: cy ? M.y + M.h - h - pad - off : M.y + pad + off, w, h };
                    const grown = { x: b.x - 4, y: b.y - 4, w: w + 8, h: h + 8 };
                    let cost = rank * 12 + off * 0.4 + landShare(b) * 90;
                    used.forEach(u => { cost += C.overlap(grown, u) * 50; });
                    marks.forEach(m => { cost += C.overlap(grown, m) * 20; });
                    if (!best || cost < best.cost) best = { cost, b };
                }
            });
            used.push(best.b);
            return best.b;
        };
        if (settings.inset && span < 22 && layers.country) {
            const s = insetSize(L.single ? 62 : 108);
            const fixed = { 'inset-top-right': ['tr'], 'inset-top-left': ['tl'], 'inset-bottom-right': ['br'], 'inset-bottom-left': ['bl'] }[settings.insetPos];
            const b = dock(s.w, s.h, fixed || ['tr', 'tl', 'bl', 'br']);
            furniture.push(insetSvg(b.x, b.y, s.w, layers, L.bounds, 'locator-inset'));
        }
        const f = L.single ? 5.5 : 7;
        if (settings.scale) {
            const lat = (L.bounds.north + L.bounds.south) / 2;
            const ptPerKm = L.k / (40075.016686 * Math.cos(lat * Math.PI / 180));
            const km = C.niceStep(M.w * 0.26 / ptPerKm), w = km * ptPerKm;
            const note = L.bounds.north - L.bounds.south > 10 ? ` at ${C.formatDD(lat, true, 0)}` : '';
            const label = `${km} km${note}`, right = textWidth(label, f, 'bold') / 2;
            const boxW = w + f + Math.max(f, right + 2), b = dock(boxW, f * 2.7, ['bl', 'br', 'tl']);
            const x = b.x + f, y = b.y + f * 1.55;
            furniture.push(`<g id="scale-bar" data-km="${km}" data-width="${w}">${card(b)}` + [0, 1, 2, 3].map(i =>
                `<rect x="${n2(x + w * i / 4)}" y="${n2(y)}" width="${n2(w / 4)}" height="${n2(f * 0.5)}" fill="${i % 2 ? '#ffffff' : '#000000'}" stroke="#000000" stroke-width="0.4"/>`).join('') +
                text('0', x, y - f * 0.3, f, { bold: true, anchor: 'middle' }) + text(label, x + w, y - f * 0.3, f, { bold: true, anchor: 'middle' }) + '</g>');
            const c = dock(f * 2.2, f * 3.6, ['tl', 'bl', 'br']), nx = c.x + c.w / 2, ny = c.y + f * 1.2;
            furniture.push(`<g id="north-arrow">${card(c)}${text('N', nx, ny, f * 1.1, { bold: true, anchor: 'middle' })}` +
                `<path d="M${n2(nx)} ${n2(ny + f * 0.3)}l${n2(-f * 0.6)} ${n2(f * 1.8)}l${n2(f * 0.6)} ${n2(-f * 0.4)}z" fill="#000000" stroke="#000000" stroke-width="0.4"/>` +
                `<path d="M${n2(nx)} ${n2(ny + f * 0.3)}l${n2(f * 0.6)} ${n2(f * 1.8)}l${n2(-f * 0.6)} ${n2(-f * 0.4)}z" fill="#ffffff" stroke="#000000" stroke-width="0.4"/></g>`);
        }
        const maxElev = elevMax(settings, taxa, L.bounds);
        if (settings.elevBar && isRelief(settings.theme)) {
            const w = L.single ? 78 : 112, b = dock(w + f * 2.6, f * 4.4, ['br', 'bl', 'tl']), x = b.x + f * 1.3, y = b.y + f * 1.8;
            furniture.push(`<g id="elevation-bar">${card(b)}<linearGradient id="elev-ramp">` +
                R.PALETTES[settings.theme].stops.map(s => `<stop offset="${s[0]}" stop-color="${s[1]}"/>`).join('') + '</linearGradient>' +
                text('Elevation (m a.s.l.)', b.x + b.w / 2, b.y + f * 1.3, f, { bold: true, anchor: 'middle' }) +
                `<rect x="${n2(x)}" y="${n2(y)}" width="${w}" height="${f * 0.9}" fill="url(#elev-ramp)" stroke="#333333" stroke-width="0.4"/>` +
                elevTicks(maxElev).map(v => `<path d="M${n2(x + w * v / maxElev)} ${n2(y + f * 0.9)}v${f * 0.25}" stroke="#333333" stroke-width="0.4"/>` +
                    text(String(v), x + w * v / maxElev, y + f * 2.1, n2(f * 0.86), { anchor: 'middle' })).join('') + '</g>');
        }
        if (settings.legend && taxa.length) {
            const lh = f * 1.6, w = Math.max(...taxa.map(t => textWidth(t.name, f, 'italic'))) + f * 3.4;
            const b = dock(Math.min(w, M.w * 0.6), lh * taxa.length + f * 0.8, ['bl', 'tl', 'br', 'tr']);
            furniture.push(`<g id="legend">${card(b)}` + taxa.map((t, i) => {
                const y = b.y + f * 0.4 + lh * (i + 0.5);
                return `<path transform="translate(${n2(b.x + f * 1.2)} ${n2(y)})" d="${C.symbolPath(t.symbol, f * 0.5)}" fill="${t.color}" stroke="#000000" stroke-width="0.5"/>` +
                    text(t.name, b.x + f * 2.3, y + f * 0.35, f, { italic: true });
            }).join('') + '</g>');
        }

        // labels with leader lines
        const labelled = [];
        pts.forEach(p => {
            const lines = C.labelLines(p.t, p.s, settings);
            if (!lines.length) return;
            const fs = size.text * small, lh = fs * 1.22;
            const w = Math.max(...lines.map(l => textWidth(l.text, fs, l.isTaxon ? 'italic bold' : ''))) + fs * 0.9;
            labelled.push({ p, lines, fs, lh, x: p.x, y: p.y, w, h: lines.length * lh + fs * 0.55 });
        });
        const inner = { x: M.x, y: M.y, w: M.w, h: M.h };
        const spots = C.placeLabels(labelled, inner, r, used);
        const labels = labelled.map((l, i) => {
            const b = spots[i];
            const tx = Math.min(Math.max(l.x, b.x), b.x + b.w), ty = Math.min(Math.max(l.y, b.y), b.y + b.h);
            return `<g class="label"><path d="M${n2(l.x)} ${n2(l.y)}L${n2(tx)} ${n2(ty)}" stroke="#222222" stroke-width="0.6"/>${card(b)}` +
                l.lines.map((t, j) => text(t.text, b.x + l.fs * 0.45, b.y + l.fs * 1.1 + j * l.lh, l.fs, t.isTaxon ? { italic: true, bold: true, fill: l.p.t.color } : {})).join('') + '</g>';
        });

        // geographic names, only where they do not collide with anything
        const taken = used.concat(spots, marks), names = [];
        const tryName = (name, lat, lon, fs, o) => {
            const [x, y] = L.project(lon, lat), w = textWidth(name, fs, 'italic') + (o.spacing || 0) * name.length;
            const a = (o.rotate || 0) * Math.PI / 180, bw = Math.abs(w * Math.cos(a)) + fs, bh = Math.abs(w * Math.sin(a)) + fs * 1.2;
            const b = { x: x - bw / 2, y: y - bh / 2 - fs * 0.3, w: bw, h: bh };
            if (b.x < M.x + 2 || b.y < M.y + 2 || b.x + b.w > M.x + M.w - 2 || b.y + b.h > M.y + M.h - 2) return false;
            if (taken.some(t => C.overlap(b, t) > 0) || (o.sea && landShare(b) > 0)) return false;
            taken.push(b);
            names.push(text(name, x, y, fs, { italic: true, anchor: 'middle', halo: true, ...o }));
            return true;
        };
        if (settings.mountains) {
            SEAS.forEach(([name, at]) => at.some(([la, lo]) => tryName(name, la, lo, f * 1.05, { fill: '#2f6485', spacing: 0.6, sea: true })));
            RANGES.forEach(([name, la, lo, wide, narrow, rot]) => {
                if (span <= wide && span >= narrow) tryName(name, la, lo, f * 0.95, { fill: '#4a2c12', rotate: rot, spacing: name === name.toUpperCase() ? 0.8 : 0 });
            });
        }

        const markers = pts.map(p => `<path class="specimen" transform="translate(${n2(p.x)} ${n2(p.y)})" d="${C.symbolPath(p.t.symbol, r)}" fill="${p.t.color}" stroke="#000000" stroke-width="${0.8 * small}" stroke-linejoin="round"/>`);
        const title = `Distribution of ${C.joinList(taxa.map(t => t.name))}`;

        const svg = raster => `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n2(L.width / MM)}mm" height="${n2(L.height / MM)}mm" viewBox="0 0 ${n2(L.width)} ${n2(L.height)}">
<title>${X(title)}</title>
<clipPath id="map-clip"><rect x="${n2(M.x)}" y="${n2(M.y)}" width="${n2(M.w)}" height="${n2(M.h)}"/></clipPath>
${raster ? `<rect width="100%" height="100%" fill="#ffffff"/><image id="basemap" x="${n2(M.x)}" y="${n2(M.y)}" width="${n2(M.w)}" height="${n2(M.h)}" preserveAspectRatio="none" xlink:href="${raster}"/>` : ''}
<g id="map" clip-path="url(#map-clip)">
${out.join('\n')}
<g id="place-names">${names.join('')}</g>
<g id="labels">${labels.join('\n')}</g>
<g id="specimens">${markers.join('\n')}</g>
</g>
${furniture.join('\n')}
<rect x="${n2(M.x)}" y="${n2(M.y)}" width="${n2(M.w)}" height="${n2(M.h)}" fill="none" stroke="#000000" stroke-width="0.9"/>
<g id="coordinates">${ticks.join('')}</g>
</svg>`;
        return { svg, layout: L, maxElev, hidden: total - pts.length, landPaths: [region, lanka, country] };
    }

    async function basemapCanvas(fig, settings, basemaps, scale) {
        const M = fig.layout.map, w = Math.round(M.w * scale), h = Math.round(M.h * scale);
        if (settings.theme === 'minimal') return null;
        if (!isRelief(settings.theme)) return R.renderTiles(fig.layout.bounds, w, h, basemaps[settings.theme]);
        const relief = await R.renderRelief(fig.layout.bounds, w, h, settings.theme, fig.maxElev);
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cx = cv.getContext('2d');
        cx.fillStyle = R.PALETTES[settings.theme].sea;
        cx.fillRect(0, 0, w, h);
        cx.save();
        cx.setTransform(w / M.w, 0, 0, h / M.h, -M.x * w / M.w, -M.y * h / M.h);
        const clip = new Path2D();
        fig.landPaths.forEach(d => { if (d) clip.addPath(new Path2D(d)); });
        cx.clip(clip);
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(relief, M.x, M.y, M.w, M.h);
        cx.restore();
        return cv;
    }

    function drawSvg(cx, svg, w, h) {
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => { cx.drawImage(img, 0, 0, w, h); resolve(); };
            img.onerror = () => reject(new Error('The figure could not be drawn'));
            img.src = url;
        }).finally(() => URL.revokeObjectURL(url));
    }

    async function toCanvas(fig, settings, basemaps, dpi) {
        const scale = dpi / 72, L = fig.layout, cv = document.createElement('canvas');
        cv.width = Math.round(L.width * scale); cv.height = Math.round(L.height * scale);
        const cx = cv.getContext('2d');
        cx.fillStyle = '#ffffff';
        cx.fillRect(0, 0, cv.width, cv.height);
        const base = await basemapCanvas(fig, settings, basemaps, scale);
        if (base) cx.drawImage(base, L.map.x * scale, L.map.y * scale, L.map.w * scale, L.map.h * scale);
        // Fixed pixel size, so browsers do not rasterise small and then enlarge.
        const svg = fig.svg('').replace(/width="[\d.]+mm" height="[\d.]+mm"/, `width="${cv.width}" height="${cv.height}"`);
        await drawSvg(cx, svg, cv.width, cv.height);
        return cv;
    }

    async function toPng(fig, settings, basemaps, dpi) {
        const cv = await toCanvas(fig, settings, basemaps, dpi);
        const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
        if (!blob) throw new Error('This device cannot make an image that large. Choose 300 DPI or a smaller width');
        return new Blob([C.pngWithDpi(new Uint8Array(await blob.arrayBuffer()), dpi)], { type: 'image/png' });
    }

    async function toSvg(fig, settings, basemaps) {
        const base = await basemapCanvas(fig, settings, basemaps, 300 / 72);
        const blank = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
        return new Blob([fig.svg(base ? base.toDataURL('image/jpeg', 0.93) : blank)], { type: 'image/svg+xml' });
    }

    window.TaxonFigure = { compose, toCanvas, toPng, toSvg, insetSvg, insetSize, isRelief, elevMax, elevTicks, PENINSULA, INDIA, RANGES };
})();
