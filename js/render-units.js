import { CANOPY, MARKER_CASING, MARKER_OUTLINE, SELECT_CASING, SELECT_RING } from './palette.js';
import { CELL, SIDES, SIDE_COLOR, UNIT_TYPES, state } from './data-core.js';
import { isConcealedFromEnemy } from './engine-rules.js';
import { ctx, getUnitVisualPos, seededRand, sy } from './render-board.js';

export const UNIT_IMAGE_DATA = {
  cannon_red: 'assets/icons/cannon_red.png',
  cannon_blue: 'assets/icons/cannon_blue.png',
  brig_wellington: 'assets/brigadiers/brig_wellington.jpg',
  brig_uxbridge: 'assets/brigadiers/brig_uxbridge.jpg',
  brig_thomasgraham: 'assets/brigadiers/brig_thomasgraham.jpg',
  brig_soult: 'assets/brigadiers/brig_soult.jpg',
  brig_murat: 'assets/brigadiers/brig_murat.jpg',
  brig_napoleon: 'assets/brigadiers/brig_napoleon.jpg'
};
export const UNIT_IMAGES = {};
export const BRIGADIER_PORTRAIT_KEY = {
  'Wellington': 'brig_wellington',
  'Uxbridge': 'brig_uxbridge',
  'Thomas Graham': 'brig_thomasgraham',
  'Napoleon': 'brig_napoleon',
  'Soult': 'brig_soult',
  'Murat': 'brig_murat',
};
for(const key in UNIT_IMAGE_DATA){
  const img = new Image();
  img.src = UNIT_IMAGE_DATA[key];
  UNIT_IMAGES[key] = img;
}

// Regiment portraits imported from the TravelBattle Hub Archive (Infantry/Guard/Cavalry).
export const REGIMENT_IMAGE_DATA = {
  'b-guard-1': 'assets/portraits/b-guard-1.jpg',
  'b-guard-2': 'assets/portraits/b-guard-2.jpg',
  'b-inf-95rifles': 'assets/portraits/b-inf-95rifles.jpg',
  'b-inf-corsican': 'assets/portraits/b-inf-corsican.jpg',
  'b-inf-44th': 'assets/portraits/b-inf-44th.jpg',
  'b-inf-28th': 'assets/portraits/b-inf-28th.jpg',
  'b-inf-3rdfg': 'assets/portraits/b-inf-3rdfg.jpg',
  'b-inf-brunswick': 'assets/portraits/b-inf-brunswick.jpg',
  'b-hcav-greys': 'assets/portraits/b-hcav-greys.jpg',
  'b-hcav-blues': 'assets/portraits/b-hcav-blues.jpg',
  'b-lcav-10th': 'assets/portraits/b-lcav-10th.jpg',
  'b-lcav-15th': 'assets/portraits/b-lcav-15th.jpg',
  'f-guard-1er': 'assets/portraits/f-guard-1er.jpg',
  'f-guard-2e': 'assets/portraits/f-guard-2e.jpg',
  'f-inf-9elegere': 'assets/portraits/f-inf-9elegere.jpg',
  'f-inf-17elegere': 'assets/portraits/f-inf-17elegere.jpg',
  'f-inf-1erligne': 'assets/portraits/f-inf-1erligne.jpg',
  'f-inf-4eligne': 'assets/portraits/f-inf-4eligne.jpg',
  'f-inf-45eligne': 'assets/portraits/f-inf-45eligne.jpg',
  'f-inf-105eligne': 'assets/portraits/f-inf-105eligne.jpg',
  'f-hcav-cuirassiers': 'assets/portraits/f-hcav-cuirassiers.jpg',
  'f-hcav-carabiniers': 'assets/portraits/f-hcav-carabiniers.jpg',
  'f-lcav-7e': 'assets/portraits/f-lcav-7e.jpg',
  'f-lcav-11e': 'assets/portraits/f-lcav-11e.jpg'
};
for(const key in REGIMENT_IMAGE_DATA){
  const img = new Image();
  img.src = REGIMENT_IMAGE_DATA[key];
  UNIT_IMAGES[key] = img;
}
// Maps a unit's historicalName straight to its Hub Archive portrait id.
export const REGIMENT_PORTRAIT_KEY = {
  '42nd Black Watch': 'b-guard-1',
  '92nd Gordon Highlanders': 'b-guard-2',
  '95th Rifles': 'b-inf-95rifles',
  'Corsican Rangers': 'b-inf-corsican',
  '44th East Essex': 'b-inf-44th',
  '28th North Gloucestershire': 'b-inf-28th',
  '3rd Regiment of Foot Guards': 'b-inf-3rdfg',
  'Brunswick Oels Jägers': 'b-inf-brunswick',
  'Scots Greys': 'b-hcav-greys',
  'Royal Horse Guards – The Blues': 'b-hcav-blues',
  '10th Hussars': 'b-lcav-10th',
  '15th Hussars': 'b-lcav-15th',
  '1er Grenadiers à Pied': 'f-guard-1er',
  '2e Grenadiers à Pied': 'f-guard-2e',
  '9e Légère': 'f-inf-9elegere',
  '17e Légère': 'f-inf-17elegere',
  '1er Ligne': 'f-inf-1erligne',
  '4e Ligne': 'f-inf-4eligne',
  '45e Ligne': 'f-inf-45eligne',
  '105e Ligne': 'f-inf-105eligne',
  '5e Cuirassiers': 'f-hcav-cuirassiers',
  'Carabiniers-à-Cheval': 'f-hcav-carabiniers',
  '7e Hussards': 'f-lcav-7e',
  '11e Hussards': 'f-lcav-11e',
};

