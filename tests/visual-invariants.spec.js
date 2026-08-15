// Structural invariants of the rendering layer.
//
// None of these assert what the board LOOKS like. They assert the properties a
// visual change is allowed to alter nothing about — the geometry the input
// layer depends on, the determinism that makes any pixel comparison possible
// at all, and the fact that the renderer survives the states real play puts it
// in (maximum unit density, every unit state, mid-animation effects).
//
// Run with:  npx playwright test visual-invariants

import { test, expect } from '@playwright/test';

function seedRandom(page, seed = 12345) {
  return page.addInitScript((s0) => {
    let s = s0;
    Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }, seed);
}

/**
 * Collect console errors and uncaught exceptions.
 *
 * Cross-origin subresource failures are recorded separately rather than
 * counted as errors: index.html pulls four font families from Google Fonts,
 * and a CI runner without egress (or a slow one) turns that into a console
 * error that has nothing to do with the change under test. The dedicated
 * offline test below asserts the real requirement instead — that the game
 * works when those requests never succeed.
 */
function watchForErrors(page) {
  const errors = [];
  const isExternalNoise = (t) =>
    /fonts\.(gstatic|googleapis)\.com/.test(t) ||
    /Failed to load resource: (the server responded with a status of 4\d\d|net::ERR_)/.test(t);
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (isExternalNoise(m.text())) return;
    errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`uncaught: ${e.message}`));
  return errors;
}

/** Hash the whole canvas bitmap. djb2 over the raw RGBA bytes. */
function hashCanvas(page) {
  return page.evaluate(() => {
    const c = document.getElementById('board');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let h = 5381;
    for (let i = 0; i < d.length; i++) h = ((h * 33) ^ d[i]) >>> 0;
    return { hash: h, w: c.width, h2: c.height };
  });
}

/* =========================================================================
   1. THE GEOMETRY THE INPUT LAYER DEPENDS ON
   Both hit-test implementations divide the element's bounding rect by
   COLS x ROWS. getBoundingClientRect() returns the BORDER box, while the
   drawing surface is the CONTENT box, so a border or padding on the canvas
   silently offsets every tap by that many pixels. A frame drawn with
   box-shadow or outline is outside the box and therefore safe — which is how
   the current board frame is built, and this test is what keeps it that way.
========================================================================= */
test('the canvas has no border or padding, and its bitmap matches its CSS size', async ({ browser }) => {
  for (const dpr of [1, 2, 3]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr });
    const page = await context.newPage();
    await page.goto('/');
    await page.waitForTimeout(400);

    const geo = await page.evaluate(async () => {
      const dc = await import('/js/data-core.js');
      const c = document.getElementById('board');
      const cs = getComputedStyle(c);
      const t = c.getContext('2d').getTransform();
      return {
        COLS: dc.COLS, ROWS: dc.ROWS, CELL: dc.CELL,
        bitmap: [c.width, c.height],
        inline: [c.style.width, c.style.height],
        border: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
        padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft],
        dpr: window.devicePixelRatio,
        transform: [t.a, t.b, t.c, t.d, t.e, t.f],
      };
    });

    expect(geo.border, `canvas must have no border at dpr ${dpr} — it would offset every tap`)
      .toEqual(['0px', '0px', '0px', '0px']);
    expect(geo.padding, `canvas must have no padding at dpr ${dpr} — it would offset every tap`)
      .toEqual(['0px', '0px', '0px', '0px']);

    // The bitmap is exactly COLS x ROWS cells at device resolution...
    expect(geo.bitmap, `bitmap must be COLS*CELL*dpr x ROWS*CELL*dpr at dpr ${dpr}`)
      .toEqual([geo.COLS * geo.CELL * geo.dpr, geo.ROWS * geo.CELL * geo.dpr]);
    // ...and the CSS size is the same grid in CSS pixels.
    expect(geo.inline).toEqual([`${geo.COLS * geo.CELL}px`, `${geo.ROWS * geo.CELL}px`]);

    // A pure dpr scale with NO translation. A translate here is exactly how a
    // decorative inset frame gets added, and it breaks hit-testing.
    expect(geo.transform, `context transform must be a pure ${geo.dpr}x scale with no offset`)
      .toEqual([geo.dpr, 0, 0, geo.dpr, 0, 0]);

    await context.close();
  }
});

