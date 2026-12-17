/*
 * Elevation: reads open Terrarium tiles (Mapzen / AWS Terrain Tiles), so the colours on the map
 * and the elevation bar describe the same numbers.
 */
(function () {
    'use strict';
    const C = window.TaxonCore;
    const DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
    const MAX_Z = 12;
    const N = 256;

    // Stops are fractions of the palette's top elevation. shade = strength of hill shading.
    const PALETTES = {
        phytotaxa: { sea: '#d6e6f2', shade: 1, stops: [[0, '#8fc088'], [0.05, '#b5d79c'], [0.15, '#ecebb4'], [0.3, '#f2d08a'], [0.5, '#dc9f5d'], [0.72, '#b56d3f'], [1, '#6a3d20']] },
        nordic: { sea: '#eef1f3', shade: 0.9, stops: [[0, '#f5f5f5'], [0.3, '#dcdcdc'], [0.6, '#b4b4b4'], [1, '#707070']] },
        swiss: { sea: '#dbe8f0', shade: 1.6, stops: [[0, '#dfe9d6'], [0.2, '#eeedda'], [0.5, '#e6dccb'], [1, '#cbbfb2']] },
        coromandel: { sea: '#dfe9e8', shade: 1, stops: [[0, '#dfe3b4'], [0.12, '#f3e2ae'], [0.35, '#e5b57a'], [0.65, '#c27c50'], [1, '#7c4430']] }
    };

    const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const luts = {};
    function lut(name) {
        if (luts[name]) return luts[name];
        const st = PALETTES[name].stops, out = new Uint8Array(1024 * 3);
        for (let i = 0; i < 1024; i++) {
            const f = i / 1023;
            let k = 1;
            while (k < st.length - 1 && st[k][0] < f) k++;
            const a = st[k - 1], b = st[k], t = (f - a[0]) / (b[0] - a[0]), ca = rgb(a[1]), cb = rgb(b[1]);
            for (let c = 0; c < 3; c++) out[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * t;
        }
        return (luts[name] = out);
    }

    // ---- tiles
    const cache = new Map();
    function loadImage(url) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Map tile could not be loaded'));
            img.src = url;
        });
    }
    async function withRetry(fn) {
        try { return await fn(); } catch (e) {
            await new Promise(r => setTimeout(r, 600));
            return fn();
        }
    }
    function demTile(z, x, y) {
        const n = 2 ** z;
        x = ((x % n) + n) % n;
        const key = `${z}/${x}/${y}`;
        if (cache.has(key)) { const hit = cache.get(key); cache.delete(key); cache.set(key, hit); return hit; }
        const p = withRetry(() => loadImage(DEM_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y))).then(img => {
            const cv = document.createElement('canvas');
            cv.width = cv.height = N;
            const cx = cv.getContext('2d', { willReadFrequently: true });
            cx.drawImage(img, 0, 0);
            const d = cx.getImageData(0, 0, N, N).data, e = new Float32Array(N * N);
            for (let i = 0, j = 0; i < e.length; i++, j += 4) e[i] = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768;
            return e;
        });
        cache.set(key, p);
        p.catch(() => cache.delete(key));
        if (cache.size > 160) cache.delete(cache.keys().next().value);
        return p;
    }

    /** Elevation in metres at a point, from the finest tiles used here (about 40 m per pixel). */
    async function elevationAt(lat, lon) {
        const n = 2 ** MAX_Z, fx = C.mercX(lon) * n, fy = C.mercY(lat) * n;
        const e = await demTile(MAX_Z, Math.floor(fx), Math.floor(fy));
        return Math.round(e[Math.min(N - 1, Math.floor((fy % 1) * N)) * N + Math.min(N - 1, Math.floor((fx % 1) * N))]);
    }

    /**
     * Colour an elevation grid. metresPerPixel is a function of row.
     * landOnly: treat everything as land (the caller clips to a coastline), otherwise <= 0 m is sea.
     */
    function paint(elev, w, h, metresPerPixel, name, maxElev, landOnly) {
        const pal = PALETTES[name], table = lut(name), sea = rgb(pal.sea);
        const out = new ImageData(w, h), px = out.data;
        const lz = Math.SQRT1_2, lx = -0.5, ly = -0.5;      // light from the north-west, 45 degrees high
        for (let y = 0; y < h; y++) {
            const m = metresPerPixel(y);
            // Slopes flatten as pixels get coarser, so exaggerate more at small scales.
            const ex = Math.min(12, Math.max(1.2, 1.2 * Math.pow(m / 80, 0.62))) / m;
            const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
            for (let x = 0; x < w; x++) {
                const i = y * w + x, e = elev[i], o = i * 4;
                px[o + 3] = 255;
                if (!landOnly && e <= 0) { px[o] = sea[0]; px[o + 1] = sea[1]; px[o + 2] = sea[2]; continue; }
                const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
                const at = k => Math.max(0, elev[k]);       // ignore sea-floor slopes at the coast
                const dx = (at(y * w + x1) - at(y * w + x0)) / (x1 - x0) * ex;
                const dy = (at(y1 * w + x) - at(y0 * w + x)) / (y1 - y0) * ex;
                const lit = (lz - dx * lx - dy * ly) / Math.sqrt(1 + dx * dx + dy * dy);
                const s = 1 + (lit - lz) * (lit > lz ? 0.45 : 0.8) * pal.shade;
                const k = Math.round(Math.min(1, Math.max(0, e / maxElev)) * 1023) * 3;
                px[o] = table[k] * s; px[o + 1] = table[k + 1] * s; px[o + 2] = table[k + 2] * s;
            }
        }
        return out;
    }

    const metresPerPixel = (latAt, pxWorld) => y => 40075016.686 * Math.cos(latAt(y) * Math.PI / 180) / pxWorld;

    const ReliefLayer = window.L.GridLayer.extend({
        options: { palette: 'phytotaxa', maxElev: 2700, maxNativeZoom: MAX_Z, maxZoom: 16, attribution: 'Elevation: <a href="https://registry.opendata.aws/terrain-tiles/">Terrain Tiles</a> (SRTM, GMTED2010, ETOPO1)' },
        createTile(co, done) {
            const tile = document.createElement('canvas');
            tile.width = tile.height = N;
            const { palette, maxElev } = this.options;
            demTile(co.z, co.x, co.y).then(e => {
                const n = 2 ** co.z;
                const img = paint(e, N, N, metresPerPixel(y => C.unmercY((co.y + y / N) / n), n * N), palette, maxElev, false);
                tile.getContext('2d').putImageData(img, 0, 0);
                done(null, tile);
            }).catch(err => done(err, tile));
            return tile;
        }
    });

    /** Zoom whose tiles roughly match the wanted pixel size, kept to a sensible number of tiles. */
    function pickZoom(b, wpx, maxZ, maxTiles) {
        const dx = C.mercX(b.east) - C.mercX(b.west), dy = C.mercY(b.south) - C.mercY(b.north);
        let z = Math.min(maxZ, Math.max(0, Math.round(Math.log2(wpx / (dx * N)) + 0.2)));
        while (z > 0 && (Math.ceil(dx * 2 ** z) + 1) * (Math.ceil(dy * 2 ** z) + 1) > maxTiles) z--;
        return z;
    }
    function tileRange(b, z) {
        const n = 2 ** z, r = [];
        const x0 = Math.floor(C.mercX(b.west) * n), x1 = Math.floor(C.mercX(b.east) * n);
        const y0 = Math.max(0, Math.floor(C.mercY(b.north) * n)), y1 = Math.min(n - 1, Math.floor(C.mercY(b.south) * n));
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) r.push({ x, y });
        return { n, x0, y0, cols: x1 - x0 + 1, rows: y1 - y0 + 1, tiles: r };
    }

    /** Relief for a figure: all pixels are coloured as land; the caller clips to the coastline. */
    async function renderRelief(b, wpx, hpx, palette, maxElev) {
        const w = Math.min(2400, Math.round(wpx)), h = Math.round(hpx * w / wpx);
        const z = pickZoom(b, w, MAX_Z, 64), r = tileRange(b, z);
        const W = r.cols * N, H = r.rows * N, big = new Float32Array(W * H);
        await Promise.all(r.tiles.map(async t => {
            const e = await demTile(z, t.x, t.y), ox = (t.x - r.x0) * N, oy = (t.y - r.y0) * N;
            for (let y = 0; y < N; y++) big.set(e.subarray(y * N, y * N + N), (oy + y) * W + ox);
        }));
        const X0 = C.mercX(b.west), DX = C.mercX(b.east) - X0, Y0 = C.mercY(b.north), DY = C.mercY(b.south) - Y0;
        const grid = new Float32Array(w * h), world = r.n * N;
        for (let y = 0; y < h; y++) {
            const gy = Math.min(H - 1.001, Math.max(0, (Y0 + DY * (y + 0.5) / h) * world - r.y0 * N - 0.5)), iy = Math.floor(gy), fy = gy - iy;
            for (let x = 0; x < w; x++) {
                const gx = Math.min(W - 1.001, Math.max(0, (X0 + DX * (x + 0.5) / w) * world - r.x0 * N - 0.5)), ix = Math.floor(gx), fx = gx - ix;
                const k = iy * W + ix;
                grid[y * w + x] = (big[k] * (1 - fx) + big[k + 1] * fx) * (1 - fy) + (big[k + W] * (1 - fx) + big[k + W + 1] * fx) * fy;
            }
        }
        const img = paint(grid, w, h, metresPerPixel(y => C.unmercY(Y0 + DY * y / h), w / DX), palette, maxElev, true);
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').putImageData(img, 0, 0);
        return cv;
    }

    /** Ordinary web-map tiles for a figure, at their true positions. */
    async function renderTiles(b, wpx, hpx, layer) {
        const z = pickZoom(b, wpx * 0.7, layer.options.maxNativeZoom || layer.options.maxZoom, 64), r = tileRange(b, z);
        const cv = document.createElement('canvas');
        cv.width = Math.round(wpx); cv.height = Math.round(hpx);
        const cx = cv.getContext('2d'), s = cv.width / ((C.mercX(b.east) - C.mercX(b.west)) * r.n);
        const ox = C.mercX(b.west) * r.n, oy = C.mercY(b.north) * r.n;
        cx.imageSmoothingQuality = 'high';
        await Promise.all(r.tiles.map(async t => {
            const url = layer._url.replace('{z}', z).replace('{x}', ((t.x % r.n) + r.n) % r.n).replace('{y}', t.y);
            const img = await withRetry(() => loadImage(url));
            const x = Math.round((t.x - ox) * s), y = Math.round((t.y - oy) * s);
            cx.drawImage(img, x, y, Math.round((t.x + 1 - ox) * s) - x, Math.round((t.y + 1 - oy) * s) - y);
        }));
        return cv;
    }

    window.TaxonRelief = { PALETTES, ReliefLayer, elevationAt, renderRelief, renderTiles };
})();