// Small gold asterisk badge, positioned in a unit's corner — marks Guard Infantry
// and Heavy Cavalry as the "upgraded" tier, replacing the old ring/reroll-star convention.
export function drawGoldAsterisk(size, ox, oy){
  ctx.save();
  ctx.translate(ox, oy);
  ctx.strokeStyle = '#c9a227';
  ctx.lineWidth = Math.max(1.4, size*0.045);
  ctx.lineCap = 'round';
  const r = size*0.13;
  for(let i=0;i<3;i++){
    const a = (i/3)*Math.PI;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a)*r, Math.sin(a)*r);
    ctx.lineTo(-Math.cos(a)*r, -Math.sin(a)*r);
    ctx.stroke();
  }
  ctx.restore();
}

// 10 men, 2 ranks of 5 — the standard Infantry/Guard footprint.
export function drawInfantryDots(size){
  size *= 1.4; // enlarged for legibility
  const dotR = size*0.062, spX = size*0.155, spY = size*0.20;
  for(let row=0; row<2; row++) for(let col=0; col<5; col++){
    const dx=(col-2)*spX, dy=(row-0.5)*spY;
    ctx.beginPath(); ctx.arc(dx,dy,dotR,0,Math.PI*2); ctx.fill(); ctx.stroke();
  }
}
// Square formation: the same 10 men, rearranged into an actual square perimeter.
export function drawInfantrySquareDots(size){
  size *= 1.4; // enlarged for legibility
  const dotR = size*0.062, half = size*0.25;
  const pos = [];
  for(let i=0;i<4;i++) pos.push([-half + i*(half*2/3), -half]);
  for(let i=0;i<4;i++) pos.push([-half + i*(half*2/3), half]);
  pos.push([-half,0]); pos.push([half,0]);
  pos.forEach(([dx,dy])=>{
    ctx.beginPath(); ctx.arc(dx,dy,dotR,0,Math.PI*2); ctx.fill(); ctx.stroke();
  });
}
// Attack Column: 20 men, 4 ranks of 5 — two Infantry/Guard units fighting as one mass.
export function drawColumnDots(size){
  size *= 1.4; // enlarged for legibility
  const dotR = size*0.052, spX = size*0.15, spY = size*0.15;
  for(let row=0; row<4; row++) for(let col=0; col<5; col++){
    const dx=(col-2)*spX, dy=(row-1.5)*spY;
    ctx.beginPath(); ctx.arc(dx,dy,dotR,0,Math.PI*2); ctx.fill(); ctx.stroke();
  }
}
// Cavalry: 3 chevrons, one per horseman in the unit.
export function drawCavalryChevrons(size){
  size *= 1.4; // enlarged for legibility
  const chevR = size*0.15;
  const pts = [[-size*0.20,size*0.05],[size*0.20,size*0.05],[0,-size*0.20]];
  pts.forEach(([dx,dy])=>{
    ctx.save(); ctx.translate(dx,dy);
    ctx.beginPath();
    ctx.moveTo(0,-chevR); ctx.lineTo(chevR*0.85,chevR*0.7); ctx.lineTo(0,chevR*0.25); ctx.lineTo(-chevR*0.85,chevR*0.7);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  });
}
export const CANNON_SILHOUETTE_CACHE = {};
// Builds (and caches) a solid-white silhouette of a cannon image, used to paint a thin
// outline around it — the PNG has transparency so a normal stroke() has nothing to grab.
export function getCannonSilhouette(img, key){
  const cached = CANNON_SILHOUETTE_CACHE[key];
  if(cached && cached.width===img.naturalWidth) return cached;
  const off = document.createElement('canvas');
  off.width = img.naturalWidth; off.height = img.naturalHeight;
  const octx = off.getContext('2d');
  octx.drawImage(img, 0, 0);
  octx.globalCompositeOperation = 'source-in';
  // The halo painted in 8 offsets around the cannon PNG. White was correct on
  // the old dark board and is 1.6:1 on the new pale one — this is the artillery
  // equivalent of the marker casing, so it uses the same idea inverted: dark.
  octx.fillStyle = '#2a1f12';
  octx.fillRect(0, 0, off.width, off.height);
  CANNON_SILHOUETTE_CACHE[key] = off;
  return off;
}
export function drawCannonImage(size, side){
  const key = side===SIDES.RED ? 'cannon_red' : 'cannon_blue';
  const img = UNIT_IMAGES[key];
  if(img && img.complete && img.naturalWidth>0){
    const h = size*0.95*0.85, w = h*(img.naturalWidth/img.naturalHeight); // 15% smaller
    const silhouette = getCannonSilhouette(img, key);
    const outlinePx = Math.max(1, size*0.02);
    const offsets = [[-1,0],[1,0],[0,-1],[0,1],[-0.7,-0.7],[0.7,-0.7],[-0.7,0.7],[0.7,0.7]];
    offsets.forEach(([ox,oy])=>{
      ctx.drawImage(silhouette, -w/2+ox*outlinePx, -h/2+oy*outlinePx, w, h);
    });
    ctx.drawImage(img, -w/2, -h/2, w, h);
  } else {
    // fallback while the image decodes (rare — local base64 data URIs resolve almost immediately)
    ctx.beginPath(); ctx.moveTo(0,-size*0.35); ctx.lineTo(size*0.35,0); ctx.lineTo(0,size*0.35); ctx.lineTo(-size*0.35,0);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}
export function drawBrigadierPortrait(size, u, isSel){
  const key = BRIGADIER_PORTRAIT_KEY[u.historicalName];
  const img = key ? UNIT_IMAGES[key] : null;
  if(img && img.complete && img.naturalWidth>0){
    const s = size*0.92, r = s*0.12;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-s/2+r,-s/2); ctx.arcTo(s/2,-s/2,s/2,s/2,r); ctx.arcTo(s/2,s/2,-s/2,s/2,r);
    ctx.arcTo(-s/2,s/2,-s/2,-s/2,r); ctx.arcTo(-s/2,-s/2,s/2,-s/2,r); ctx.closePath();
    ctx.clip();
    ctx.drawImage(img, -s/2,-s/2,s,s);
    ctx.restore();
    if(isSel){
      ctx.strokeStyle = '#f4e9c9'; ctx.lineWidth = Math.max(2, size*0.09);
      ctx.beginPath();
      ctx.moveTo(-s/2+r,-s/2); ctx.arcTo(s/2,-s/2,s/2,s/2,r); ctx.arcTo(s/2,s/2,-s/2,s/2,r);
      ctx.arcTo(-s/2,s/2,-s/2,-s/2,r); ctx.arcTo(-s/2,-s/2,s/2,-s/2,r); ctx.closePath();
      ctx.stroke();
    }
    ctx.strokeStyle = u.side===SIDES.RED ? '#b9c2c9' : '#c9a227'; ctx.lineWidth = Math.max(1.5, size*0.05);
    ctx.beginPath();
    ctx.moveTo(-s/2+r,-s/2); ctx.arcTo(s/2,-s/2,s/2,s/2,r); ctx.arcTo(s/2,s/2,-s/2,s/2,r);
    ctx.arcTo(-s/2,s/2,-s/2,-s/2,r); ctx.arcTo(-s/2,-s/2,s/2,-s/2,r); ctx.closePath();
    ctx.stroke();
    return true; // portrait drawn
  }
  return false; // no match or not yet loaded — caller falls back to the star
}