/* =========================================================================
   2. THE BOARD FILLS ITS BITMAP, EDGE TO EDGE
   draw() clears the canvas and then paints every cell from (0,0). If a change
   insets the drawing to make room for a frame INSIDE the canvas, the outer
   pixels go transparent — and the cell grid no longer lines up with the rect
   the input layer divides. Fully opaque edges are the cheap proof it did not.
========================================================================= */
test('the drawn board reaches every edge of the canvas bitmap', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(400);
  const edges = await page.evaluate(() => {
    const c = document.getElementById('board');
    const g = c.getContext('2d');
    const read = (x, y, w, h) => g.getImageData(x, y, w, h).data;
    const minAlpha = (d) => { let m = 255; for (let i = 3; i < d.length; i += 4) m = Math.min(m, d[i]); return m; };
    return {
      top: minAlpha(read(0, 0, c.width, 1)),
      bottom: minAlpha(read(0, c.height - 1, c.width, 1)),
      left: minAlpha(read(0, 0, 1, c.height)),
      right: minAlpha(read(c.width - 1, 0, 1, c.height)),
    };
  });
  for (const [side, alpha] of Object.entries(edges)) {
    expect(alpha, `the ${side} edge of the canvas is not fully painted — the board has been inset`)
      .toBe(255);
  }
});

/* =========================================================================
   3. DETERMINISM
   This gates every pixel-level test that could ever be added. draw() must
   produce identical output for identical state; anything random baked into a
   texture makes screenshot comparison impossible at any useful tolerance.
   (Before the parchment grain was seeded, two loads differed on ~40% of the
   board's pixels — small deltas, but far too many to threshold around.)
========================================================================= */
test('the same board renders identically on two separate page loads', async ({ browser }) => {
  const results = [];
  for (let i = 0; i < 2; i++) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await seedRandom(page);
    await page.goto('/');
    await page.waitForTimeout(600);
    results.push(await hashCanvas(page));
    await context.close();
  }
  expect(results[0].w).toBe(results[1].w);
  expect(results[0].h2).toBe(results[1].h2);
  expect(
    results[0].hash,
    'two loads of the same seeded board produced different pixels — something in the render ' +
    'path is unseeded, and no pixel comparison can be trusted until it is fixed'
  ).toBe(results[1].hash);
});

test('redrawing the same state produces identical pixels', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await page.waitForTimeout(400);

  // NOTE: the very first frame the page paints is NOT identical to later ones.
  // The grass and parchment patterns are created lazily inside that first
  // draw() and land about 2 levels off across roughly half the board. It is
  // invisible, but it means any pixel baseline must be captured AFTER a forced
  // redraw, never straight off page load. Warm up, then compare.
  await page.evaluate(async () => { (await import('/js/render-board.js')).draw(); });
  const before = await hashCanvas(page);
  await page.evaluate(async () => { (await import('/js/render-board.js')).draw(); });
  const after = await hashCanvas(page);
  await page.evaluate(async () => { (await import('/js/render-board.js')).draw(); });
  const third = await hashCanvas(page);

  expect(after.hash, 'draw() is not idempotent — it accumulates state between calls').toBe(before.hash);
  expect(third.hash, 'draw() is not idempotent — it accumulates state between calls').toBe(before.hash);
});

