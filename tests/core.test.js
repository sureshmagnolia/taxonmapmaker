// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../assets/js/core.js');

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

test('DMS coordinates keep their seconds in every common notation', () => {
    const want = 11 + 46 / 60 + 31.1 / 3600;
    for (const s of [`11°46'31.1"N`, `11° 46' 31.1" N`, `11°46′31.1″N`, `11°46’31.1”N`, `11°46'31.1''N`,
        `N 11 46 31.1`, '11:46:31.1', '11 46 31.1 n', '11 deg 46 min 31.1 sec N']) {
        near(C.parseCoord(s, 'lat').value, want);
    }
    near(C.parseCoord(`78°12'33.5"E`, 'lon').value, 78 + 12 / 60 + 33.5 / 3600);
});

test('decimal degrees, decimal minutes, signs and hemispheres', () => {
    near(C.parseCoord('11.4100', 'lat').value, 11.41);
    near(C.parseCoord('76.7000°E', 'lon').value, 76.7);
    near(C.parseCoord(`11°04.075'N`, 'lat').value, 11 + 4.075 / 60);
    near(C.parseCoord(`11°46'31.1"S`, 'lat').value, -11.775306, 1e-5);
    near(C.parseCoord('-11 30 0', 'lat').value, -11.5);
    near(C.parseCoord('−11.5', 'lat').value, -11.5);
    assert.equal(C.parseCoord('0', 'lat').value, 0);
});

test('bad coordinates are errors, never a silent zero', () => {
    for (const s of ['', 'abc', '95', '11 75 0', '76.7E', '11.5 30', '11,41', '1 2 3 4', 'N11S']) {
        assert.ok(C.parseCoord(s, 'lat').error, `"${s}" should be rejected`);
    }
    assert.ok(C.parseCoord('11.4N', 'lon').error);
});

test('pasted pairs are split', () => {
    assert.deepEqual(C.splitPair('11.41, 76.7'), ['11.41', '76.7']);
    const p = C.splitPair(`11°46'31.1"N 78°12'33.5"E`);
    near(C.parseCoord(p[0], 'lat').value, 11.775306, 1e-5);
    near(C.parseCoord(p[1], 'lon').value, 78.209306, 1e-5);
    assert.equal(C.splitPair('11 46 31.1'), null);
});

test('DMS formatting carries instead of printing 60 seconds, and round-trips', () => {
    assert.equal(C.formatDMS(11.99999999, true), `12°00'00.0"N`);
    assert.equal(C.formatDMS(-0.5, false), `0°30'00.0"W`);
    for (let v = 0.0123; v < 90; v += 1.7717) near(C.parseCoord(C.formatDMS(v, true), 'lat').value, v, 2e-5);
});

test('CSV round-trips names with quotes, commas and line breaks', () => {
    const taxa = C.normaliseTaxa([{ name: 'Rosa "alba", L.', color: '#123456', symbol: 'cross',
        specimens: [{ label: 'Hill,\nnorth', lat: 11.41, lon: 76.7, alt: 0, status: 'Lectotype' }] }]);
    const r = C.parseSpecimenCsv(C.toCsv(taxa));
    assert.equal(r.errors.length, 0);
    assert.equal(r.taxa[0].name, 'Rosa "alba", L.');
    const s = r.taxa[0].specimens[0];
    assert.equal(s.label, 'Hill,\nnorth');
    assert.equal(s.status, 'Lectotype');
    assert.equal(s.alt, 0);
    near(s.lat, 11.41);
});

test('CSV import reads Darwin Core headings, semicolons and DMS, and reports bad rows', () => {
    const r = C.parseSpecimenCsv(`scientificName;decimalLatitude;decimalLongitude;typeStatus;minimumElevationInMeters
A a;11°46'31.1"N;78.2;holotype;1,515 m
A a;bad;78.2;;
B b;10;77;;`);
    assert.equal(r.count, 2);
    assert.equal(r.taxa.length, 2);
    assert.equal(r.taxa[0].specimens[0].status, 'Holotype');
    assert.equal(r.taxa[0].specimens[0].alt, 1515);
    assert.equal(r.taxa[1].specimens[0].alt, null);
    assert.match(r.errors[0], /^Row 3/);
    assert.match(C.parseSpecimenCsv('a,b\n1,2').errors[0], /Missing column/);
});

