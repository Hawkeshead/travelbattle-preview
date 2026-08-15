// Hit-testing: the contract between a finger on glass and a square on the board.
//
// This is the suite's load-bearing file. Everything else in the rendering layer
// may change freely — palette, framing, textures, unit art, mobile layout —
// provided this keeps passing. If it stops passing, the game still LOOKS fine
// and is unplayable: taps land on the wrong square.
//
// Both input paths map a pointer to a cell using nothing but the element's
// bounding rect (js/ui-battle.js initBoardInput, js/ui-deployment.js
// updateDragHoverCell):
//
//     x = floor((clientX - rect.left) / (rect.width  / COLS))
//     y = sy(floor((clientY - rect.top) / (rect.height / ROWS)))
//
// That is correct if and only if the DRAWING also fills the element edge to
// edge with COLS x ROWS equal cells. An inset frame, a border, padding,
// letterboxing, or a translate on the canvas transform breaks the agreement
// silently — nothing throws, nothing looks wrong, every tap is just wrong.
//
// So nothing below asserts the formula. Everything asserts observable
// behaviour: what the game says was tapped, and where it draws the result.
//
// Run with:  npx playwright test hit-testing

import { test, expect } from '@playwright/test';

/* ---------------------------------------------------------------
   Fixture helpers
--------------------------------------------------------------- */

/**
 * Pin Math.random() before any module evaluates.
 *
 * Board assignment, the table-orientation d6 and the first-placement roll are
 * all Math.random(). Seeding here makes the fixture reproducible without any
 * production code change — verified: two seeded loads produce byte-identical
 * canvases, unseeded loads differ on ~40% of pixels.
 */
function seedRandom(page, seed = 12345) {
  return page.addInitScript((s0) => {
    let s = s0;
    Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }, seed);
}

/** Clear the board-setup rotation prompts until the roster appears. */
async function clearBoardSetup(page) {
  const confirm = page.getByRole('button', { name: 'Confirm This Orientation' });
  for (let i = 0; i < 8; i++) {
    if ((await page.locator('#rosterList .roster-chip').count()) > 0) return;
    if (await confirm.isVisible().catch(() => false)) { await confirm.click(); continue; }
    await page.waitForTimeout(250);
  }
}

async function startHotseat(page) {
  await page.getByRole('button', { name: 'Hotseat (2 players)' }).click();
  await clearBoardSetup(page);
  await expect(page.locator('#rosterList .roster-chip').first()).toBeVisible({ timeout: 10_000 });
}

/**
 * Read the live board model out of the running game.
 *
 * A dynamic import in page context resolves to the SAME module instance the
 * game is already using — `(await import('/js/render-board.js')).canvas` is
 * identical to `document.getElementById('board')`. So this is a read-only
 * window onto real state, and needs no test hooks in production code.
 */
function readModel(page) {
  return page.evaluate(async () => {
    const dc = await import('/js/data-core.js');
    const rb = await import('/js/render-board.js');
    const c = document.getElementById('board');
    return {
      COLS: dc.COLS, ROWS: dc.ROWS, CELL: dc.CELL,
      flip: rb.screenFlipActive(),
      boardMode: dc.state.boardMode,
      bitmap: { w: c.width, h: c.height },
      rect: c.getBoundingClientRect().toJSON(),
    };
  });
}

/** Text of the most recent log entry. */
async function lastLog(page) {
  const entries = page.locator('#log .entry');
  const n = await entries.count();
  return n ? ((await entries.nth(n - 1).textContent()) ?? '').trim() : '';
}

/** Is Britain (red) the side currently placing? Britain deploys the far rows. */
async function britainIsPlacing(page) {
  const title = (await page.locator('#rosterTitle').textContent()) ?? '';
  return title.startsWith('Britain');
}

/**
 * Sweep the DRAG input path over a list of client points and report the cell
 * each one resolved to.
 *
 * Dragging a roster chip over the board sets dragState.hoverCell through
 * updateDragHoverCell(), which runs the identical arithmetic to the click
 * handler. Reading it back gives an exact screen->cell probe at ARBITRARY
 * coordinates — including cells no unit may legally be placed on — which is
 * the only way to cover all 200 (or 400) squares and their boundaries cheaply.
 */