/* =========================================================================
   4. EVERY UNIT STATE RENDERS
   Line, square, attack column, concealed, turned-around, selected, stacked,
   muzzle smoke, craters, and a death effect in each of its two phases. Real
   play reaches all of these; a smoke test that only deploys reaches almost
   none of them. Injected directly through the module seam so it costs one
   page load rather than a full match.
========================================================================= */
test('every unit state, crater and death effect renders without error', async ({ page }) => {
  const errors = watchForErrors(page);
  await seedRandom(page);
  await page.goto('/');
  await page.waitForTimeout(300);

  const result = await page.evaluate(async () => {
    const dc = await import('/js/data-core.js');
    const rb = await import('/js/render-board.js');

    let n = 0;
    const mk = (over) => ({
      id: 'test' + (++n), side: dc.SIDES.RED, type: 'INFANTRY', brigadeId: 0,
      x: 0, y: 0, removed: false, formation: 'line', pushed: false, turnOnly: false,
      rallying: false, charged: false, leadershipUsed: false, hidden: false,
      ambushSpentThisRound: false, noActionThisTurn: false, smokeActive: false,
      historicalName: null, historicalBio: null, ...over,
    });

    const units = [
      mk({ x: 0, y: 0, type: 'INFANTRY', formation: 'line' }),
      mk({ x: 1, y: 0, type: 'INFANTRY', formation: 'square' }),
      mk({ x: 2, y: 0, type: 'GUARD' }),
      mk({ x: 3, y: 0, type: 'HEAVY_CAV' }),
      mk({ x: 4, y: 0, type: 'LIGHT_CAV' }),
      mk({ x: 5, y: 0, type: 'ARTILLERY', smokeActive: true }),
      mk({ x: 6, y: 0, type: 'BRIGADIER' }),
      mk({ x: 7, y: 0, turnOnly: true }),          // disrupted / turn-around pip
      mk({ x: 8, y: 0, hidden: true }),            // concealed
      // Attack column: two infantry sharing a square
      mk({ x: 9, y: 0 }), mk({ x: 9, y: 0 }),
      // Mixed stack: falls back to the offset renderer
      mk({ x: 10, y: 0, type: 'ARTILLERY' }), mk({ x: 10, y: 0, type: 'LIGHT_CAV' }),
      // Both sides, so SIDE_COLOR is exercised for each
      mk({ x: 11, y: 0, side: dc.SIDES.BLUE, type: 'GUARD' }),
      mk({ x: 12, y: 0, side: dc.SIDES.BLUE, type: 'BRIGADIER' }),
      mk({ x: 13, y: 0, side: dc.SIDES.BLUE, formation: 'square' }),
    ];
    dc.state.units = units;
    dc.state.selectedUnitId = units[0].id; // selected highlight
    dc.state.craters = [{ x: 15, y: 0 }, { x: 16, y: 1 }];

    // Death effects in both phases: skull (< 2000ms) and drifting smoke (> 2000ms).
    rb.deathEffects.length = 0;
    rb.deathEffects.push({ x: 17, y: 0, startTime: Date.now() });
    rb.deathEffects.push({ x: 18, y: 0, startTime: Date.now() - 2500 });

    rb.draw();

    // Prove something was actually painted over the terrain in the row we filled.
    const c = document.getElementById('board');
    const g = c.getContext('2d');
    const cw = c.width / dc.COLS, ch = c.height / dc.ROWS;
    const painted = [];
    for (let x = 0; x < 19; x++) {
      const d = g.getImageData(Math.round(x * cw), 0, Math.round(cw), Math.round(ch)).data;
      // Spread of the darkest pixel vs the cell's own median: any drawn mark
      // creates one. Palette-independent by construction.
      const lum = [];
      for (let i = 0; i < d.length; i += 4) lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
      lum.sort((a, b) => a - b);
      painted.push(Math.round(lum[lum.length >> 1] - lum[0]));
    }
    return { painted, unitCount: dc.state.units.length };
  });

  console.log('per-cell contrast spread across the injected row:', result.painted.join(','));
  // Cells 0-13 hold units, 15-16 craters, 17-18 death effects. Cell 14 is empty
  // and acts as the control.
  for (const x of [...Array(14).keys(), 15, 16, 17, 18]) {
    expect(result.painted[x], `nothing was drawn in cell (${x},0)`).toBeGreaterThan(12);
  }
  expect(errors, `errors while rendering unit states:\n${errors.join('\n')}`).toEqual([]);
});

/* =========================================================================
   5. MAXIMUM UNIT DENSITY
   Grand Strategy fields 31 units a side, 62 in total, on a 400-cell board.
   That is the heaviest frame the renderer ever has to produce, and the one
   where a per-cell effect added carelessly turns into a visible stall.
========================================================================= */
test('a full Grand Strategy board of 62 units renders cleanly and quickly', async ({ page }) => {
  const errors = watchForErrors(page);
  await seedRandom(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Grand Strategy/i }).click();
  await page.getByRole('button', { name: 'Hotseat (2 players)' }).click();
  await expect(page.locator('#rosterList .roster-chip').first()).toBeVisible({ timeout: 10_000 });

  const perf = await page.evaluate(async () => {
    const dc = await import('/js/data-core.js');
    const rb = await import('/js/render-board.js');
    const types = ['BRIGADIER', 'GUARD', 'INFANTRY', 'HEAVY_CAV', 'LIGHT_CAV', 'ARTILLERY'];
    let n = 0;
    const units = [];
    // 31 a side, packed into each side's own half of the board.
    for (const side of [dc.SIDES.RED, dc.SIDES.BLUE]) {
      for (let i = 0; i < 31; i++) {
        const x = i % dc.COLS;
        const y = side === dc.SIDES.RED ? dc.ROWS - 1 - Math.floor(i / dc.COLS) : Math.floor(i / dc.COLS);
        units.push({
          id: 'perf' + (++n), side, type: types[i % types.length], brigadeId: i % 3,
          x, y, removed: false, formation: i % 3 === 0 ? 'square' : 'line',
          pushed: false, turnOnly: i % 5 === 0, rallying: false, charged: false,
          leadershipUsed: false, hidden: false, ambushSpentThisRound: false,
          noActionThisTurn: false, smokeActive: i % 7 === 0,
          historicalName: null, historicalBio: null,
        });
      }
    }
    dc.state.units = units;
    dc.state.craters = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 10 }));

    rb.draw(); // warm any texture caches
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) rb.draw();
    const perFrame = (performance.now() - t0) / 10;
    return { perFrame, units: dc.state.units.length, rows: dc.ROWS, cols: dc.COLS };
  });

  console.log(`Grand Strategy: ${perf.units} units on ${perf.cols}x${perf.rows}, ${perf.perFrame.toFixed(1)}ms/frame`);
  expect(perf.units).toBe(62);
  expect(perf.rows * perf.cols).toBe(400);
  // Generous — this is a "did someone add an O(cells x units) pass" alarm, not
  // a benchmark. A 60fps budget is 16.7ms; three frames of headroom.
  expect(perf.perFrame, 'a full Grand Strategy frame is taking too long to draw').toBeLessThan(50);
  expect(errors, `errors rendering a full board:\n${errors.join('\n')}`).toEqual([]);
});

