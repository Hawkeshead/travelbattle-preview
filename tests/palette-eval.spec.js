// Legibility evals for the terrain palette and the faction colours.
//
// A palette is a design decision, but "you can tell these two squares apart"
// is a measurable property, and it is the property the game actually depends
// on. These tests turn it into a regression check.
//
// WHY CIEDE2000 AND NOT WCAG CONTRAST
// ----------------------------------
// The obvious reflex is WCAG 2.x contrast ratio. It is the wrong tool here and
// adopting it would produce a test nobody can pass. WCAG contrast is a pure
// RELATIVE-LUMINANCE ratio: it is blind to hue. This map is deliberately built
// from near-equal-luminance, hue-differentiated earth tones. Measured against
// the palette as it stands:
//
//     red   on OPEN            1.51:1
//     blue  on OPEN            1.03:1   <- essentially zero luminance contrast
//     red   on BUILDING        1.08:1
//     blue  on PLOUGHED_FIELD  3.58:1   <- the only pair above 3:1
//
// A WCAG 3:1 gate (SC 1.4.11, non-text contrast) fails 13 of 14 faction/terrain
// combinations on a game that is perfectly readable. A test that red on arrival
// gets deleted in a week. APCA has the same problem and worse: it is a
// text-on-background readability model with polarity, not a "are these two
// large filled areas distinguishable" model.
//
// CIEDE2000 (CIE Lab, ISO/CIE 11664-6) is the right metric: perceptual, and
// hue-sensitive, so it credits exactly the separation this palette is built on.
// Reference points on the scale:
//     dE < 1.0    imperceptible
//     dE ~ 2.3    "just noticeable difference" for adjacent large patches
//     dE > 5      comfortably distinguishable side by side
//     dE > 10     distinguishable from memory, across the board, at a glance
//
// THRESHOLDS are set below today's measured minimums with headroom, so the
// tests pass on the current palette and fail on a genuine collapse rather than
// on any change at all. Each one records what it measures today.
//
// COLOUR VISION DEFICIENCY is simulated with the Machado, Oliveira & Fernandes
// (2009) matrices at severity 1.0 — the same model Chrome DevTools uses. Around
// 8% of men have a red-green deficiency, and this is a game about telling red
// units from blue ones on brown-green ground.
//
// Run with:  npx playwright test palette-eval

import { test, expect } from '@playwright/test';

/* ---------------------------------------------------------------
   Colour maths. Self-contained on purpose: no dependency to add,
   and the numbers stay auditable next to the thresholds they gate.
--------------------------------------------------------------- */

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const srgbToLinear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const linearToSrgb = (c) => {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
};

function rgbToLab([r, g, b]) {
  const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
  // sRGB -> XYZ (D65), normalised by the D65 white point.
  let X = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
  let Y = (R * 0.2126729 + G * 0.7151522 + B * 0.0721750);
  let Z = (R * 0.0193339 + G * 0.1191920 + B * 0.9503041) / 1.08883;
  const f = (t) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29);
  X = f(X); Y = f(Y); Z = f(Z);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

/** CIEDE2000 colour difference. Sharma, Wu & Dalal (2005) formulation, kL=kC=kH=1. */
function deltaE2000(lab1, lab2) {
  const [L1, a1, b1] = lab1, [L2, a2, b2] = lab2;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const hue = (x, y) => { if (x === 0 && y === 0) return 0; const d = (Math.atan2(y, x) * 180) / Math.PI; return d < 0 ? d + 360 : d; };
  const h1p = hue(a1p, b1), h2p = hue(a2p, b2);
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) { dhp = h2p - h1p; if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360; }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * Math.PI) / 360);
  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hbp;
  if (C1p * C2p === 0) hbp = h1p + h2p;
  else { hbp = (h1p + h2p) / 2; if (Math.abs(h1p - h2p) > 180) hbp += h1p + h2p < 360 ? 180 : -180; }
  const T = 1 - 0.17 * Math.cos(((hbp - 30) * Math.PI) / 180)
    + 0.24 * Math.cos((2 * hbp * Math.PI) / 180)
    + 0.32 * Math.cos(((3 * hbp + 6) * Math.PI) / 180)
    - 0.20 * Math.cos(((4 * hbp - 63) * Math.PI) / 180);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin((2 * dTheta * Math.PI) / 180) * Rc;
  return Math.sqrt(
    (dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh)
  );
}

