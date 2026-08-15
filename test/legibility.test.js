// Legibility evals for the board palette.
//
// A wargame is unplayable if you cannot find your own units, and "can you find
// your units" is measurable rather than a matter of taste. These tests encode
// it so a future palette change cannot quietly reintroduce the failure the
// current palette was built to fix.
//
// The failure being guarded against was real and shipped: under the previous
// palette a red unit on open ground measured contrast ratio 1.46, and to a
// protanope the perceptual difference was ΔE 3.3 — so red units were
// effectively invisible on about two thirds of the board. Blue on open ground
// was contrast 1.03: identical luminance, separated only by a hairline.
//
// Metrics, and why these ones:
//   · WCAG contrast ratio — a pure luminance measure. Good for "can I see that
//     something is there at all", blind to hue, so it cannot be the only test.
//   · CIEDE2000 ΔE — perceptual difference including hue and chroma. This is
//     the one that matters for small coloured marks. ΔE ~2.3 is the classic
//     just-noticeable difference for two large patches side by side; small
//     scattered dots that have to be FOUND need considerably more.
//   · Dichromat simulation (Viénot–Brettel–Mollon 1999) for protanopia and
//     deuteranopia, because red-vs-green on a green field is the single worst
//     case in colour vision and affects roughly 1 in 12 men.
//
// Run with:  node --test "test/*.test.js"

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TERRAIN_PALETTE, FACTION_COLOR, CANOPY,
  MARKER_CASING, MARKER_OUTLINE, SELECT_RING, SELECT_CASING,
} from '../js/palette.js';

/* ---------- colour maths ---------- */

const hexToRgb = (hex) => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};

/** sRGB 0-255 -> linear-light 0-1 */
const toLinear = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const relativeLuminance = ([r, g, b]) =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