test('project data from files cannot inject markup', () => {
    const [t] = C.normaliseTaxa([{ name: '<img src=x onerror=alert(1)>', color: 'red" onload="x', symbol: 'evil',
        specimens: [{ lat: 'x', lon: 1 }, { lat: 10, lon: 77, status: '<b>' }] }]);
    assert.match(t.color, /^#[0-9a-f]{6}$/);
    assert.ok(C.SYMBOLS.includes(t.symbol));
    assert.equal(t.specimens.length, 1);
    assert.equal(t.specimens[0].status, 'Voucher');
    assert.ok(!/[<>"]/.test(C.escapeXml(t.name)));
});

test('labels skip unknown elevation but keep sea level', () => {
    const o = { showBadges: true, includeElevation: true, format: 'stacked' };
    const s = { label: 'x', lat: -1, lon: 77, status: 'Voucher' };
    assert.deepEqual(C.labelLines({ name: 'A' }, { ...s, alt: null }, o), []);
    assert.equal(C.labelLines({ name: 'A' }, { ...s, alt: 0 }, o)[0].text, '0 m');
    assert.match(C.labelLines({ name: 'A' }, s, { ...o, includeCoords: true })[0].text, /1\.0000°S/);
});

test('Mercator helpers invert, and fitAspect only ever grows the frame', () => {
    near(C.unmercY(C.mercY(23.4)), 23.4);
    near(C.unmercX(C.mercX(77.1)), 77.1);
    const b = { west: 74.6, east: 80.4, south: 9.9, north: 13.1 }, g = C.fitAspect(b, 0.75, 1.25);
    assert.ok(g.west <= b.west + 1e-9 && g.east >= b.east - 1e-9 && g.south <= b.south && g.north >= b.north);
    near((C.mercX(g.east) - C.mercX(g.west)) / (C.mercY(g.south) - C.mercY(g.north)), 1.25);
});

test('clipping keeps a covering polygon and drops a distant one', () => {
    const r = { x0: 0, y0: 0, x1: 10, y1: 10 };
    assert.equal(C.clipRing([[-5, -5], [15, -5], [15, 15], [-5, 15]], r).length, 4);
    assert.equal(C.clipRing([[20, 20], [30, 20], [30, 30]], r).length, 0);
});

test('labels do not overlap each other when there is room', () => {
    const items = [[100, 100], [108, 104], [112, 96], [95, 110]].map(([x, y]) => ({ x, y, w: 60, h: 20 }));
    const p = C.placeLabels(items, { x: 0, y: 0, w: 400, h: 300 }, 5, []);
    for (let i = 0; i < p.length; i++) for (let j = 0; j < i; j++) assert.equal(C.overlap(p[i], p[j]), 0);
});

test('scale bar steps are round and never too long', () => {
    assert.equal(C.niceStep(137), 100);
    assert.equal(C.niceStep(60), 50);
    assert.equal(C.niceStep(20), 20);
    assert.equal(C.niceStep(0.3), 0.2);
});

test('PNG resolution chunk is valid', () => {
    const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
    const out = Buffer.from(C.pngWithDpi(png, 300));
    assert.equal(out.toString('latin1', 37, 41), 'pHYs');
    assert.equal(out.readUInt32BE(41), 11811);
    assert.equal(out.readUInt32BE(50), require('node:zlib').crc32(out.subarray(37, 50)));
});

test('bundled map layers load and locate known places', () => {
    const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/geojson', f), 'utf8'));
    const states = load('india_states.geojson');
    const at = (lat, lon) => { const f = C.findFeature(states, lon, lat); return f && f.properties.st_nm; };
    assert.equal(states.features.length, 36);
    assert.equal(at(11.41, 76.70), 'Tamil Nadu');
    assert.equal(at(10.70, 76.74), 'Kerala');
    assert.equal(at(34.15, 77.58), 'Ladakh');
    assert.equal(at(12, 70), null);
    ['india_soi_boundary.geojson', 'sri_lanka.geojson', 'rivers_india.geojson'].forEach(f => assert.ok(load(f).features.length));
});
