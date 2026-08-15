/* =========================================================
   PALETTE — the single source of truth for every colour on the board.

   Deliberately free of DOM and of any other import, so it can be loaded by the
   test suite in plain Node. test/legibility.test.js reads these values and
   asserts that units stay findable on every terrain they can stand on,
   including under red-green colour vision deficiency. That test is the reason
   this file exists separately: it turns "the board looks legible" from an
   opinion into something CI can fail on.

   WHY THE BOARD IS LIGHT

   It used to be dark olive with light markings — contours, cottage walls, roads
   and the seam were all lighter than the ground. An aged campaign map is the
   other way round: dark marks on light paper. Inverting that single
   relationship is what lets the battlefield belong to the same parchment world
   as the UI around it, rather than being a dark rectangle sitting on top of it.

   It also fixed a genuine accessibility failure. Under the old palette a red
   unit on open ground measured contrast ratio 1.46, and to a protanope the
   perceptual difference was ΔE 3.3 — small scattered dots need roughly ΔE 11 to
   be found reliably, so red units were effectively invisible across about
   two-thirds of the board. Blue on open ground was contrast 1.03: identical
   luminance, separated only by a hairline.

   THE CONSTRAINT THAT PRODUCED THESE VALUES

   For a red unit at L* 34 to reach contrast 2.5, terrain luminance has to be at
   least L* 60. That pins every terrain into a narrow light band, so terrain can
   no longer be separated by lightness — it is separated by hue, and by the
   shape each type already draws.

   That last point matters and is a deliberate, accepted dependency: three
   terrain pairs sit within ΔE 2 of each other under deuteranopia and are told
   apart ONLY by their glyphs — the hill contour and chevrons, the woods canopy
   clusters, the cottage roofs and walls. Those glyphs are load-bearing for
   accessibility, not decoration. Never add a terrain type without a shape cue,
   and never quietly drop one of the existing ones.
========================================================= */

export const TERRAIN_PALETTE = {
  OPEN:           '#bdb599', // pale olive-buff — bare ground; lightest non-road, lowest chroma
  HILL:           '#b9a084', // close to OPEN on purpose; elevation reads through the contour + chevrons
  PLOUGHED_FIELD: '#d4a776', // muted ochre tilth. Chroma dropped 48.5 -> 31.9, now below the factions'
  WOODS:          '#98aa82', // light sage wash, so the dark canopy clusters finally read as tree crowns
  BUILDING:       '#c08e72', // weathered clay tile, under light cottage walls
  ROAD:           '#e6c7a8', // pale buff track — lighter than open ground, as on period maps
  FIELD:          '#bdab7b', // defined for completeness; no board layout actually uses it
};

// Carmine and indigo rather than the old brick and slate: deep and saturated,
// so the pieces read as ink on the map instead of as tinted terrain. High
// chroma is reserved for these two — nothing on the board is allowed to be
// more saturated than the things you are trying to find.
export const FACTION_COLOR = { red: '#8e2421', blue: '#232d59' };

// Tree canopy shades. Shared, because concealed units are veiled with the same
// foliage that hides them — a unit in the woods should read as being behind the
// trees, not as being slightly transparent. Defining these in two places is how
// the veil and the actual woods would quietly drift apart.
export const CANOPY = ['#33472a', '#243318', '#3d5230'];

/* ---- the marks that sit on top of the map ----
   All dark, because the ground is now light. Kept here so a future palette
   change can see them next to the terrain they have to work against. */
export const BOARD_INK = {
  hillContour:  'rgba(94,72,44,0.75)',  // a brown form-line. Deliberately quieter than any unit:
                                        // the old near-white contour out-contrasted the pieces 3-4x,
                                        // making the loudest thing on the battlefield a border.
  hillGlyph:    '#6b5334',
  grid:         'rgba(90,72,45,0.16)',
  seam:         'rgba(74,58,38,0.45)',
  vignette:     'rgba(74,54,32,0.18)',  // warm sepia foxing, not shadow — and weaker than before,
                                        // because a dark vignette is far more visible on light paper
                                        // and was costing legibility in the corners
  moveHighlight:'rgba(120,90,40,0.30)',
  smokeMuzzle:  '#8a8274',
  smokeDeath:   '#7d7568',
};