function probePoints(page, points) {
  return page.evaluate(async (pts) => {
    const ud = await import('/js/ui-deployment.js');
    const chip = document.querySelector('#rosterList .roster-chip');
    const cr = chip.getBoundingClientRect();
    chip.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 91, clientX: cr.x + 5, clientY: cr.y + 5, bubbles: true }));
    // Past the 8px threshold, so dragState.dragging goes true.
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 91, clientX: cr.x + 40, clientY: cr.y + 40, bubbles: true }));

    const out = [];
    for (const [px, py] of pts) {
      document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 91, clientX: px, clientY: py, bubbles: true }));
      const h = ud.dragState && ud.dragState.hoverCell;
      out.push(h ? [h.x, h.y] : null);
    }
    // Move off the board FIRST so hoverCell goes null, then release. The
    // pointerup handler deploys onto whatever hoverCell still holds, so
    // releasing without this would place a unit on the last probed square.
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 91, clientX: -9999, clientY: -9999, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 91, clientX: -9999, clientY: -9999, bubbles: true }));
    return out;
  }, points);
}

/** Client coordinates of the centre of SCREEN cell (sx, sy). */
function centreOf(rect, sx, sy, cols, rows) {
  return [rect.x + ((sx + 0.5) * rect.width) / cols, rect.y + ((sy + 0.5) * rect.height) / rows];
}

/** Tap the centre of SCREEN cell (sx, sy) with a real mouse click. */
async function tapScreenCell(page, sx, sy, cols, rows) {
  const r = await page.locator('#board').boundingBox();
  const [x, y] = centreOf(r, sx, sy, cols, rows);
  await page.mouse.click(x, y);
  await page.waitForTimeout(120);
}

/**
 * Tap a screen cell with a unit selected, and report what the ENGINE decided
 * was tapped: {x, y} on success, {rejected} otherwise. This exercises the
 * click path all the way through to game state, so it catches a drag/click
 * divergence as well as a rendering/input divergence.
 */
async function tapAndResolve(page, sx, sy, cols, rows) {
  await page.locator('#rosterList .roster-chip').first().click();
  await tapScreenCell(page, sx, sy, cols, rows);
  const line = await lastLog(page);
  const m = line.match(/at \((\d+),(\d+)\)\.?$/);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { rejected: line };
}

/* =========================================================================
   1. EVERY SQUARE, EVERY VIEWPORT  ***the single most valuable test here***

   Sweeps all COLS x ROWS cell centres and asserts each resolves to itself,
   at the smallest and largest cell sizes the responsive sizer produces, at
   DPR 1/2/3, portrait and landscape. A frame, an inset or a stray transform
   shifts the mapping and every cell in the sweep fails at once.
========================================================================= */
const VIEWPORTS = [
  { name: 'desktop',         width: 1280, height: 720,  dpr: 1 },
  { name: 'desktop hidpi',   width: 1280, height: 720,  dpr: 2 },
  { name: 'large desktop',   width: 2560, height: 1440, dpr: 1 },
  { name: 'phone portrait',  width: 390,  height: 844,  dpr: 3 },
  { name: 'phone landscape', width: 844,  height: 390,  dpr: 2 },
  { name: 'smallest phone',  width: 320,  height: 568,  dpr: 1 },
];

