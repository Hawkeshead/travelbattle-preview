import { BOARD_INK, CANOPY, FACTION_COLOR, TERRAIN_PALETTE } from './palette.js';
import { CELL, COLS, HALF_COLS, ROWS, SIDES, SIDE_LABEL, setCell, state } from './data-core.js';
import { inBounds, neighbors8, unitsAt } from './engine-rules.js';
import { log, logReplay } from './engine-state.js';
import { drawColumnUnitPair, drawUnit, highlightCells } from './render-units.js';
import { renderAiDebugPanel } from './ui-battle.js';
import { dragState } from './ui-deployment.js';

/* =========================================================
   RENDERING
========================================================= */
// You always sit behind your own troops on screen, regardless of which
// side you're playing. Purely a rendering/input transform — internal
// board coordinates, movement, LOS, and board rotation are untouched.
// Self-inverse (flipping twice returns the original), so the same
// function converts board->screen and screen->board.
export function screenFlipActive(){
  return state.mode==='ai' && state.aiSide===SIDES.RED; // human is playing France (Blue), whose zone is internally "top"
}
export function sy(y){
  return screenFlipActive() ? (ROWS-1-y) : y;
}

/* =========================================================
   UNIT MOVEMENT ANIMATION
   Units jumped instantly to their new square, which made rapid AI
   turns hard to follow. animateUnitTo() updates the logical position
   immediately (game logic never waits on animation) but the VISUAL
   position eases toward it over a short duration; drawUnit reads the
   interpolated position instead of u.x/u.y directly.
========================================================= */
export let unitAnimations = {}; // unitId -> {fromX, fromY, toX, toY, startTime, duration}
export let activeActionLine = null; // {fromX, fromY, toX, toY, color, expiresAt} — who's firing/fighting whom
export let deathEffects = []; // {x, y, startTime} — skull for 2s, then smoke fades over another 2s
export let animFrameHandle = null;

// Undo and the replay player both need to wipe every in-flight visual effect.
// They used to assign to these three bindings directly from another file;
// under ES modules that throws, so the reset lives here instead.
export function clearUnitAnimations(){
  unitAnimations = {};
}

export function clearTransientRenderState(){
  unitAnimations = {};
  activeActionLine = null;
  deathEffects = [];
}

export const DEATH_SKULL_MS = 2000, DEATH_SMOKE_MS = 2000;
export function addDeathEffect(x, y){
  deathEffects.push({x, y, startTime: Date.now()});
  ensureAnimationLoopRunning();
}
export function addCrater(x, y){
  if(state.craters.some(c=>c.x===x && c.y===y)) return; // already scarred, don't stack markers
  state.craters.push({x, y});
}

export function getUnitVisualPos(u){
  const anim = unitAnimations[u.id];
  if(!anim) return {x:u.x, y:u.y};
  const elapsed = Date.now() - anim.startTime;
  const t = Math.min(1, elapsed/anim.duration);
  if(t>=1){ delete unitAnimations[u.id]; return {x:u.x, y:u.y}; }
  const eased = 1 - Math.pow(1-t, 2); // ease-out — starts fast, settles gently
  return { x: anim.fromX + (anim.toX-anim.fromX)*eased, y: anim.fromY + (anim.toY-anim.fromY)*eased };
}

// A Brigadier is never blocked from having an enemy move into his square —
// he's simply shoved 1-2 squares clear. Called right before completing a
// move onto a square a lone enemy Brigadier currently occupies.
export function displaceBrigadierIfPresent(x, y, fromX, fromY){
  const occupant = state.units.find(o=>!o.removed && o.x===x && o.y===y && o.type==='BRIGADIER');
  if(!occupant) return;
  const dx = Math.sign(x-fromX) || 0, dy = Math.sign(y-fromY) || 0;
  const candidates = [
    {x:x+dx*2, y:y+dy*2}, {x:x+dx, y:y+dy},
    {x:x+dx, y:y}, {x:x, y:y+dy},
    ...neighbors8(x,y)
  ];
  for(const c of candidates){
    if(inBounds(c.x,c.y) && unitsAt(c.x,c.y).length===0){
      occupant.x = c.x; occupant.y = c.y;
      log(`${SIDE_LABEL[occupant.side]}'s Brigadier is shoved clear.`, 'system');
      return;
    }
  }
}

export function animateUnitTo(u, newX, newY){
  const start = getUnitVisualPos(u); // current rendered position, in case a prior animation was still mid-flight
  logReplay('move', { unitId:u.id, side:u.side, from:{x:u.x,y:u.y}, to:{x:newX,y:newY} });
  u.x = newX; u.y = newY; // logical position updates immediately — game rules never wait on animation
  unitAnimations[u.id] = { fromX:start.x, fromY:start.y, toX:newX, toY:newY, startTime:Date.now(), duration:1040 };
  ensureAnimationLoopRunning();
}

export function showActionLine(fromUnit, toUnit, color, durationMs, dashed){
  activeActionLine = { fromX:fromUnit.x, fromY:fromUnit.y, toX:toUnit.x, toY:toUnit.y, color, dashed:!!dashed, expiresAt: Date.now()+(durationMs||1800) };
  ensureAnimationLoopRunning();
}

export function ensureAnimationLoopRunning(){
  if(animFrameHandle) return;
  function tick(){
    draw();
    const stillAnimating = Object.keys(unitAnimations).length>0;
    const lineActive = activeActionLine && Date.now() < activeActionLine.expiresAt;
    if(!lineActive) activeActionLine = null;
    const now = Date.now();
    deathEffects = deathEffects.filter(d => now - d.startTime < DEATH_SKULL_MS + DEATH_SMOKE_MS);
    const deathActive = deathEffects.length>0;
    if(stillAnimating || lineActive || deathActive){
      animFrameHandle = requestAnimationFrame(tick);
    } else {
      animFrameHandle = null;
    }
  }
  animFrameHandle = requestAnimationFrame(tick);
}

export const canvas = document.getElementById('board');
export const ctx = canvas.getContext('2d');