function contrastRatio(hexA, hexB) {
  const a = relativeLuminance(hexToRgb(hexA));
  const b = relativeLuminance(hexToRgb(hexB));
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** sRGB -> CIE Lab (D65) */
function rgbToLab(rgb) {
  const [rl, gl, bl] = rgb.map(toLinear);
  // sRGB D65 matrix
  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000. Standard implementation; verified against the Sharma test vectors below. */
function deltaE2000(lab1, lab2) {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const rad = Math.PI / 180, deg = 180 / Math.PI;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h = (x, y) => { if (x === 0 && y === 0) return 0; const t = Math.atan2(y, x) * deg; return t >= 0 ? t : t + 360; };
  const h1p = h(a1p, b1), h2p = h(a2p, b2);

  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp;
  if (C1p * C2p === 0) dhp = 0;
  else if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
  else dhp = h2p - h1p > 180 ? h2p - h1p - 360 : h2p - h1p + 360;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);

  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hbp;
  if (C1p * C2p === 0) hbp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2;
  else hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;

  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad)
    + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;

  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

/**
 * Viénot, Brettel & Mollon (1999) dichromat simulation.
 * Projects the colour onto the plane of hues the given dichromat can still
 * distinguish, in LMS space.
 */
function simulateDichromacy(hex, type) {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  // linear RGB -> LMS (Hunt-Pointer-Estevez, D65-normalised)
  const L = 17.8824 * r + 43.5161 * g + 4.11935 * b;
  const M = 3.45565 * r + 27.1554 * g + 3.86714 * b;
  const S = 0.0299566 * r + 0.184309 * g + 1.46709 * b;

  let Lp, Mp, Sp;
  if (type === 'protan') {
    Lp = 2.02344 * M - 2.52581 * S; Mp = M; Sp = S;
  } else { // deutan
    Lp = L; Mp = 0.494207 * L + 1.24827 * S; Sp = S;
  }

  // LMS -> linear RGB
  const rr = 0.080944 * Lp - 0.130504 * Mp + 0.116721 * Sp;
  const gg = -0.0102485 * Lp + 0.0540194 * Mp - 0.113615 * Sp;
  const bb = -0.000365294 * Lp - 0.00412163 * Mp + 0.693513 * Sp;

  const toSrgb = (c) => {
    const v = Math.min(1, Math.max(0, c));
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(s * 255);
  };
  const [R, G, B] = [toSrgb(rr), toSrgb(gg), toSrgb(bb)];
  return `#${[R, G, B].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const dE = (a, b) => deltaE2000(rgbToLab(hexToRgb(a)), rgbToLab(hexToRgb(b)));
const dEUnder = (a, b, type) => dE(simulateDichromacy(a, type), simulateDichromacy(b, type));

/* ---------- thresholds, stated once with their reasoning ---------- */

// A unit is a cluster of small dots that has to be FOUND on a textured ground,
// not two large patches compared side by side. The classic JND of ~2.3 is far
// too permissive for that; 11 is the level at which the audit found scattered
// marks reliably locatable.
const MIN_UNIT_DELTA_E = 11;
// Enough luminance separation that the shape is visible even ignoring hue.
const MIN_UNIT_CONTRAST = 2.5;
// The two armies must never be confusable with each other. This is the one
// failure that would make the game literally unplayable.
const MIN_FACTION_DELTA_E = 20;

// Terrain a unit can actually be standing on. FIELD is excluded: no board
// layout uses it (see palette.js).
const LIVE_TERRAIN = ['OPEN', 'HILL', 'PLOUGHED_FIELD', 'WOODS', 'BUILDING', 'ROAD'];

/* ---------- the maths itself is tested first ---------- */

test('the colour maths is correct (Sharma CIEDE2000 reference vectors)', () => {
  // From Sharma, Wu & Dalal (2005), the standard CIEDE2000 test data.
  const cases = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
    [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
    [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
    [[50, -1.1848, -84.8006], [50, 0, -82.7485], 1.0],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    // The near-opposite-hue case, which is where a naive implementation that
    // mishandles the hue-difference wraparound diverges most.
    [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[63.0109, -31.0961, -5.8663], [62.8187, -29.7946, -4.0864], 1.2630],
  ];
  for (const [a, b, expected] of cases) {
    assert.ok(Math.abs(deltaE2000(a, b) - expected) < 0.001,
      `ΔE2000 ${JSON.stringify(a)} vs ${JSON.stringify(b)}: got ${deltaE2000(a, b).toFixed(4)}, expected ${expected}`);
  }
});

test('WCAG contrast maths matches known values', () => {
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.01);
  assert.ok(Math.abs(contrastRatio('#ffffff', '#ffffff') - 1) < 0.001);
});

/* ---------- the actual evals ---------- */

test('every unit is findable on every terrain it can stand on', () => {
  const failures = [];
  for (const [faction, unitColour] of Object.entries(FACTION_COLOR)) {
    for (const key of LIVE_TERRAIN) {
      const ground = TERRAIN_PALETTE[key];
      const cr = contrastRatio(unitColour, ground);
      const d = dE(unitColour, ground);
      if (cr < MIN_UNIT_CONTRAST) failures.push(`${faction} on ${key}: contrast ${cr.toFixed(2)} < ${MIN_UNIT_CONTRAST}`);
      if (d < MIN_UNIT_DELTA_E) failures.push(`${faction} on ${key}: ΔE ${d.toFixed(1)} < ${MIN_UNIT_DELTA_E}`);
    }
  }
  assert.deepEqual(failures, [], `unit/terrain legibility failures:\n  ${failures.join('\n  ')}`);
});

test('units stay findable with red-green colour vision deficiency', () => {
  // This is the eval that would have caught the old palette. Red units on open
  // ground measured ΔE 3.3 to a protanope — present, but not locatable.
  const failures = [];
  for (const type of ['protan', 'deutan']) {
    for (const [faction, unitColour] of Object.entries(FACTION_COLOR)) {
      for (const key of LIVE_TERRAIN) {
        const d = dEUnder(unitColour, TERRAIN_PALETTE[key], type);
        if (d < MIN_UNIT_DELTA_E) {
          failures.push(`${type}: ${faction} on ${key}: ΔE ${d.toFixed(1)} < ${MIN_UNIT_DELTA_E}`);
        }
      }
    }
  }
  assert.deepEqual(failures, [], `colour-vision-deficient legibility failures:\n  ${failures.join('\n  ')}`);
});

test('the two armies can never be confused with each other', () => {
  const { red, blue } = FACTION_COLOR;
  for (const [label, d] of [
    ['normal vision', dE(red, blue)],
    ['protanopia', dEUnder(red, blue, 'protan')],
    ['deuteranopia', dEUnder(red, blue, 'deutan')],
  ]) {
    assert.ok(d >= MIN_FACTION_DELTA_E, `red vs blue under ${label}: ΔE ${d.toFixed(1)} < ${MIN_FACTION_DELTA_E}`);
  }
});

test('no terrain is more saturated than the units standing on it', () => {
  // Chroma is the strongest attention cue on the board, so it is reserved for
  // the pieces. The old ploughed field broke this — chroma 48.5 against the red
  // faction's 45 — which is why farmland pulled the eye instead of the army.
  const chroma = (hex) => { const [, a, b] = rgbToLab(hexToRgb(hex)); return Math.hypot(a, b); };
  const loudestUnit = Math.max(...Object.values(FACTION_COLOR).map(chroma));
  for (const key of LIVE_TERRAIN) {
    const c = chroma(TERRAIN_PALETTE[key]);
    assert.ok(c < loudestUnit,
      `${key} chroma ${c.toFixed(1)} >= loudest unit chroma ${loudestUnit.toFixed(1)} — terrain is shouting over the pieces`);
  }
});

test('terrain types are distinguishable from each other in normal vision', () => {
  // Deliberately a lower bar than the unit threshold: terrain also carries a
  // shape cue (contour, furrows, canopies, cottages), and pushing terrain
  // further apart in colour would eat the lightness budget the units need.
  const MIN_TERRAIN_DELTA_E = 5;
  const failures = [];
  for (let i = 0; i < LIVE_TERRAIN.length; i++) {
    for (let j = i + 1; j < LIVE_TERRAIN.length; j++) {
      const [a, b] = [LIVE_TERRAIN[i], LIVE_TERRAIN[j]];
      const d = dE(TERRAIN_PALETTE[a], TERRAIN_PALETTE[b]);
      if (d < MIN_TERRAIN_DELTA_E) failures.push(`${a} vs ${b}: ΔE ${d.toFixed(1)}`);
    }
  }
  assert.deepEqual(failures, [], `terrain pairs too close:\n  ${failures.join('\n  ')}`);
});

/* ---------- what is actually DRAWN, not just what the palette says ----------

   The first version of these evals measured units against terrain fills, and
   passed while the board was unreadable in two places: the tree canopies drawn
   inside a woods cell are far darker than the WOODS fill, and the selection
   ring was still a pale colour left over from the dark board. Measuring the
   palette is not the same as measuring the board. These cover the difference. */

/** Composite `fg` at `alpha` over `bg` — for marks that are drawn translucent. */
function over(fgHex, alpha, bgHex) {
  const [fr, fg_, fb] = hexToRgb(fgHex);
  const [br, bg_, bb] = hexToRgb(bgHex);
  const mix = (f, b) => Math.round(f * alpha + b * (1 - alpha));
  const [r, g, b] = [mix(fr, br), mix(fg_, bg_), mix(fb, bb)];
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const rgbaParts = (s) => {
  const m = /rgba?\(([^)]+)\)/.exec(s);
  if (!m) return { hex: s, alpha: 1 };
  const [r, g, b, a = '1'] = m[1].split(',').map((v) => v.trim());
  const hx = `#${[r, g, b].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
  return { hex: hx, alpha: Number(a) };
};

test('a unit stays visible on the tree canopies drawn inside a woods cell', () => {
  // The killer case. A unit in woods does NOT stand on TERRAIN_PALETTE.WOODS —
  // it stands on canopy discs drawn over it. Measured before the marker casing
  // existed, a red unit on one canopy shade was 1.01:1: invisible.
  const casing = rgbaParts(MARKER_CASING);
  const failures = [];
  for (const canopy of CANOPY) {
    // The pale casing is what the eye actually finds against a dark canopy.
    const effective = over(casing.hex, casing.alpha, canopy);
    const cr = contrastRatio(effective, canopy);
    if (cr < MIN_UNIT_CONTRAST) {
      failures.push(`marker casing on canopy ${canopy}: contrast ${cr.toFixed(2)} < ${MIN_UNIT_CONTRAST}`);
    }
  }
  assert.deepEqual(failures, [], `a unit would be lost in the woods:\n  ${failures.join('\n  ')}`);
});

test('the marker casing and outline between them separate a unit from ANY surface', () => {
  // The casing handles dark grounds, the outline handles pale ones. Every
  // surface the board can draw under a unit must be covered by at least one.
  const casing = rgbaParts(MARKER_CASING);
  const outline = rgbaParts(MARKER_OUTLINE);
  const surfaces = [...Object.values(TERRAIN_PALETTE), ...CANOPY];
  const failures = [];
  for (const bg of surfaces) {
    const c = contrastRatio(over(casing.hex, casing.alpha, bg), bg);
    const o = contrastRatio(over(outline.hex, outline.alpha, bg), bg);
    if (Math.max(c, o) < MIN_UNIT_CONTRAST) {
      failures.push(`${bg}: casing ${c.toFixed(2)}, outline ${o.toFixed(2)} — neither reaches ${MIN_UNIT_CONTRAST}`);
    }
  }
  assert.deepEqual(failures, [], `surfaces where a unit's edge disappears:\n  ${failures.join('\n  ')}`);
});

test('the selection ring is visible on every terrain AND against both factions', () => {
  // Selection is the only feedback that a tap registered. The previous single
  // pale ring measured 1.32:1 on a road square — a player could not tell
  // whether their tap had done anything.
  const failures = [];
  for (const [key, ground] of Object.entries(TERRAIN_PALETTE)) {
    const cr = contrastRatio(SELECT_CASING, ground);
    if (cr < 3) failures.push(`selection casing on ${key}: ${cr.toFixed(2)} < 3`);
  }
  for (const [faction, unit] of Object.entries(FACTION_COLOR)) {
    const cr = contrastRatio(SELECT_RING, unit);
    if (cr < 3) failures.push(`selection ring against ${faction} unit: ${cr.toFixed(2)} < 3`);
  }
  assert.deepEqual(failures, [], `selection would be unreadable:\n  ${failures.join('\n  ')}`);
});

test('terrain pairs that rely on glyphs alone are the known, documented set', () => {
  // Four pairs collapse under deuteranopia and are separated only by their
  // drawn shapes. That is an accepted, deliberate dependency — the lightness
  // budget is fully spent keeping units legible, so terrain cannot also be
  // separated by lightness — but it must stay a KNOWN set. If this list grows,
  // a terrain type has lost its safety margin and some glyph has silently
  // become load-bearing without anyone deciding that.
  //
  // Each pair here is covered by an unmistakably different shape:
  //   OPEN|HILL      — hills draw a contour and double-peak chevrons, open is bare
  //   HILL|WOODS     — contour+chevrons vs canopy circles
  //   HILL|BUILDING  — contour+chevrons vs cottages with light walls
  //   WOODS|BUILDING — canopy circles vs cottages
  const collapsing = [];
  for (let i = 0; i < LIVE_TERRAIN.length; i++) {
    for (let j = i + 1; j < LIVE_TERRAIN.length; j++) {
      const [a, b] = [LIVE_TERRAIN[i], LIVE_TERRAIN[j]];
      if (dEUnder(TERRAIN_PALETTE[a], TERRAIN_PALETTE[b], 'deutan') < 5) collapsing.push(`${a}|${b}`);
    }
  }
  assert.deepEqual(
    collapsing.sort(),
    ['HILL|BUILDING', 'HILL|WOODS', 'OPEN|HILL', 'WOODS|BUILDING'].sort(),
    'the set of terrain pairs relying purely on glyph shape has changed'
  );
});