/* =========================================================================
   6. RESPONSIVE LAYOUT
   The board has to remain fully visible and the page must never scroll
   sideways, at every size the game is actually played at.
========================================================================= */
const LAYOUTS = [
  { name: 'phone portrait',      width: 390,  height: 844 },
  { name: 'small phone',         width: 320,  height: 568 },
  { name: 'phone landscape',     width: 844,  height: 390 },
  { name: 'short landscape',     width: 740,  height: 360 },
  { name: 'tablet portrait',     width: 768,  height: 1024 },
  { name: 'desktop',             width: 1280, height: 720 },
];

for (const vp of LAYOUTS) {
  test(`the board fits and the page never scrolls sideways — ${vp.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();
    const errors = watchForErrors(page);
    await seedRandom(page);
    await page.goto('/');
    await page.waitForTimeout(400);

    const layout = await page.evaluate(() => {
      const c = document.getElementById('board');
      const w = document.getElementById('boardWrap');
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        board: c.getBoundingClientRect().toJSON(),
        wrap: w.getBoundingClientRect().toJSON(),
        inline: [c.style.width, c.style.height],
        used: [getComputedStyle(c).width, getComputedStyle(c).height],
      };
    });

    expect(layout.overflow, `the page scrolls horizontally at ${vp.width}px`).toBeLessThanOrEqual(0);
    expect(layout.board.width, 'the board has no width').toBeGreaterThan(0);
    expect(layout.board.height, 'the board has no height').toBeGreaterThan(0);

    // The board must sit inside its container, not spill out of it.
    expect(Math.round(layout.board.width), `the board is wider than its wrapper at ${vp.name}`)
      .toBeLessThanOrEqual(Math.round(layout.wrap.width) + 1);

    // The element's used size must match the size sizeCanvas() asked for.
    // `canvas { max-width: 100% }` can clamp the width while the inline height
    // stays put, which squashes the drawing's aspect ratio — hit-testing still
    // works (both sides divide the same rect) but the map is distorted.
    expect(layout.used, `the canvas box was clamped away from its intended size at ${vp.name}`)
      .toEqual(layout.inline);

    expect(errors, `errors at ${vp.name}:\n${errors.join('\n')}`).toEqual([]);
    await context.close();
  });
}

/* =========================================================================
   7. THE GAME DOES NOT DEPEND ON THE NETWORK
   index.html loads four font families from fonts.googleapis.com. Everything
   else about this game is self-contained and served straight from GitHub
   Pages, so a player on a plane, a runner without egress, or Google having a
   bad afternoon must still get a working, legible board.

   This is also the concrete form of the classic screenshot trap: a webfont
   that sometimes arrives and sometimes does not changes every text metric on
   the page, so any full-page pixel baseline is at the mercy of a third party.
========================================================================= */
test('the board still renders correctly with every cross-origin request blocked', async ({ page }) => {
  const errors = watchForErrors(page);
  await page.route('**://fonts.googleapis.com/**', (r) => r.abort());
  await page.route('**://fonts.gstatic.com/**', (r) => r.abort());
  await seedRandom(page);
  await page.goto('/');

  await expect(page.locator('#overlayTitle')).toHaveText('TravelBattle');
  await expect(page.getByText('Field Command failed to load')).toHaveCount(0);
  await expect(page.locator('#modeChoices button').first()).toBeVisible();

  const box = await page.locator('#board').boundingBox();
  expect(box.width, 'the board must still be sized when the fonts never arrive').toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);

  // The canvas is genuinely painted, not blank.
  const spread = await page.evaluate(() => {
    const c = document.getElementById('board');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let min = 255, max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      if (l < min) min = l;
      if (l > max) max = l;
    }
    return max - min;
  });
  expect(spread, 'the board is blank without the webfonts').toBeGreaterThan(40);

  expect(errors, `errors with the network blocked:\n${errors.join('\n')}`).toEqual([]);
});