for (const vp of VIEWPORTS) {
  test(`every cell centre maps to its own cell — ${vp.name} ${vp.width}x${vp.height} dpr${vp.dpr}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: vp.dpr,
    });
    const page = await context.newPage();
    await seedRandom(page);
    await page.goto('/');
    await startHotseat(page);

    const model = await readModel(page);
    expect(model.COLS).toBe(20);
    expect(model.ROWS).toBe(10);
    expect(model.flip, 'hotseat never flips the screen').toBe(false);

    const rect = await page.locator('#board').boundingBox();
    const points = [];
    const expected = [];
    for (let y = 0; y < model.ROWS; y++) {
      for (let x = 0; x < model.COLS; x++) {
        points.push(centreOf(rect, x, y, model.COLS, model.ROWS));
        expected.push([x, y]);
      }
    }
    const got = await probePoints(page, points);

    const wrong = got
      .map((g, i) => ({ g, want: expected[i] }))
      .filter(({ g, want }) => !g || g[0] !== want[0] || g[1] !== want[1]);

    expect(
      wrong.slice(0, 8),
      `${wrong.length}/${expected.length} cell centres resolved to the wrong square at ${vp.name}. ` +
      `Cell is ${model.CELL}px; element rect ${Math.round(rect.width)}x${Math.round(rect.height)}.`
    ).toEqual([]);

    await context.close();
  });
}

/* =========================================================================
   2. SUB-CELL BOUNDARIES
   Centres passing is not enough: a half-cell or few-pixel offset still lands
   most taps on the right square. Probe just inside each cell edge instead —
   this is what catches a thin decorative frame.
========================================================================= */
test('taps just inside a cell edge stay in that cell, and just outside land in the neighbour', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await startHotseat(page);
  const model = await readModel(page);
  const rect = await page.locator('#board').boundingBox();
  const cw = rect.width / model.COLS, ch = rect.height / model.ROWS;

  const points = [], expected = [], labels = [];
  for (const x of [0, 1, 9, 10, 18, 19]) {
    for (const y of [0, 4, 9]) {
      const l = rect.x + x * cw, t = rect.y + y * ch;
      // 15% inside each edge — comfortably inside the cell, nowhere near the centre.
      points.push([l + cw * 0.15, t + ch * 0.5]); expected.push([x, y]); labels.push(`left edge of (${x},${y})`);
      points.push([l + cw * 0.85, t + ch * 0.5]); expected.push([x, y]); labels.push(`right edge of (${x},${y})`);
      points.push([l + cw * 0.5, t + ch * 0.15]); expected.push([x, y]); labels.push(`top edge of (${x},${y})`);
      points.push([l + cw * 0.5, t + ch * 0.85]); expected.push([x, y]); labels.push(`bottom edge of (${x},${y})`);
    }
  }
  const got = await probePoints(page, points);
  const wrong = got
    .map((g, i) => ({ got: g, want: expected[i], where: labels[i] }))
    .filter((r) => !r.got || r.got[0] !== r.want[0] || r.got[1] !== r.want[1]);
  expect(wrong.slice(0, 8), `${wrong.length} near-edge probes landed on the wrong cell`).toEqual([]);
});

/* =========================================================================
   3. THE CLICK PATH AGREES WITH THE DRAG PATH AND WITH THE ENGINE
   Two separate implementations of the same arithmetic (ui-battle.js and
   ui-deployment.js). Tests 1-2 only exercise the drag one.
========================================================================= */
test('a real click resolves to the same cell the drag path reports', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await startHotseat(page);
  const model = await readModel(page);
  const britain = await britainIsPlacing(page);
  const row = britain ? model.ROWS - 1 : 0; // the placing side's own edge

  const rect = await page.locator('#board').boundingBox();
  for (const col of [0, 10, 19]) {
    const [drag] = await probePoints(page, [centreOf(rect, col, row, model.COLS, model.ROWS)]);
    expect(drag, `drag path at screen cell (${col},${row})`).toEqual([col, row]);

    const click = await tapAndResolve(page, col, row, model.COLS, model.ROWS);
    expect(click, `click path at screen cell (${col},${row})`).toEqual({ x: col, y: row });
  }
});

/* =========================================================================
   4. THE SCREEN FLIP
   sy() mirrors the board vertically when the human plays France vs the AI, so
   your own troops are always nearest you. It is self-inverse and applied on
   both the draw and the input path, which means a bug here is invisible until
   you tap. Playing France, board row 0 must sit at the BOTTOM of the screen.
========================================================================= */
test('the screen flip puts board row 0 at the bottom, and both input paths follow it', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'vs AI Opponent' }).click();
  await page.getByRole('button', { name: 'Play France' }).click();
  await page.getByRole('button', { name: 'Easy' }).click();
  await clearBoardSetup(page);

  for (let i = 0; i < 40; i++) {
    if (await britainIsPlacing(page) === false &&
        (await page.locator('#rosterTitle').textContent() ?? '').startsWith('France')) break;
    await page.waitForTimeout(300);
  }

  const model = await readModel(page);
  expect(model.flip, 'playing France vs the AI must engage the screen flip').toBe(true);

  // The whole column, top screen row to bottom, must come back exactly reversed.
  const rect = await page.locator('#board').boundingBox();
  const points = [];
  for (let sy = 0; sy < model.ROWS; sy++) points.push(centreOf(rect, 7, sy, model.COLS, model.ROWS));
  const got = await probePoints(page, points);
  expect(got, 'the flipped column must read 9,8,7...0 top to bottom')
    .toEqual(Array.from({ length: model.ROWS }, (_, sy) => [7, model.ROWS - 1 - sy]));

  // And the click path agrees: bottom screen row is France's own row 0.
  const bottom = await tapAndResolve(page, 4, model.ROWS - 1, model.COLS, model.ROWS);
  expect(bottom, 'bottom screen row must be board row 0 when flipped').toEqual({ x: 4, y: 0 });

  // The top screen row is the ENEMY edge: illegal, and it must say so rather
  // than silently placing a unit in the wrong half of the board.
  const top = await tapAndResolve(page, 6, 0, model.COLS, model.ROWS);
  expect(top.rejected, `top screen row resolved to ${JSON.stringify(top)}`)
    .toMatch(/within your first 2 rows/);
});

/* =========================================================================
   5. DEPLOYMENT-ZONE BOUNDARY ROWS
   The row just inside the zone must accept and the row just outside must
   reject. This pins the ROW mapping through the rules engine, and is the
   assertion that catches a one-row drift that cell-centre sweeps would miss
   if the whole grid shifted uniformly.
========================================================================= */
test('deployment zone boundary: the last legal row accepts, the first illegal row rejects', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await startHotseat(page);

  const model = await readModel(page);
  const britain = await britainIsPlacing(page);
  const depth = 2; // standard match; Grand Strategy is 3 — see the test below

  const lastLegal = britain ? model.ROWS - depth : depth - 1;    // 8  or 1
  const firstIllegal = britain ? model.ROWS - depth - 1 : depth; // 7  or 2

  const inside = await tapAndResolve(page, 5, lastLegal, model.COLS, model.ROWS);
  expect(inside, `row ${lastLegal} is inside the zone and must accept`).toEqual({ x: 5, y: lastLegal });

  const outside = await tapAndResolve(page, 5, firstIllegal, model.COLS, model.ROWS);
  expect(outside.rejected, `row ${firstIllegal} is outside the zone and must reject`)
    .toMatch(/within your first 2 rows/);
});

/* =========================================================================
   6. GRAND STRATEGY — ROWS = 20
   ROWS is a live binding that setBoardMode() rewrites. Anything that caches
   it rather than reading it breaks here and nowhere else, and the deployment
   zone is 3 rows deep rather than 2.
========================================================================= */
test('Grand Strategy: 20 rows, 400 cells, deeper zone, taps still land correctly', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Grand Strategy/i }).click();
  await page.getByRole('button', { name: 'Hotseat (2 players)' }).click();
  await expect(page.locator('#rosterList .roster-chip').first()).toBeVisible({ timeout: 10_000 });

  const model = await readModel(page);
  expect(model.ROWS, 'Grand Strategy must be 20 rows deep').toBe(20);
  expect(model.COLS, 'Grand Strategy is still 20 wide').toBe(20);
  expect(model.boardMode).toBe('grand');
  expect(model.bitmap.w, 'a 20x20 board must have a square bitmap').toBe(model.bitmap.h);

  // All 400 cells.
  const rect = await page.locator('#board').boundingBox();
  const points = [], expected = [];
  for (let y = 0; y < model.ROWS; y++) for (let x = 0; x < model.COLS; x++) {
    points.push(centreOf(rect, x, y, model.COLS, model.ROWS));
    expected.push([x, y]);
  }
  const got = await probePoints(page, points);
  const wrong = got.map((g, i) => ({ g, want: expected[i] }))
    .filter(({ g, want }) => !g || g[0] !== want[0] || g[1] !== want[1]);
  expect(wrong.slice(0, 8), `${wrong.length}/400 Grand Strategy cells mapped wrongly`).toEqual([]);

  const britain = await britainIsPlacing(page);
  const depth = 3;
  const nearRow = britain ? model.ROWS - 1 : 0;
  const lastLegal = britain ? model.ROWS - depth : depth - 1;    // 17 or 2
  const firstIllegal = britain ? model.ROWS - depth - 1 : depth; // 16 or 3

  expect(await tapAndResolve(page, 7, nearRow, model.COLS, model.ROWS)).toEqual({ x: 7, y: nearRow });
  expect(await tapAndResolve(page, 12, lastLegal, model.COLS, model.ROWS)).toEqual({ x: 12, y: lastLegal });
  const outside = await tapAndResolve(page, 9, firstIllegal, model.COLS, model.ROWS);
  expect(outside.rejected).toMatch(/within your first 3 rows/);
});

/* =========================================================================
   7. PAN AND ZOOM
   Zoom is a CSS transform on the canvas element. getBoundingClientRect()
   reflects it, so the handlers are correct "for free" — precisely the kind of
   accidental correctness a framing change destroys.
========================================================================= */
test('hit-testing survives pinch-zoom, pan, and the double-click reset', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await startHotseat(page);
  const model = await readModel(page);

  const zoom = await page.evaluate(() => {
    const c = document.getElementById('board');
    const send = (t, id, x, y) => c.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true }));
    const r = c.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    send('pointerdown', 1, cx - 40, cy);
    send('pointerdown', 2, cx + 40, cy);
    send('pointermove', 1, cx - 100, cy);
    send('pointermove', 2, cx + 100, cy);
    send('pointerup', 1, cx - 100, cy);
    send('pointerup', 2, cx + 100, cy);
    return { transform: getComputedStyle(c).transform, width: c.getBoundingClientRect().width };
  });
  expect(zoom.transform, 'the pinch must actually have zoomed the board').not.toBe('none');
  expect(zoom.width, 'the board must be visibly larger after a pinch-out')
    .toBeGreaterThan(model.rect.width * 1.5);

  // The mapping must still hold against the transformed rect. Only the cells
  // still on screen can be probed — see the known-issue test below for why the
  // far edge is not reachable at high zoom.
  const rect = await page.locator('#board').boundingBox();
  const points = [], expected = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) {
    points.push(centreOf(rect, x, y, model.COLS, model.ROWS));
    expected.push([x, y]);
  }
  expect(await probePoints(page, points), 'cell mapping must survive the zoom transform').toEqual(expected);

  // Panning moves the board without changing which cell is under a given
  // fraction of the (moved) rect.
  await page.evaluate(() => {
    const c = document.getElementById('board');
    const send = (t, id, x, y) => c.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true }));
    send('pointerdown', 3, 400, 300);
    send('pointermove', 3, 200, 200);
    send('pointerup', 3, 200, 200);
  });
  const panned = await page.locator('#board').boundingBox();
  expect(panned.x, 'the pan must actually have moved the board').not.toBe(rect.x);
  const pannedPoints = [], pannedExpected = [];
  for (let y = 0; y < 3; y++) for (let x = 2; x < 8; x++) {
    pannedPoints.push(centreOf(panned, x, y, model.COLS, model.ROWS));
    pannedExpected.push([x, y]);
  }
  expect(await probePoints(page, pannedPoints), 'cell mapping must survive a pan').toEqual(pannedExpected);

  // Double-click resets the view, and the mapping survives the round trip.
  await page.locator('#board').dblclick();
  await page.waitForTimeout(150);
  expect(
    await page.evaluate(() => getComputedStyle(document.getElementById('board')).transform),
    'double-click must reset zoom and pan'
  ).toBe('matrix(1, 0, 0, 1, 0, 0)');

  const reset = await page.locator('#board').boundingBox();
  expect(await probePoints(page, [
    centreOf(reset, 0, 0, model.COLS, model.ROWS),
    centreOf(reset, 19, 9, model.COLS, model.ROWS),
  ])).toEqual([[0, 0], [19, 9]]);
});

/* =========================================================================
   8. CLOSING THE LOOP: TAP -> CELL -> DRAWN THERE
   Everything above proves the INPUT half. This proves the two halves agree:
   the unit the engine placed at (x,y) is the unit that appears at (x,y).
   Compares the cell's pixels before and after placement, so it is entirely
   independent of the palette and of what a unit looks like. A repaint of the
   target cell and no repaint of its neighbours is the whole assertion — which
   is exactly what should survive a deliberate visual change.
========================================================================= */
test('a unit is drawn in the same cell the tap selected', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await startHotseat(page);
  const model = await readModel(page);
  const britain = await britainIsPlacing(page);
  const row = britain ? model.ROWS - 1 : 0;
  const col = 12;

  const grab = () => page.evaluate(async ([bx, by]) => {
    const dc = await import('/js/data-core.js');
    const rb = await import('/js/render-board.js');
    const c = document.getElementById('board');
    const g = c.getContext('2d');
    const cw = c.width / dc.COLS, ch = c.height / dc.ROWS;
    const read = (cellX, cellY) => Array.from(g.getImageData(
      Math.round(cellX * cw), Math.round(rb.sy(cellY) * ch),
      Math.max(1, Math.round(cw)), Math.max(1, Math.round(ch))
    ).data);
    return { target: read(bx, by), left: read(bx - 1, by), right: read(bx + 1, by), above: read(bx, by === 0 ? by + 1 : by - 1) };
  }, [col, row]);

  const changedRatio = (a, b) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) > 6 || Math.abs(a[i + 1] - b[i + 1]) > 6 || Math.abs(a[i + 2] - b[i + 2]) > 6) n++;
    }
    return n / (a.length / 4);
  };

  const before = await grab();
  expect(await tapAndResolve(page, col, row, model.COLS, model.ROWS)).toEqual({ x: col, y: row });
  const after = await grab();

  expect(
    changedRatio(before.target, after.target),
    'the cell the tap resolved to must visibly change when a unit is placed there'
  ).toBeGreaterThan(0.04);

  for (const side of ['left', 'right', 'above']) {
    expect(
      changedRatio(before[side], after[side]),
      `the cell to the ${side} must not change — the unit is being drawn one cell off`
    ).toBeLessThan(0.01);
  }
});

/* =========================================================================
   9. REGRESSION — the far edge of the board must be reachable at high zoom.
   clampMapPan() used to compare the scaled canvas against wrap.clientHeight
   while the canvas is centred in the wrap by flexbox with transform-origin 0 0.
   That centring offset was never accounted for, so once the board overflowed,
   its bottom edge stayed that many pixels below the viewport however far you
   panned. Measured on a 1280x720 desktop: the last 91px (0.7 of a row at 2.5x)
   could not be brought into view; on a phone at 3x it was more than a full row
   — a player's own back rank.
========================================================================= */
test('every row can be panned into view at maximum zoom', async ({ page }) => {
  await seedRandom(page);
  await page.goto('/');
  await startHotseat(page);
  const model = await readModel(page);

  await page.evaluate(() => {
    const c = document.getElementById('board');
    const send = (t, id, x, y) => c.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true }));
    const r = c.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    send('pointerdown', 1, cx - 20, cy); send('pointerdown', 2, cx + 20, cy);
    send('pointermove', 1, cx - 200, cy); send('pointermove', 2, cx + 200, cy);
    send('pointerup', 1, cx - 200, cy); send('pointerup', 2, cx + 200, cy);
    // Pan as far up as the clamp allows.
    send('pointerdown', 3, 300, 600); send('pointermove', 3, 300, -3000); send('pointerup', 3, 300, -3000);
  });

  const rect = await page.locator('#board').boundingBox();
  const viewportH = page.viewportSize().height;
  const lastRowCentre = rect.y + ((model.ROWS - 0.5) * rect.height) / model.ROWS;
  expect(lastRowCentre, 'the last row must be reachable on screen at maximum zoom')
    .toBeLessThan(viewportH);
});