const dE = (h1, h2) => deltaE2000(rgbToLab(hexToRgb(h1)), rgbToLab(hexToRgb(h2)));

/** Machado, Oliveira & Fernandes (2009), severity 1.0, applied in linear RGB. */
const CVD_MATRIX = {
  protanopia:   [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881],
  tritanopia:   [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.303900],
};

function simulateCvd(hex, kind) {
  if (kind === 'normal') return hex;
  const m = CVD_MATRIX[kind];
  const [r, g, b] = hexToRgb(hex).map(srgbToLinear);
  return '#' + [
    m[0] * r + m[1] * g + m[2] * b,
    m[3] * r + m[4] * g + m[5] * b,
    m[6] * r + m[7] * g + m[8] * b,
  ].map(linearToSrgb).map((v) => v.toString(16).padStart(2, '0')).join('');
}

const VISIONS = ['normal', 'protanopia', 'deuteranopia', 'tritanopia'];

/* ---------------------------------------------------------------
   Read the palette out of the running game.
   terrainColor() is the single source of truth for terrain fills and
   SIDE_COLOR for the units, so the eval always measures what actually
   ships rather than a copy that can drift.
--------------------------------------------------------------- */
async function readPalette(page) {
  await page.goto('/');
  return page.evaluate(async () => {
    const rb = await import('/js/render-board.js');
    const dc = await import('/js/data-core.js');
    const keys = Object.keys(dc.TERRAIN);
    return {
      terrain: Object.fromEntries(keys.map((k) => [k, rb.terrainColor(k)])),
      side: { ...dc.SIDE_COLOR },
      sideDim: { ...dc.SIDE_COLOR_DIM },
    };
  });
}

/** Every unordered pair, with its dE under a given vision model. */
function pairs(colours, vision) {
  const keys = Object.keys(colours);
  const out = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      out.push({
        a: keys[i], b: keys[j],
        dE: dE(simulateCvd(colours[keys[i]], vision), simulateCvd(colours[keys[j]], vision)),
      });
    }
  }
  return out.sort((p, q) => p.dE - q.dE);
}

const fmt = (list, n = 5) => list.slice(0, n).map((p) => `${p.a}/${p.b}=${p.dE.toFixed(2)}`).join('  ');

/* -------------------------------------------------------------------------
   Sample the rendered appearance of each terrain.

   Painted on a SYNTHETIC board — one uniform terrain per row, cycling through
   all seven types including FIELD, which appears zero times on either shipped
   board and is exercised by nothing else in the whole suite.

   This matters because some terrains are NOT differentiated by their fill.
   Woods is filled pale sage and then covered with dark canopy clusters; Hill
   is filled and then traced with a rocky contour. Judging those two on fill
   alone is judging something the player never sees.
------------------------------------------------------------------------- */
async function sampleRenderedTerrain(page) {
  await page.goto('/');
  return page.evaluate(async () => {
    const rb = await import('/js/render-board.js');
    const dc = await import('/js/data-core.js');
    const keys = Object.keys(dc.TERRAIN);

    dc.state.terrain = Array.from({ length: dc.ROWS }, (_, y) =>
      Array.from({ length: dc.COLS }, () => keys[y % keys.length]));
    dc.state.excludedRoadEdges = new Set();
    dc.state.units = [];
    dc.state.craters = [];
    rb.draw();

    const c = document.getElementById('board');
    const g = c.getContext('2d');
    const cw = c.width / dc.COLS, ch = c.height / dc.ROWS;
    const out = {};
    for (let y = 0; y < keys.length && y < dc.ROWS; y++) {
      const chan = [[], [], []];
      // Middle columns only — the vignette is strongest at the board edges.
      for (let x = 6; x < 14; x++) {
        const d = g.getImageData(
          Math.round(x * cw + cw * 0.35), Math.round(y * ch + ch * 0.35),
          Math.max(1, Math.round(cw * 0.3)), Math.max(1, Math.round(ch * 0.3))
        ).data;
        for (let i = 0; i < d.length; i += 4) { chan[0].push(d[i]); chan[1].push(d[i + 1]); chan[2].push(d[i + 2]); }
      }
      const median = chan.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
      out[keys[y]] = { nominal: rb.terrainColor(keys[y]), sampled: median };
    }
    return out;
  });
}

const rgbDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/* =========================================================================
   1. EVERY TERRAIN IS DISTINGUISHABLE FROM EVERY OTHER TERRAIN
   The rules hang off terrain: Woods and Buildings block line of sight and
   restrict who may enter, Ploughed Field slows artillery, Hill grants
   elevation. A player who cannot tell two terrains apart cannot plan.
========================================================================= */
test('every terrain colour is distinguishable from every other terrain colour', async ({ page }) => {
  const { terrain } = await readPalette(page);
  const THRESHOLD = 5.0; // Today's tightest pair: OPEN/FIELD at 6.73.
  const measured = pairs(terrain, 'normal');
  console.log('terrain pairs, closest first:', fmt(measured, 6));
  expect(
    measured.filter((p) => p.dE < THRESHOLD),
    `terrain pairs below dE ${THRESHOLD}. Closest today: ${fmt(measured, 3)}`
  ).toEqual([]);
});

/* =========================================================================
   2. ...AND STILL DISTINGUISHABLE WITH A COLOUR VISION DEFICIENCY

   Red-green deficiency collapses exactly the axis an earth-tone palette
   separates along, so this is where a palette change most easily breaks
   somebody's game without anyone noticing.

   DECORATED_PAIRS below are exempt from the fill comparison because the
   renderer separates them with drawn detail rather than colour. That is a
   legitimate design choice, not a free pass: test 3 asserts each exempt pair
   really is far apart once rendered, so the exemption cannot be used to wave
   through a pair that is genuinely indistinguishable.
========================================================================= */
// There are two different reasons a pair may be excused, and they need
// different follow-up checks. Conflating them let a pair pass test 3 for years
// on the strength of a deployment tint that happened to push two fills apart.
//
//   'decorated'   — the renderer separates them with drawn detail. That claim
//                   IS checkable, and test 3 checks it: the pair must be plainly
//                   different once actually rendered.
//   'unreachable' — the pair cannot occur in play at all. Demanding rendered
//                   separation of a terrain no board contains measures nothing;
//                   what matters is that it STAYS unreachable, which test 3b
//                   asserts against the shipped board data instead.
const DECORATED_PAIRS = [
  // Woods is overpainted with dark canopy clusters and Hill is traced with a
  // rocky contour, so their fills are allowed to be close.
  // Palette dE under deuteranopia today: 0.79.
  { a: 'WOODS', b: 'HILL', reason: 'canopy clusters vs rocky contour', kind: 'decorated' },
  // FIELD is defined in the terrain table but no board layout uses it.
  // Palette dE under protanopia today: 1.41.
  { a: 'FIELD', b: 'PLOUGHED_FIELD', reason: 'FIELD is unreachable on every shipped board', kind: 'unreachable' },
];

const isDecorated = (p) =>
  DECORATED_PAIRS.some((d) => (d.a === p.a && d.b === p.b) || (d.a === p.b && d.b === p.a));