export function computeCellSize(){
  const wrap = document.getElementById('boardWrap');
  // Read the wrap's real padding rather than assuming 16px. The mobile rules
  // reserve an asymmetric gutter so the HUD buttons have somewhere to sit that
  // isn't on top of the map, and that gutter has to come out of the space the
  // board is allowed to use, or the board grows back underneath them.
  const cs = getComputedStyle(wrap);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const viewportW = document.documentElement.clientWidth || window.innerWidth;
  const availW = Math.max(120, Math.min(wrap.clientWidth, viewportW) - padX);
  const availH = Math.max(120, wrap.clientHeight - padY);
  // One square cell that fits BOTH axes.
  //
  // There is deliberately no lower clamp any more. The old Math.max(22, ...)
  // floor is what made cells non-square on phones: on a 390pt screen the board
  // wants an 18px cell, the floor forced 22, sizeCanvas then set the canvas to
  // 440px wide inside a 374px box, and `canvas{max-width:100%}` squashed the
  // used width while the inline height survived. Every unit rendered ~15%
  // narrower than it was tall.
  //
  // Snapping to a whole device pixel keeps the grid crisp at fractional sizes.
  const dpr = window.devicePixelRatio || 1;
  const raw = Math.min(availW / COLS, availH / ROWS, 68);
  return Math.max(6, Math.floor(raw * dpr) / dpr);
}

export function sizeCanvas(){
  setCell(computeCellSize());
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = (COLS*CELL) + 'px';
  canvas.style.height = (ROWS*CELL) + 'px';
  // Rounded because CELL is now fractional — a non-integer backing store would
  // be rounded by the browser anyway, and inconsistently.
  canvas.width = Math.round(COLS*CELL*dpr);
  canvas.height = Math.round(ROWS*CELL*dpr);
  ctx.setTransform(dpr,0,0,dpr,0,0);
  resetMapView(); // board dimensions just changed (new match, resize, mode switch) — any prior zoom/pan is stale
  draw();
}

/* =========================================================
   MAP ZOOM & PAN
   Pinch-to-zoom and single-finger pan, scoped to the board canvas only —
   #board has touch-action:none so the browser's own page-pinch-zoom never
   fires when a gesture starts here, leaving the rest of the page's native
   zoom untouched. Implemented as a CSS transform on the canvas element
   itself; every existing click/drag handler reads canvas.getBoundingClientRect(),
   which already reflects the transform automatically, so none of that code
   needed to change.
========================================================= */
export const MAP_MIN_ZOOM = 1, MAP_MAX_ZOOM = 3;
export let mapZoom = 1, mapPanX = 0, mapPanY = 0;
export let mapGesturePointers = new Map();
export let mapPinchStartDist = null, mapPinchStartZoom = 1;
export let mapPanStart = null;
export let mapGestureMoved = false; // true once the current gesture passed the tap threshold — the click handler checks this to avoid selecting a cell after a pan/pinch

// Read-and-clear, for the board click handler in ui-battle.js. It used to read
// mapGestureMoved and reset it directly; an imported binding is read-only under
// ES modules, so the write has to happen in the file that owns the variable.
export function consumeGestureFlag(){
  const moved = mapGestureMoved;
  mapGestureMoved = false;
  return moved;
}

export function resetMapView(){
  mapZoom = 1; mapPanX = 0; mapPanY = 0;
  mapGesturePointers.clear();
  mapPinchStartDist = null; mapPanStart = null; mapGestureMoved = false;
  applyMapTransform();
}

/* =========================================================
   BOARD ATMOSPHERE

   Purely additive decoration, drawn late and at low opacity so it reads as
   part of the printed sheet rather than as an overlay. Nothing here is
   load-bearing: every piece can be deleted without affecting play, and each
   bows out at small cell sizes, where it would be noise rather than
   atmosphere.

   All of it is drawn INSIDE the canvas but never changes canvas geometry —
   no insets, no transforms. The board's actual frame is CSS box-shadow on
   #board, deliberately, because a border or padding there would shrink the
   content box while the bounding rect stayed put, and every tap would drift
   with nothing visibly wrong.
========================================================= */

// The fold where two physical boards meet. `across` draws it horizontally.
export function drawBoardSeam(at, length, across){
  ctx.save();
  if(across){ ctx.translate(0, at); ctx.rotate(-Math.PI/2); ctx.translate(-at, 0); }
  const w = Math.max(1, CELL*0.05);
  // shadow in the valley of the fold, catch-light on the near side of it
  const g = ctx.createLinearGradient(at - w*3, 0, at + w*3, 0);
  g.addColorStop(0,   'rgba(74,54,32,0)');
  g.addColorStop(0.42,'rgba(74,54,32,0.16)');
  g.addColorStop(0.5, 'rgba(74,54,32,0.05)');
  g.addColorStop(0.58,'rgba(255,248,226,0.20)');
  g.addColorStop(1,   'rgba(74,54,32,0)');
  ctx.fillStyle = g;
  ctx.fillRect(at - w*3, 0, w*6, length);
  // the crease itself, broken the way a folded sheet actually creases
  ctx.strokeStyle = BOARD_INK.seam;
  ctx.lineWidth = Math.max(1, CELL*0.028);
  ctx.setLineDash([CELL*0.22, CELL*0.16]);
  ctx.beginPath(); ctx.moveTo(at, 0); ctx.lineTo(at, length); ctx.stroke();
  ctx.restore();
}