export function drawUnit(u, off){
  off = off || {dx:0, dy:0, scale:1};
  const vp = getUnitVisualPos(u);
  const cx = vp.x*CELL+CELL/2 + off.dx*CELL, cy = sy(vp.y)*CELL+CELL/2 + off.dy*CELL;
  const t = UNIT_TYPES[u.type];
  const isSel = state.selectedUnitId===u.id;
  const col = SIDE_COLOR[u.side];
  const size = CELL*0.62*off.scale; // common scale basis for the new marker drawing functions
  const r = CELL*0.30*off.scale;    // legacy radius, still used by the Brigadier star fallback

  const concealed = isConcealedFromEnemy(u);

  // Selection is drawn as a ring around the SQUARE, not as a recolour of the
  // marker's own outline. The outline can't carry it: on light paper a light
  // ring vanishes into the ground, and a dark one merges with the dark faction
  // colours. A ring has room for both — see drawSelectionRing.
  //
  // Selection is drawn as a ring around the SQUARE, not as a recolour of the
  // marker's own outline. The outline can't carry it: on light paper a light
  // ring vanishes into the ground, and a dark one merges with the dark faction
  // colours. A ring has room for both — see drawSelectionRing.
  //
  // Drawn HERE, above the Brigadier branch, because that branch returns early
  // for any Brigadier with a portrait — which is all six of them. Below it, the
  // ring never drew for the three most important pieces on each side, and their
  // selection fell back to a pale stroke measuring under 2:1. This is the ONLY
  // call in this function; moving it up here is what makes it reachable for
  // Brigadiers, so do not re-add one after the branch.
  if(isSel) drawSelectionRing(cx, cy);

  // Brigadier: portrait photo instead of a drawn shape (falls back to the star below if unmatched).
  if(t.key==='BRIGADIER'){
    ctx.save();
    ctx.translate(cx,cy);
    ctx.globalAlpha = concealed ? 0.55 : 1;
    const drew = drawBrigadierPortrait(size, u, isSel);
    ctx.globalAlpha = 1;
    ctx.restore();
    if(drew){
      // The same decorations every other marker gets. Skipping them here meant
      // a Brigadier never showed a turned-around pip at all, and never showed
      // that it was hiding in woods.
      drawMarkerDecorations(u, t, cx, cy, size, concealed);
      return;
    }
    // fall through to the star shape below if no portrait was available
  }

  // Infantry/Guard/Cavalry always use the dots/chevrons on the board — regiment
  // portraits are shown only in the unit overlay panel (see unitPortrait rendering
  // below), not here. Kept that way deliberately: the historical portraits are a
  // nice touch on selection, but on the board the dot/chevron silhouette is what
  // actually reads at a glance, especially once units are stacked or mid-formation.

  ctx.save();
  ctx.translate(cx,cy);
  ctx.globalAlpha = concealed ? 0.55 : 1;
  if(concealed) ctx.setLineDash(concealDash(size));

  const shape = () => {
    if(t.key==='INFANTRY' || t.key==='GUARD'){
      if(u.formation==='square') drawInfantrySquareDots(size);
      else drawInfantryDots(size);
    } else if(t.key==='HEAVY_CAV' || t.key==='LIGHT_CAV'){
      drawCavalryChevrons(size);
    } else if(t.isArtillery){
      drawCannonImage(size, u.side);
    } else if(t.key==='BRIGADIER'){
      // star fallback (no historical portrait match)
      ctx.beginPath();
      for(let i=0;i<5;i++){
        const ang = -Math.PI/2 + i*(2*Math.PI/5);
        const ang2 = ang + Math.PI/5;
        ctx.lineTo(Math.cos(ang)*r, Math.sin(ang)*r);
        ctx.lineTo(Math.cos(ang2)*r*0.45, Math.sin(ang2)*r*0.45);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  };

  // Two-pass casing. A single outline colour cannot separate a dark faction
  // marker from BOTH pale open ground and the dark tree canopies drawn in
  // woods — measured, a red unit on a canopy disc was 1.01:1, worse than
  // anything the palette change set out to fix. A pale casing laid under the
  // dark outline makes the marker's contrast independent of what it stands on.
  ctx.fillStyle = col;
  ctx.strokeStyle = MARKER_CASING;
  ctx.lineWidth = outlineWidth(size) * 3.1;
  shape();
  ctx.strokeStyle = MARKER_OUTLINE;
  ctx.lineWidth = outlineWidth(size);
  shape();

  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.restore();

  drawMarkerDecorations(u, t, cx, cy, size, concealed);
}

/**
 * The overlays every marker gets regardless of how its body was drawn: the
 * concealment veil, the Guard/Heavy tier badge, and the turned-around pip.
 *
 * Extracted because the Brigadier portrait path returns early, and every
 * Brigadier has a portrait — so all three of these silently never drew for the
 * three most important pieces on each side.
 */
export function drawMarkerDecorations(u, t, cx, cy, size, concealed){
  // Concealment is only ever granted by standing in woods, so a hidden unit
  // should read as being BEHIND the trees rather than as a faded counter.
  if(concealed) drawConcealmentVeil(cx, cy, size, u.x*31 + u.y*57);

  // Guard / Heavy Cavalry tier marker — gold asterisk in the corner
  if((t.key==='GUARD') || (t.key==='HEAVY_CAV')){
    drawGoldAsterisk(size, cx + size*0.36, cy - size*0.34);
  }

  // status pip: turned-around indicator, kept clear of the guard/heavy asterisk corner
  if(u.turnOnly){
    ctx.save();
    ctx.fillStyle = '#c9a24a';
    ctx.beginPath(); ctx.arc(cx-size*0.36, cy-size*0.34, statusPipRadius(size), 0, Math.PI*2); ctx.fill();
    ctx.restore();
  }
}

// Attack Column: two Infantry/Guard units sharing a square, drawn as a single
// combined 20-man mass (4 ranks of 5) rather than two overlapping icons.
export function drawColumnUnitPair(u1, u2){
  const vp = getUnitVisualPos(u1);
  const cx = vp.x*CELL+CELL/2, cy = sy(vp.y)*CELL+CELL/2;
  const isSel = state.selectedUnitId===u1.id || state.selectedUnitId===u2.id;
  const col = SIDE_COLOR[u1.side];
  const size = CELL*0.66;
  const concealed = isConcealedFromEnemy(u1) || isConcealedFromEnemy(u2);

  if(isSel) drawSelectionRing(cx, cy);

  ctx.save();
  ctx.translate(cx,cy);
  ctx.globalAlpha = concealed ? 0.55 : 1;
  if(concealed) ctx.setLineDash(concealDash(size));
  // Same two-tone casing as a single marker — see drawUnit.
  ctx.fillStyle = col;
  ctx.strokeStyle = MARKER_CASING;
  ctx.lineWidth = outlineWidth(size) * 3.1;
  drawColumnDots(size);
  ctx.strokeStyle = MARKER_OUTLINE;
  ctx.lineWidth = outlineWidth(size);
  drawColumnDots(size);
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.restore();

  // An Attack Column can be concealed too; it was previously left with opacity
  // only, which the single-marker path had already moved past.
  if(concealed) drawConcealmentVeil(cx, cy, size, u1.x*31 + u1.y*57);

  if(u1.type==='GUARD' || u2.type==='GUARD'){
    drawGoldAsterisk(size, cx + size*0.34, cy - size*0.36);
  }
  if(u1.turnOnly || u2.turnOnly){
    ctx.save();
    ctx.fillStyle = '#c9a24a';
    ctx.beginPath(); ctx.arc(cx-size*0.34, cy-size*0.36, statusPipRadius(size), 0, Math.PI*2); ctx.fill();
    ctx.restore();
  }
}

/**
 * A ring around the selected square. Two strokes: an ink casing that separates
 * it from the pale board, and a brass ring inside that separates it from the
 * dark faction colours. One colour cannot do both — the previous single pale
 * stroke measured 1.32:1 against a road square, i.e. invisible.
 */
export function drawSelectionRing(cx, cy){
  const r = CELL*0.44;
  const w = Math.max(1.5, CELL*0.055);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = SELECT_CASING;
  ctx.lineWidth = w*1.9;
  roundedSquarePath(r, CELL*0.16);
  ctx.stroke();
  ctx.strokeStyle = SELECT_RING;
  ctx.lineWidth = w;
  roundedSquarePath(r, CELL*0.16);
  ctx.stroke();
  ctx.restore();
}

function roundedSquarePath(r, k){
  ctx.beginPath();
  ctx.moveTo(-r+k, -r);
  ctx.arcTo( r, -r,  r,  r, k);
  ctx.arcTo( r,  r, -r,  r, k);
  ctx.arcTo(-r,  r, -r, -r, k);
  ctx.arcTo(-r, -r,  r, -r, k);
  ctx.closePath();
}

/**
 * Foliage drawn over a concealed unit, seeded by board position so it is
 * stable frame to frame.
 *
 * Deliberately kept to the PERIPHERY and at low opacity. An earlier version
 * scattered canopy discs across the whole marker, which put 1.01:1 contrast
 * over the very piece the owning player still has to be able to find — the
 * unit was hidden from its owner, not merely concealed from the enemy.
 */
export function drawConcealmentVeil(cx, cy, size, seed){
  ctx.save();
  ctx.translate(cx, cy);
  const leaves = 3;
  for(let i=0;i<leaves;i++){
    const a = (seededRand(seed + i*17) * Math.PI*2);
    // Pushed out past the marker's own radius so the leaves break its edge
    // rather than covering its middle.
    const d = size*(0.40 + seededRand(seed + i*29)*0.16);
    const rr = size*(0.17 + seededRand(seed + i*41)*0.11);
    ctx.globalAlpha = 0.30 + seededRand(seed + i*53)*0.12;
    ctx.fillStyle = CANOPY[i % CANOPY.length];
    ctx.beginPath();
    ctx.arc(Math.cos(a)*d, Math.sin(a)*d, rr, 0, Math.PI*2);
    ctx.fill();
  }
  ctx.restore();
}

/* =========================================================
   MARKER SCALE HELPERS

   These used to be fixed pixel values, which is fine at the 68px cells a
   desktop board gets and destructive at the ~19px cells a phone gets. A 3px
   selection stroke around a 2px-wide dot doesn't highlight the marker, it
   replaces it; a 5px status pip covers nearly half the cell.

   Everything here is expressed as a fraction of `size` (the marker's drawing
   box, itself derived from CELL), with a floor so nothing vanishes entirely.
   The fractions are set so the values match the old constants at desktop
   scale — this changes small cells and leaves large ones alone.
========================================================= */
export function statusPipRadius(size){
  return Math.max(1.5, size*0.12);   // was a flat 5
}
export function selectionStrokeWidth(size){
  return Math.max(1.25, size*0.07);  // was a flat 3
}
export function outlineWidth(size){
  return Math.max(0.75, size*0.036); // was a flat 1.5
}
export function concealDash(size){
  // A [3,2] dash is invisible below roughly CELL 40 — the gaps fall under a
  // device pixel. Scale it so "concealed" stays readable as a dashed edge.
  const d = Math.max(1.5, size*0.07);
  return [d, d*0.67];
}

// Selection highlights. Written from ui-battle.js, engine-state.js and
// replay.js, so the write goes through a function rather than reassigning the
// binding from another file — an imported binding is read-only under ES
// modules and a cross-file `highlightCells = ...` would throw.
export let highlightCells = [];

export function setHighlightCells(cells){
  highlightCells = cells;
}