for (const vision of ['protanopia', 'deuteranopia', 'tritanopia']) {
  test(`terrain colours stay distinguishable under simulated ${vision}`, async ({ page }) => {
    const { terrain } = await readPalette(page);
    // Just above the ~2.3 just-noticeable difference. A deficiency costs
    // separation by definition, so demanding parity with normal vision would
    // ban the whole earth-tone palette family. Today's tightest non-exempt
    // values: 3.48 (protanopia), 3.87 (deuteranopia), 2.99 (tritanopia).
    const THRESHOLD = 2.5;
    const measured = pairs(terrain, vision);
    console.log(`${vision} terrain pairs, closest first:`, fmt(measured, 6));
    expect(
      measured.filter((p) => p.dE < THRESHOLD && !isDecorated(p)),
      `terrain pairs below dE ${THRESHOLD} under ${vision} that are NOT separated by drawn ` +
      `detail. Closest overall: ${fmt(measured, 3)}`
    ).toEqual([]);
  });
}

/* =========================================================================
   3. THE DECORATION EXEMPTION IS EARNED, NOT ASSUMED
   Every pair excused in test 2 must be plainly different once actually drawn.
   If a palette change removes the canopies or the contour, this fails.
========================================================================= */
test('terrain pairs excused on grounds of decoration really are separated once drawn', async ({ page }) => {
  const rendered = await sampleRenderedTerrain(page);
  for (const pair of DECORATED_PAIRS.filter((p) => p.kind === 'decorated')) {
    const a = rendered[pair.a], b = rendered[pair.b];
    if (!a || !b) continue; // terrain type removed from the game
    const separation = rgbDistance(a.sampled, b.sampled);
    console.log(`  ${pair.a}/${pair.b} rendered separation: ${separation.toFixed(1)} (${pair.reason})`);
    expect(
      separation,
      `${pair.a} and ${pair.b} are excused from the colour check because of "${pair.reason}", ` +
      'but they now look the same once drawn. Either restore the decoration or move the fills apart.'
    ).toBeGreaterThan(40);
  }
});

test('terrain pairs excused as unreachable really are absent from every board', async ({ page }) => {
  // The other half of the exemption. A pair waved through because it "cannot be
  // seen in play" is only safe for as long as that stays true — the moment a
  // board layout uses the terrain, the collision becomes real and this fails.
  await page.goto('/'); // needed for a base URL — a relative fetch on about:blank has nothing to resolve against
  const layouts = await page.evaluate(async () => {
    const res = await fetch('data/terrain-layouts.json');
    return res.json();
  });
  const used = new Set();
  for (const grid of [layouts.boardATerrain, layouts.boardBTerrain]) {
    for (const row of grid) for (const cell of row) used.add(cell);
  }
  for (const pair of DECORATED_PAIRS.filter((p) => p.kind === 'unreachable')) {
    // Whichever of the two is the unreachable one must still be unreachable.
    const offenders = [pair.a, pair.b].filter((t) => used.has(t) && t === 'FIELD');
    expect(
      offenders,
      `${offenders.join(', ')} now appears on a shipped board, so "${pair.reason}" no longer ` +
      `holds and the ${pair.a}/${pair.b} collision is real. Give it a distinct fill or a glyph.`
    ).toEqual([]);
  }
});

/* =========================================================================
   4. UNITS STAND OUT FROM THE GROUND THEY STAND ON
   Both factions may occupy any terrain except where restrictTo excludes them,
   so every faction/terrain combination has to read. This is the invariant most
   at risk from a terrain palette change: the unit colours do not move, but the
   ground underneath them does.
========================================================================= */
test('both faction colours stand out from every terrain they can occupy', async ({ page }) => {
  const { terrain, side } = await readPalette(page);
  const THRESHOLD = 12.0; // Today's worst: red on BUILDING at 33.57.
  const all = [];
  for (const [s, sc] of Object.entries(side)) {
    for (const [t, tc] of Object.entries(terrain)) all.push({ a: s, b: t, dE: dE(sc, tc) });
  }
  all.sort((p, q) => p.dE - q.dE);
  console.log('faction on terrain, closest first:', fmt(all, 5));
  expect(
    all.filter((p) => p.dE < THRESHOLD),
    `faction/terrain pairs below dE ${THRESHOLD}. Closest: ${fmt(all, 3)}`
  ).toEqual([]);
});