// A compass rose, printed on the map. Skipped on small boards: at phone cell
// sizes it is illegible clutter sitting on playable squares, and a decoration
// that costs you a square you needed to read is not decoration.
export function drawCompassRose(){
  if(CELL < 40) return;
  const r = CELL*1.05;
  const cx = COLS*CELL - r*1.35, cy = r*1.35;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = '#4a3a26';
  ctx.fillStyle = '#4a3a26';
  ctx.lineWidth = Math.max(0.75, r*0.018);

  // graduated ring
  ctx.beginPath(); ctx.arc(0, 0, r*0.86, 0, Math.PI*2); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, r*0.78, 0, Math.PI*2); ctx.stroke();
  for(let i=0;i<32;i++){
    const a = (i/32)*Math.PI*2;
    const inner = (i%4===0) ? r*0.70 : r*0.75;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a)*inner, Math.sin(a)*inner);
    ctx.lineTo(Math.cos(a)*r*0.78, Math.sin(a)*r*0.78);
    ctx.stroke();
  }

  // four-point star, each arm a pair of triangles so it reads engraved
  for(let i=0;i<4;i++){
    const a = i*Math.PI/2 - Math.PI/2;
    const tip = r*0.66, waist = r*0.14;
    const ax = Math.cos(a), ay = Math.sin(a);
    const px = -ay, py = ax; // perpendicular
    ctx.beginPath();
    ctx.moveTo(ax*tip, ay*tip);
    ctx.lineTo(px*waist, py*waist);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.globalAlpha = 0.26; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(ax*tip, ay*tip);
    ctx.lineTo(-px*waist, -py*waist);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.globalAlpha = 0.14; ctx.fill();
  }

  // N
  ctx.globalAlpha = 0.34;
  ctx.font = `600 ${r*0.30}px Cinzel, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', 0, -r*0.80);
  ctx.restore();
}

export function clampMapPan(){
  const wrap = document.getElementById('boardWrap');
  const scaledW = canvas.offsetWidth * mapZoom, scaledH = canvas.offsetHeight * mapZoom;
  // The canvas is flex-centred inside the wrap and scales from its own top-left
  // (transform-origin:0 0), so its untransformed origin is NOT the wrap's
  // origin — it sits `offsetLeft/offsetTop` in. Clamping as though it were flush
  // left the far edge permanently out of reach: measured at 1280x720, the bottom
  // 91px could not be scrolled to at any zoom above ~1.36x, which on a phone is
  // more than a full row — a player's own back rank.
  const offX = canvas.offsetLeft, offY = canvas.offsetTop;
  // Visually the board spans [off + pan, off + pan + scaled]. To bring its far
  // edge to the wrap's far edge: pan = wrapSize - scaled - off. To bring its
  // near edge to the wrap's near edge: pan = -off. When the board is smaller
  // than the wrap there is nothing to pan to, so it stays where flex centred it.
  const limit = (off, wrapSize, scaled, pan) => {
    if(scaled <= wrapSize) return 0;
    return Math.max(wrapSize - scaled - off, Math.min(-off, pan));
  };
  mapPanX = limit(offX, wrap.clientWidth, scaledW, mapPanX);
  mapPanY = limit(offY, wrap.clientHeight, scaledH, mapPanY);
}

export function applyMapTransform(){
  clampMapPan();
  canvas.style.transform = `translate(${mapPanX}px, ${mapPanY}px) scale(${mapZoom})`;
}

canvas.addEventListener('pointerdown', (e)=>{
  try { canvas.setPointerCapture(e.pointerId); } catch(err) { /* not always available/needed — gesture tracking below still works without it */ }
  mapGesturePointers.set(e.pointerId, {x:e.clientX, y:e.clientY});
  mapGestureMoved = false;
  if(mapGesturePointers.size===1){
    mapPanStart = {x:e.clientX, y:e.clientY, panX:mapPanX, panY:mapPanY};
  } else if(mapGesturePointers.size===2){
    const pts = [...mapGesturePointers.values()];
    mapPinchStartDist = Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y);
    mapPinchStartZoom = mapZoom;
    mapPanStart = null; // a second finger landed — hand off from pan to pinch
  }
});

canvas.addEventListener('pointermove', (e)=>{
  if(!mapGesturePointers.has(e.pointerId)) return;
  mapGesturePointers.set(e.pointerId, {x:e.clientX, y:e.clientY});
  if(mapGesturePointers.size===2 && mapPinchStartDist){
    const pts = [...mapGesturePointers.values()];
    const dist = Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y);
    mapZoom = Math.max(MAP_MIN_ZOOM, Math.min(MAP_MAX_ZOOM, mapPinchStartZoom * (dist/mapPinchStartDist)));
    mapGestureMoved = true;
    applyMapTransform();
  } else if(mapGesturePointers.size===1 && mapPanStart){
    const dx = e.clientX-mapPanStart.x, dy = e.clientY-mapPanStart.y;
    if(Math.hypot(dx,dy) > 6){
      mapGestureMoved = true;
      mapPanX = mapPanStart.panX + dx;
      mapPanY = mapPanStart.panY + dy;
      applyMapTransform();
    }
  }
});

export function mapPointerEnd(e){
  mapGesturePointers.delete(e.pointerId);
  if(mapGesturePointers.size<2) mapPinchStartDist = null;
  if(mapGesturePointers.size===0) mapPanStart = null;
}
canvas.addEventListener('pointerup', mapPointerEnd);
canvas.addEventListener('pointercancel', mapPointerEnd);
canvas.addEventListener('dblclick', resetMapView); // quick reset for anyone who finds pinch fiddly

/* =========================================================
   TERRAIN PALETTE

   The board used to be light marks on a dark field — contours, cottage walls,
   roads and the seam were all lighter than the ground. An aged campaign map is
   the other way round: dark marks on light paper. Inverting that one
   relationship is what lets the battlefield belong to the same world as the
   parchment-and-brass UI around it, instead of being a dark rectangle sitting
   on top of it.

   It also fixes a real legibility failure. Measured against the old palette,
   a red unit on Open ground sat at contrast ratio 1.46, and under protanopia
   (red-green colour blindness, ~1 in 12 men) the perceptual difference was
   ΔE 3.3 — around the threshold where two colours are *just* distinguishable
   side by side, for small scattered dots that need roughly ΔE 11 to be found
   at all. Red units were effectively invisible on 66% of the board. Blue on
   Open was worse in one respect: contrast ratio 1.03, identical luminance,
   separated only by a hairline outline.

   The constraint that produced these values: for a red unit at L* 34 to reach
   contrast 2.5, terrain luminance has to be at least L* 60. That forces every
   terrain into a narrow light band, which means terrain can no longer be told
   apart by lightness — so it is told apart by hue and, crucially, by the shape
   cues each type already draws (hill contour and chevrons, plough furrows,
   woods canopies, cottage glyphs). Those glyphs are now load-bearing for
   accessibility rather than decoration: three terrain pairs are within ΔE 2 of
   each other under deuteranopia and rest entirely on their shapes.

   Worst case across all twelve unit/terrain pairs went from contrast 1.03 to
   2.98, and protanope ΔE from 3.3 to 30.9.

   This object is the single source of truth. The --map-* CSS custom properties
   that used to shadow it were read by nothing and had already drifted (--map-hill
   said #556b41 while the board drew #5a5636, and PLOUGHED_FIELD had no token at
   all), so they have been removed rather than left as a trap.
========================================================= */
// Values live in js/palette.js so the test suite can import them without a DOM.

// '#rrggbb' + alpha -> 'rgba(...)'. Lets the deployment tints and target
// highlights be DERIVED from the faction colours rather than being a second,
// hand-written copy of them — they were still the pre-inversion brick and slate
// after the palette changed, so the zone you were deploying into no longer
// matched the pieces you were putting in it.
export function hexA(hex, a){
  const h = hex.replace('#','');
  const [r,g,b] = [0,2,4].map(i=>parseInt(h.slice(i,i+2),16));
  return `rgba(${r},${g},${b},${a})`;
}

export function terrainColor(key){
  return TERRAIN_PALETTE[key];
}

// A faint, warm paper-grain texture, generated once and reused as a repeating
// pattern — gives the map a physical, aged-paper feel instead of a flat
// digital fill, at negligible per-frame cost since it's a single pattern fill.
export let PARCHMENT_TEXTURE_CACHE = null;
export function getParchmentTexturePattern(){
  if(PARCHMENT_TEXTURE_CACHE) return PARCHMENT_TEXTURE_CACHE;
  const tile = document.createElement('canvas');
  tile.width = 96; tile.height = 96;
  const tctx = tile.getContext('2d');
  const imgData = tctx.createImageData(96,96);
  for(let i=0;i<imgData.data.length;i+=4){
    // Seeded rather than random. The grain looks identical, but it makes the
    // whole board bit-reproducible between page loads — and since this pattern
    // is painted over the entire canvas, Math.random() here was previously
    // enough on its own to make every pixel of every screenshot differ.
    const v = 210 + Math.floor((seededRand(i)-0.5)*70);
    imgData.data[i] = v; imgData.data[i+1] = v-6; imgData.data[i+2] = v-18; imgData.data[i+3] = 12;
  }
  tctx.putImageData(imgData,0,0);
  PARCHMENT_TEXTURE_CACHE = ctx.createPattern(tile, 'repeat');
  return PARCHMENT_TEXTURE_CACHE;
}

// Small hand-drawn map-symbol glyphs, in the ink/brass palette, standing in
// for the old emoji icons (which render inconsistently across platforms and
// read as a placeholder rather than a deliberate mark on an aged map).
export function drawHillGlyph(cx, cy, cell, seed){
  // A soft double-peak contour, low-opacity — Hill already carries its own
  // fill colour and a rocky border around the whole landform, so this is a
  // light accent rather than the primary way hills read.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = BOARD_INK.hillGlyph;
  ctx.lineWidth = Math.max(1, cell*0.035);
  ctx.lineJoin = 'round';
  // Jittered per cell. Woods clusters and cottage clusters are both varied this
  // way; hills were the one landform stamped identically into every square, and
  // against a border that is deliberately hand-wobbled, a rubber-stamped
  // interior is exactly the thing that reads as machine-made.
  const j = (k, amt) => 1 + seededWobble((seed||0) + k) * amt;
  const w = cell*0.34*j(3, 0.22), h = cell*0.22*j(7, 0.30);
  ctx.beginPath();
  ctx.moveTo(-w, h*0.4);
  ctx.lineTo(-w*0.28*j(11, 0.35), -h*0.7*j(13, 0.25));
  ctx.lineTo(-w*0.02, -h*0.15*j(17, 0.40));
  ctx.lineTo(w*0.32*j(19, 0.35), -h*j(23, 0.20));
  ctx.lineTo(w, h*0.4);
  ctx.stroke();
  ctx.restore();
}

/* =========================================================
   TERRAIN RENDERING HELPERS
   The map is meant to read as geomorphic and analogue, not a rigid
   grid — the grid only matters for movement/LOS/combat range. These
   helpers group same-type terrain into connected regions and render
   them as one organic shape rather than a tile-by-tile stamp.
========================================================= */
export function findConnectedRegions(terrain, key){
  const h = terrain.length, w = terrain[0].length;
  const regions = [];
  const visited = new Set();
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++){
      if(terrain[y][x]!==key) continue;
      const k = x+','+y;
      if(visited.has(k)) continue;
      const region = [];
      const stack = [[x,y]];
      visited.add(k);
      while(stack.length){
        const [cx,cy] = stack.pop();
        region.push([cx,cy]);
        for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){
          const nx=cx+dx, ny=cy+dy;
          if(nx<0||nx>=w||ny<0||ny>=h) continue;
          const nk = nx+','+ny;
          if(visited.has(nk) || terrain[ny][nx]!==key) continue;
          visited.add(nk);
          stack.push([nx,ny]);
        }
      }
      regions.push(region);
    }
  }
  return regions;
}
export function seededWobble(seed){
  const v = Math.sin(seed*12.9898)*43758.5453;
  return (v - Math.floor(v)) - 0.5; // -0.5..0.5
}
export function seededRand(seed){ return seededWobble(seed) + 0.5; } // 0..1, same generator

// A faint repeating grass-blade texture for Open/Hill ground — cheap (one
// pattern fill covering the whole board) rather than per-tile stroke calls,
// which matters once Grand Strategy's 400-cell board is in play.
export let GRASS_TEXTURE_CACHE = null;
export function getGrassTexturePattern(){
  if(GRASS_TEXTURE_CACHE) return GRASS_TEXTURE_CACHE;
  const tile = document.createElement('canvas');
  const size = 72;
  tile.width = size; tile.height = size;
  const tctx = tile.getContext('2d');
  for(let i=0;i<26;i++){
    const bx = seededRand(i*7+1)*size, by = seededRand(i*13+2)*size;
    const len = 4 + seededRand(i*19+3)*6;
    const lean = (seededWobble(i*23+4))*len*0.7;
    const dark = seededWobble(i*29+5) > 0;
    tctx.strokeStyle = dark ? 'rgba(18,24,14,0.16)' : 'rgba(150,165,118,0.14)';
    tctx.lineWidth = 1.1;
    tctx.beginPath();
    tctx.moveTo(bx, by);
    tctx.quadraticCurveTo(bx+lean*0.5, by-len*0.6, bx+lean, by-len);
    tctx.stroke();
  }
  GRASS_TEXTURE_CACHE = ctx.createPattern(tile, 'repeat');
  return GRASS_TEXTURE_CACHE;
}

export function roundedBlobPath(ctx, x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}

// A cluster of small overlapping canopy shapes, standing in for a single flat
// tree-blob — a few individual tree crowns rather than one solid mass, in
// varied green tones for depth. Seeded per cell so it's stable across redraws.
export function drawTreeCanopyCluster(cx, cy, cellSize, seed){
  const shades = CANOPY;
  const n = 4 + Math.floor(seededRand(seed*3+1)*2); // 4-5 canopies
  for(let i=0;i<n;i++){
    const ang = seededRand(seed*11+i*17+1) * Math.PI*2;
    const dist = seededRand(seed*13+i*19+2) * cellSize*0.28;
    const px = cx + Math.cos(ang)*dist, py = cy + Math.sin(ang)*dist*0.8;
    const r = cellSize*(0.16 + seededRand(seed*7+i*23+3)*0.10);
    ctx.fillStyle = shades[i % shades.length];
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI*2);
    ctx.fill();
  }
}

// A loose cluster of small varied cottages standing in for one uniform
// building icon — a hamlet rather than a single house, roof tones and sizes
// jittered per building so no two tiles look identical. Base positions are
// fixed per cluster size (not fully random) so houses reliably separate
// rather than landing on top of each other, with a little seeded jitter on
// top for an organic, not-quite-uniform arrangement.
export function drawBuildingCluster(cx, cy, cellSize, seed){
  const roofColors = ['#8a4f36','#6b5847','#7a6248'];
  const n = 2 + Math.floor(seededRand(seed*5+1)*2); // 2-3 houses
  const basePositions = n===2
    ? [[-0.24,0.08],[0.24,-0.12]]
    : [[-0.28,0.16],[0.26,0.12],[0.02,-0.26]];
  for(let i=0;i<n;i++){
    const [bx,by] = basePositions[i];
    const jx = seededWobble(seed*9+i*29+1) * cellSize*0.06;
    const jy = seededWobble(seed*17+i*31+2) * cellSize*0.06;
    const px = cx + bx*cellSize + jx, py = cy + by*cellSize + jy;
    const scale = 0.60 + seededRand(seed*21+i*37+3)*0.24;
    const w = cellSize*0.30*scale, hWall = cellSize*0.20*scale, hRoof = cellSize*0.18*scale;
    ctx.save();
    ctx.translate(px, py);
    // Cottage walls stay light. On the old dark board they were the loudest
    // thing in a building cell; on light paper they read correctly as
    // whitewashed walls under a dark roof, which is the payoff of inverting.
    ctx.fillStyle = '#e9e4d6';
    ctx.globalAlpha = 0.9;
    ctx.fillRect(-w*0.55, -hWall*0.05, w*1.1, hWall*1.05);
    ctx.fillStyle = roofColors[(i+Math.floor(seed))%roofColors.length];
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(-w*0.68, -hWall*0.05);
    ctx.lineTo(0, -hRoof-hWall*0.05);
    ctx.lineTo(w*0.68, -hWall*0.05);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3a2f22';
    ctx.fillRect(-w*0.12, hWall*0.35, w*0.24, hWall*0.65);
    ctx.restore();
  }
}

export function draw(){
  const debugPanel = document.getElementById('aiDebugPanel');
  if(debugPanel && debugPanel.style.display==='block') renderAiDebugPanel();
  // canvas.width/height are BITMAP pixels while ctx carries the devicePixelRatio
  // scale, so clearing under the scaled transform covers dpr× the intended area.
  // Harmless while the base transform is a pure scale; becomes a real bug the
  // moment anything translates it. Clear in device space explicitly.
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.restore();
  const terrain = state.terrain;

  // base fill — road cells fill as open ground; Hill matches Open (elevation is
  // shown by its border, not a colour change); the ploughed-field/woods passes
  // paint over their own cells next.
  for(let y=0;y<ROWS;y++){
    const sy_ = sy(y);
    for(let x=0;x<COLS;x++){
      const key = terrain[y][x];
      ctx.fillStyle = terrainColor(key==='ROAD' ? 'OPEN' : key);
      ctx.fillRect(x*CELL,sy_*CELL,CELL,CELL);
    }
  }

  // Grass texture on Open/Hill ground — a repeating blade pattern clipped to
  // just those cells, giving the base ground some life instead of a flat
  // colour fill (ROAD counts as Open here too, matching the base fill above).
  ctx.save();
  ctx.beginPath();
  for(let y=0;y<ROWS;y++){
    for(let x=0;x<COLS;x++){
      const key = terrain[y][x];
      if(key==='OPEN' || key==='ROAD' || key==='HILL') ctx.rect(x*CELL, sy(y)*CELL, CELL, CELL);
    }
  }
  ctx.clip();
  ctx.fillStyle = getGrassTexturePattern();
  ctx.fillRect(0, 0, COLS*CELL, ROWS*CELL);
  ctx.restore();

  // Ploughed fields: wheat yellow with furrow lines along the field's long axis,
  // computed per contiguous group so a whole field reads as one shape.
  const ploughRegions = findConnectedRegions(terrain, 'PLOUGHED_FIELD');
  for(const region of ploughRegions){
    ctx.save();
    ctx.beginPath();
    for(const [x,y] of region) ctx.rect(x*CELL, sy(y)*CELL, CELL, CELL);
    ctx.clip();
    const screenYs = region.map(([,y])=>sy(y));
    const minX=Math.min(...region.map(c=>c[0])), maxX=Math.max(...region.map(c=>c[0]));
    const minSY=Math.min(...screenYs), maxSY=Math.max(...screenYs);
    const widthPx = (maxX-minX+1)*CELL, heightPx = (maxSY-minSY+1)*CELL;
    const horizontal = widthPx >= heightPx;
    ctx.strokeStyle = 'rgba(120,88,32,0.55)';
    ctx.lineWidth = Math.max(1, CELL*0.045);
    const spacing = CELL*0.24;
    if(horizontal){
      for(let ly=minSY*CELL; ly<(maxSY+1)*CELL; ly+=spacing){
        ctx.beginPath(); ctx.moveTo(minX*CELL,ly); ctx.lineTo((maxX+1)*CELL,ly); ctx.stroke();
      }
    } else {
      for(let lx=minX*CELL; lx<(maxX+1)*CELL; lx+=spacing){
        ctx.beginPath(); ctx.moveTo(lx,minSY*CELL); ctx.lineTo(lx,(maxSY+1)*CELL); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Woods: each cell is an inflated, jittered rounded blob; adjacent woods
  // cells overlap into one organic tree-mass instead of a grid of squares.
  // A cluster of individual canopy shapes is layered on top of each cell so
  // the mass reads as a stand of trees rather than one flat green blob.
  const woodsRegions = findConnectedRegions(terrain, 'WOODS');
  ctx.fillStyle = terrainColor('WOODS');
  for(const region of woodsRegions){
    for(const [x,y] of region){
      const sy_ = sy(y);
      const jx = seededWobble(x*13+y*71+1) * CELL*0.12;
      const jy = seededWobble(x*47+y*19+2) * CELL*0.12;
      const pad = CELL*0.10, rad = CELL*0.34;
      roundedBlobPath(ctx, x*CELL-pad+jx, sy_*CELL-pad+jy, CELL+pad*2, CELL+pad*2, rad);
      ctx.fill();
    }
  }
  for(const region of woodsRegions){
    for(const [x,y] of region){
      drawTreeCanopyCluster(x*CELL+CELL/2, sy(y)*CELL+CELL/2, CELL, x*31+y*53+7);
    }
  }

  // Roads: one gently-curved stroke per unique connection, not filling the
  // whole square. 90-degree turns pull their anchor toward the inside corner
  // instead of routing dead-through the cell centre, softening the bend. A
  // small deterministic wobble per edge gives a hand-drawn feel rather than
  // rigid geometry, and stays stable across redraws (not re-randomized).
  function roadPoint(x,y){ return { x:x*CELL+CELL/2, y:sy(y)*CELL+CELL/2 }; }
  const excluded = state.excludedRoadEdges || new Set();
  const roadConn = {};
  for(let y=0;y<ROWS;y++) for(let x=0;x<COLS;x++){
    if(terrain[y][x]!=='ROAD') continue;
    const list = [];
    for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){
      const nx=x+dx, ny=y+dy;
      if(!inBounds(nx,ny) || terrain[ny][nx]!=='ROAD') continue;
      const ekey = (x<nx || (x===nx && y<ny)) ? `${x},${y}-${nx},${ny}` : `${nx},${ny}-${x},${y}`;
      if(excluded.has(ekey)) continue;
      list.push({x:nx,y:ny});
    }
    roadConn[x+','+y] = list;
  }
  function roadAnchor(x,y){
    const list = roadConn[x+','+y] || [];
    const center = roadPoint(x,y);
    if(list.length !== 2) return center;
    const isOpposite = (list[0].x-x)===-(list[1].x-x) && (list[0].y-y)===-(list[1].y-y);
    if(isOpposite) return center; // straight through, no turn to soften
    const p1 = roadPoint(list[0].x,list[0].y), p2 = roadPoint(list[1].x,list[1].y);
    const midX=(p1.x+p2.x)/2, midY=(p1.y+p2.y)/2;
    const dirX=midX-center.x, dirY=midY-center.y;
    const len = Math.hypot(dirX,dirY) || 1;
    const pull = CELL*0.20;
    return { x:center.x+(dirX/len)*pull, y:center.y+(dirY/len)*pull };
  }
  ctx.strokeStyle = terrainColor('ROAD');
  ctx.lineWidth = Math.max(3, CELL*0.16);
  ctx.lineCap = 'round';
  const drawnEdges = new Set();
  for(let y=0;y<ROWS;y++){
    for(let x=0;x<COLS;x++){
      if(terrain[y][x]!=='ROAD') continue;
      const list = roadConn[x+','+y] || [];
      const a1 = roadAnchor(x,y);
      for(const n of list){
        const key = (x<n.x || (x===n.x && y<n.y)) ? `${x},${y}-${n.x},${n.y}` : `${n.x},${n.y}-${x},${y}`;
        if(drawnEdges.has(key)) continue;
        drawnEdges.add(key);
        const a2 = roadAnchor(n.x,n.y);
        const seed = x*17 + y*131 + n.x*29 + n.y*271;
        const wobble = seededWobble(seed) * CELL * 0.28;
        const dx=a2.x-a1.x, dy=a2.y-a1.y, len=Math.hypot(dx,dy)||1;
        const px=-dy/len, py=dx/len;
        const mx=(a1.x+a2.x)/2+px*wobble, my=(a1.y+a2.y)/2+py*wobble;
        ctx.beginPath(); ctx.moveTo(a1.x,a1.y); ctx.quadraticCurveTo(mx,my,a2.x,a2.y); ctx.stroke();
      }
      if(list.length===0){ const c = roadPoint(x,y); ctx.beginPath(); ctx.arc(c.x,c.y,CELL*0.08,0,Math.PI*2); ctx.fillStyle=terrainColor('ROAD'); ctx.fill(); }
    }
  }
  // Buildings: a full line from the building's own centre out to each adjacent
  // road (not a short stub from the road's side) — a building with roads on
  // two sides then reads as one continuous path passing through it, rather
  // than two stubs that stop short of each other with a visible gap between.
  // Set the stroke explicitly rather than inheriting whatever the road pass
  // above happened to leave behind. Relying on that inheritance meant any new
  // drawing pass inserted between the two silently restyled every one of these
  // connectors, with nothing to indicate why.
  ctx.strokeStyle = terrainColor('ROAD');
  ctx.lineWidth = Math.max(3, CELL*0.16); // identical to the road pass above
  ctx.lineCap = 'round';
  for(let y=0;y<ROWS;y++){
    for(let x=0;x<COLS;x++){
      if(terrain[y][x]!=='BUILDING') continue;
      const centre = roadPoint(x,y);
      for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){
        const nx=x+dx, ny=y+dy;
        if(!inBounds(nx,ny) || terrain[ny][nx]!=='ROAD') continue;
        const p2 = roadAnchor(nx,ny);
        ctx.beginPath();
        ctx.moveTo(centre.x, centre.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }
  }
  ctx.lineCap = 'butt';

  // Hills: same grass fill as Open — elevation reads through a light rocky
  // border traced around the outer edge of each connected hill mass, not
  // per-tile, so a cluster reads as one landform (matches the real boards).
  const hillRegions = findConnectedRegions(terrain, 'HILL');
  ctx.strokeStyle = BOARD_INK.hillContour;
  ctx.lineWidth = Math.max(2, CELL*0.09);
  ctx.lineCap = 'round';
  for(const region of hillRegions){
    const cellSet = new Set(region.map(([x,y])=>x+','+y));
    for(const [x,y] of region){
      for(const {dx,dy} of [{dx:0,dy:-1},{dx:0,dy:1},{dx:-1,dy:0},{dx:1,dy:0}]){
        const nx=x+dx, ny=y+dy;
        if(inBounds(nx,ny) && cellSet.has(nx+','+ny)) continue; // interior edge, no border needed
        const sy0 = sy(y);
        let p1,p2;
        if(dy===-1){
          const nsy = sy(y-1);
          if(nsy<sy0){ p1=[x*CELL,sy0*CELL]; p2=[(x+1)*CELL,sy0*CELL]; }
          else { p1=[x*CELL,(sy0+1)*CELL]; p2=[(x+1)*CELL,(sy0+1)*CELL]; }
        } else if(dy===1){
          const nsy = sy(y+1);
          if(nsy<sy0){ p1=[x*CELL,sy0*CELL]; p2=[(x+1)*CELL,sy0*CELL]; }
          else { p1=[x*CELL,(sy0+1)*CELL]; p2=[(x+1)*CELL,(sy0+1)*CELL]; }
        } else if(dx===-1){ p1=[x*CELL,sy0*CELL]; p2=[x*CELL,(sy0+1)*CELL]; }
        else { p1=[(x+1)*CELL,sy0*CELL]; p2=[(x+1)*CELL,(sy0+1)*CELL]; }
        const seed = x*31 + y*57 + dx*211 + dy*97;
        const wobble = seededWobble(seed) * CELL * 0.22;
        const mx=(p1[0]+p2[0])/2, my=(p1[1]+p2[1])/2;
        const perpX=-(p2[1]-p1[1]), perpY=(p2[0]-p1[0]);
        const plen = Math.hypot(perpX,perpY) || 1;
        const cx_ = mx+(perpX/plen)*wobble, cy_ = my+(perpY/plen)*wobble;
        ctx.beginPath(); ctx.moveTo(p1[0],p1[1]); ctx.quadraticCurveTo(cx_,cy_,p2[0],p2[1]); ctx.stroke();
      }
    }
  }
  ctx.lineCap = 'butt';

  // terrain icons: quick at-a-glance recognition for hill/building (woods/field
  // are already visually distinct via their new shapes/colour, no icon needed).
  // Hand-drawn in the ink/brass palette rather than emoji, which render
  // inconsistently across platforms and clash with the parchment-map tone.
  for(let y=0;y<ROWS;y++){
    for(let x=0;x<COLS;x++){
      const key = terrain[y][x];
      const cx_ = x*CELL+CELL/2, cyy = sy(y)*CELL+CELL/2;
      if(key==='HILL'){
        drawHillGlyph(cx_, cyy, CELL, x*31 + y*57 + 11);
      } else if(key==='BUILDING'){
        drawBuildingCluster(cx_, cyy, CELL, x*41+y*67+3);
      }
    }
  }

  // craters: every square Artillery has hit this match, above terrain, below units
  for(const c of state.craters){
    const cx = c.x*CELL+CELL/2, cy = sy(c.y)*CELL+CELL/2;
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#1a1710';
    ctx.beginPath(); ctx.arc(cx, cy, CELL*0.20, 0, Math.PI*2); ctx.fill();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#3a332a';
    ctx.beginPath(); ctx.arc(cx, cy, CELL*0.30, 0, Math.PI*2); ctx.fill();
    ctx.restore();
  }

  // grid
  ctx.strokeStyle = BOARD_INK.grid;
  ctx.lineWidth = 1;
  for(let x=0;x<=COLS;x++){ ctx.beginPath(); ctx.moveTo(x*CELL,0); ctx.lineTo(x*CELL,ROWS*CELL); ctx.stroke(); }
  for(let y=0;y<=ROWS;y++){ ctx.beginPath(); ctx.moveTo(0,y*CELL); ctx.lineTo(COLS*CELL,y*CELL); ctx.stroke(); }

  // The join between the two physical boards, drawn as a crease in the paper
  // rather than a dashed rule: a soft shadow on one side of the fold, a
  // catch-light on the other, and a broken ink line down the middle. It is a
  // real seam between two sheets pushed together, so it should read as one.
  drawBoardSeam(HALF_COLS*CELL, ROWS*CELL);
  if(state.boardMode === 'grand'){
    // Grand Strategy is a 2x2 of boards, so there is a horizontal join too.
    drawBoardSeam(HALF_COLS*CELL, COLS*CELL, true);
  }

  // deployment zone tint during deploy phase (Blue = top rows, Red = bottom rows;
  // depth is 2 for a standard match, 3 for Grand Strategy — see attemptDeployAt)
  if(state.phase==='deploy'){
    const deployRows = state.boardMode==='grand' ? 3 : 2;
    const blueTop = Math.min(sy(0), sy(deployRows-1));
    const redTop  = Math.min(sy(ROWS-deployRows), sy(ROWS-1));
    // A flat wash is the wrong instrument on a light board. Strong enough to
    // see, it drags every terrain in the zone toward one colour — measured, it
    // compressed two terrain types from 44 apart to 39. Weak enough not to, and
    // the red zone shifted the ground by 14 RGB units, which is invisible.
    // So: a very light wash to say "something is different here", and a drawn
    // boundary in the faction colour to say *what*. The line carries the
    // meaning and costs the terrain underneath it nothing.
    for(const [top, colour] of [[blueTop, FACTION_COLOR.blue], [redTop, FACTION_COLOR.red]]){
      ctx.save();
      ctx.fillStyle = hexA(colour, 0.055);
      ctx.fillRect(0, top*CELL, COLS*CELL, deployRows*CELL);
      // The inner edge of the zone — the line a player actually needs.
      const innerY = (top === blueTop) ? (top + deployRows)*CELL : top*CELL;
      ctx.strokeStyle = hexA(colour, 0.75);
      ctx.lineWidth = Math.max(1.5, CELL*0.045);
      ctx.setLineDash([CELL*0.30, CELL*0.20]);
      ctx.beginPath();
      ctx.moveTo(0, innerY); ctx.lineTo(COLS*CELL, innerY);
      ctx.stroke();
      ctx.restore();
    }
  }

  // movement / target highlights
  if(highlightCells && highlightCells.length){
    for(const c of highlightCells){
      ctx.fillStyle = c.kind==='move' ? BOARD_INK.moveHighlight : c.kind==='charge' ? 'rgba(224,110,30,0.5)' : hexA(FACTION_COLOR.red, 0.42);
      ctx.fillRect(c.x*CELL+3, sy(c.y)*CELL+3, CELL-6, CELL-6);
    }
  }

  // drag-and-drop hover cell during deployment
  if(dragState && dragState.dragging && dragState.hoverCell){
    ctx.save();
    ctx.fillStyle = 'rgba(184,147,79,0.5)';
    ctx.fillRect(dragState.hoverCell.x*CELL+2, sy(dragState.hoverCell.y)*CELL+2, CELL-4, CELL-4);
    ctx.strokeStyle = 'rgba(46,36,21,0.85)'; ctx.lineWidth=2;
    ctx.strokeRect(dragState.hoverCell.x*CELL+2, sy(dragState.hoverCell.y)*CELL+2, CELL-4, CELL-4);
    ctx.restore(); // this pass used to leak lineWidth:2 into everything after it
  }

  // who's firing/fighting whom — fades out on its own after a couple of seconds
  if(activeActionLine && Date.now() < activeActionLine.expiresAt){
    const ln = activeActionLine;
    const fx = ln.fromX*CELL+CELL/2, fy = sy(ln.fromY)*CELL+CELL/2;
    const tx = ln.toX*CELL+CELL/2, ty = sy(ln.toY)*CELL+CELL/2;
    const remaining = (ln.expiresAt - Date.now()) / 3800;
    const alpha = Math.max(0, Math.min(1, remaining*2.2)); // hold steady, then fade in the last stretch
    ctx.save();
    ctx.strokeStyle = ln.color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = Math.max(2, CELL*0.06);
    if(ln.dashed) ctx.setLineDash([CELL*0.12, CELL*0.10]);
    ctx.beginPath(); ctx.moveTo(fx,fy); ctx.lineTo(tx,ty); ctx.stroke();
    ctx.setLineDash([]);
    // arrowhead at the target end
    const ang = Math.atan2(ty-fy, tx-fx);
    const ah = CELL*0.16;
    ctx.beginPath();
    ctx.moveTo(tx,ty);
    ctx.lineTo(tx-ah*Math.cos(ang-Math.PI/7), ty-ah*Math.sin(ang-Math.PI/7));
    ctx.lineTo(tx-ah*Math.cos(ang+Math.PI/7), ty-ah*Math.sin(ang+Math.PI/7));
    ctx.closePath();
    ctx.fillStyle = ln.color;
    ctx.fill();
    ctx.restore();
  }

  // units — stacked squares (doubled infantry) are offset so both are visible
  const stackGroups = {};
  for(const u of state.units){
    if(u.removed) continue;
    const key = u.x+','+u.y;
    (stackGroups[key] = stackGroups[key] || []).push(u);
  }
  const STACK_OFFSETS = [{dx:-0.15,dy:-0.15,scale:0.72},{dx:0.15,dy:0.15,scale:0.72}];
  // Drawn BEFORE the units. It is decoration, and this branch's whole argument
  // is that pieces must out-shout decoration — a compass painted over a unit in
  // the top-right corner (which is inside a deployment zone) contradicts that.
  drawCompassRose();

  for(const key in stackGroups){
    const list = stackGroups[key];
    if(list.length===1){ drawUnit(list[0]); }
    else if(list.length===2 && (list[0].type==='INFANTRY'||list[0].type==='GUARD') && (list[1].type==='INFANTRY'||list[1].type==='GUARD')){
      drawColumnUnitPair(list[0], list[1]);
    }
    else { list.forEach((u,i)=> drawUnit(u, STACK_OFFSETS[i % STACK_OFFSETS.length])); }
  }

  // muzzle smoke: lingers around a gun from the moment it fires until its side's next turn
  for(const u of state.units){
    if(u.removed || !u.smokeActive) continue;
    const vp = getUnitVisualPos(u);
    const cx = vp.x*CELL+CELL/2, cy = sy(vp.y)*CELL+CELL/2;
    ctx.save();
    ctx.fillStyle = BOARD_INK.smokeMuzzle;
    [[-0.22,-0.30,0.16],[0.10,-0.36,0.13],[0.28,-0.18,0.11]].forEach(([ox,oy,r])=>{
      // 0.60, not 0.45. Muzzle smoke is how a player sees which gun has already
      // fired this round, and at the old value it measured 1.00-1.41:1 against
      // the light board — on ploughed field, identical luminance to the ground.
      // This puts it at the same 2.6-3.5:1 the crater beside it already had.
      ctx.globalAlpha = 0.60;
      ctx.beginPath(); ctx.arc(cx+ox*CELL, cy+oy*CELL, r*CELL, 0, Math.PI*2); ctx.fill();
    });
    ctx.restore();
  }

  // death markers: skull holds for a beat, then fades into drifting smoke
  const now = Date.now();
  for(const d of deathEffects){
    const elapsed = now - d.startTime;
    const cx = d.x*CELL+CELL/2, cy = sy(d.y)*CELL+CELL/2;
    if(elapsed < DEATH_SKULL_MS){
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.font = Math.floor(CELL*0.5)+'px sans-serif';
      ctx.fillText('\u{1F480}', cx, cy);
      ctx.restore();
    } else {
      const smokeT = (elapsed - DEATH_SKULL_MS) / DEATH_SMOKE_MS; // 0..1
      const fade = 1 - smokeT;
      ctx.save();
      ctx.fillStyle = BOARD_INK.smokeDeath;
      [[-0.15,-0.1,0.18],[0.15,-0.15,0.15],[0,0.05,0.20]].forEach(([ox,oy,r])=>{
        ctx.globalAlpha = 0.55*fade;
        const drift = smokeT*0.25;
        ctx.beginPath(); ctx.arc(cx+ox*CELL, cy+(oy-drift)*CELL, (r+smokeT*0.15)*CELL, 0, Math.PI*2); ctx.fill();
      });
      ctx.restore();
    }
  }

  // vignette: a soft darkening toward the board's outer edge, so the map reads
  // as a physical object sitting on a table rather than a flat filled rectangle
  const vw = COLS*CELL, vh = ROWS*CELL;
  ctx.fillStyle = getParchmentTexturePattern();
  ctx.fillRect(0, 0, vw, vh);
  const vignette = ctx.createRadialGradient(vw/2, vh/2, Math.min(vw,vh)*0.35, vw/2, vh/2, Math.hypot(vw,vh)*0.62);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, BOARD_INK.vignette);
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, vw, vh);
}