/* =========================================================================
   5. ...AND WITH A COLOUR VISION DEFICIENCY
   No allow-list. The palette as it stands clears this comfortably, and it
   should stay that way.
========================================================================= */
for (const vision of ['protanopia', 'deuteranopia', 'tritanopia']) {
  test(`faction colours stay visible on every terrain under simulated ${vision}`, async ({ page }) => {
    const { terrain, side } = await readPalette(page);
    const THRESHOLD = 12.0; // Today's worst across all three: 29.24.
    const all = [];
    for (const [s, sc] of Object.entries(side)) {
      for (const [t, tc] of Object.entries(terrain)) {
        all.push({ a: s, b: t, dE: dE(simulateCvd(sc, vision), simulateCvd(tc, vision)) });
      }
    }
    all.sort((p, q) => p.dE - q.dE);
    console.log(`${vision} faction-on-terrain, closest first:`, fmt(all, 5));
    expect(
      all.filter((p) => p.dE < THRESHOLD),
      `faction/terrain pairs below dE ${THRESHOLD} under ${vision}. Closest: ${fmt(all, 3)}`
    ).toEqual([]);
  });
}

/* =========================================================================
   6. THE TWO ARMIES NEVER LOOK LIKE EACH OTHER
   The one distinction the game cannot function without.
========================================================================= */
test('Britain and France stay distinguishable from each other under every vision model', async ({ page }) => {
  const { side } = await readPalette(page);
  const THRESHOLD = 20.0; // Today's worst: 33.57 under protanopia.
  for (const vision of VISIONS) {
    const d = dE(simulateCvd(side.red, vision), simulateCvd(side.blue, vision));
    console.log(`  red vs blue under ${vision}: dE=${d.toFixed(2)}`);
    expect(d, `red and blue are too close under ${vision}`).toBeGreaterThanOrEqual(THRESHOLD);
  }
});

/* =========================================================================
   7. THE PALETTE REACHES THE CANVAS
   Everything above measures terrainColor() in isolation. This confirms those
   values actually govern what is painted, so the eval cannot be satisfied by
   a palette the renderer has quietly stopped using.

   Deliberately loose. The parchment grain, the grass pass and the vignette
   together shift a sampled colour by up to ~31 in RGB distance, and asserting
   nearest-palette classification per cell is measurably flaky (FIELD and ROAD
   are close enough that the vignette alone swaps them). What this catches is
   the real failure — a terrain that has stopped being drawn in its own colour
   at all.
========================================================================= */
test('the palette actually governs what is drawn on the canvas', async ({ page }) => {
  const rendered = await sampleRenderedTerrain(page);

  // Terrains whose fill is deliberately covered by drawn detail, so the centre
  // of the cell is NOT expected to be the fill colour.
  const PAINTED_OVER = ['WOODS'];

  for (const [key, s] of Object.entries(rendered)) {
    const drift = rgbDistance(hexToRgb(s.nominal), s.sampled);
    console.log(`  ${key.padEnd(15)} ${s.nominal} -> [${s.sampled.join(',')}]  drift ${drift.toFixed(1)}`);
    if (PAINTED_OVER.includes(key)) continue;
    expect(
      drift,
      `${key} is painted [${s.sampled.join(',')}] but terrainColor() says ${s.nominal} — ` +
      'the renderer is no longer using the palette for this terrain'
    ).toBeLessThan(45);
  }

  // Palette separation must survive to the screen: terrains far apart in the
  // palette must not be flattened together by a texture or overlay pass.
  const keys = Object.keys(rendered);
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = rendered[keys[i]], b = rendered[keys[j]];
      const paletteDistance = dE(a.nominal, b.nominal);
      if (paletteDistance <= 15) continue;
      expect(
        rgbDistance(a.sampled, b.sampled),
        `${keys[i]} and ${keys[j]} are dE ${paletteDistance.toFixed(1)} apart in the palette but ` +
        'nearly identical once drawn — an overlay pass is flattening them'
      ).toBeGreaterThan(20);
    }
  }
});
