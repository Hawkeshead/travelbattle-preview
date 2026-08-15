# Assets

Where the pictures and sounds in this game came from.

This is a personal project — a digital version of a board game Matt owns, made
for him and a couple of friends to play. It isn't sold and isn't offered as a
product, so this file is a record of where things came from, not a legal
clearance exercise.

## Sounds

| Files | Source | Licence |
|---|---|---|
| `audio/ui/click1.wav`, `click4.wav`, `switch12.wav`, `switch14.wav` | [Kenney](https://kenney.nl) UI Audio Pack | CC0 1.0 (public domain) |

CC0 means Kenney gave these away with no conditions attached — nothing is
required in return. `AUDIO_CREDITS.txt` has the detail, including what's still
to be sourced.

Some sound libraries do ask for a credit line in exchange (CC-BY ones do). If a
future sound comes from one of those, add a line for it in `AUDIO_CREDITS.txt`
at the same time you add the file, so the record doesn't drift.

## Fonts

| Files | Family | Source | Licence |
|---|---|---|---|
| `assets/fonts/cormorant-garamond.woff2` | Cormorant Garamond | [Google Fonts](https://fonts.google.com/specimen/Cormorant+Garamond) | SIL Open Font License 1.1 |
| `assets/fonts/cinzel.woff2` | Cinzel | [Google Fonts](https://fonts.google.com/specimen/Cinzel) | SIL Open Font License 1.1 |
| `assets/fonts/inter.woff2` | Inter | [Google Fonts](https://fonts.google.com/specimen/Inter) | SIL Open Font License 1.1 |
| `assets/fonts/ibm-plex-mono-400.woff2`, `assets/fonts/ibm-plex-mono-600.woff2` | IBM Plex Mono | [Google Fonts](https://fonts.google.com/specimen/IBM+Plex+Mono) | SIL Open Font License 1.1 |

The OFL allows bundling and redistribution, including commercially. It does
require one thing, and it is easy to miss: clause 2 says the licence text and
copyright notices must travel *with* the font files. `assets/fonts/OFL.txt`
carries both — the four families' copyright lines, taken from their upstream
repositories, and the canonical OFL 1.1 text. Deleting that file while keeping
the fonts would put the repo out of compliance.

These used to be loaded from Google's CDN. They're served from this repo now
so the game's typography can't be broken by a request failing, and so the two
extra origins come off the critical path. Latin subsets only, and only the
weights the stylesheet asks for.

Five files, four families, 140K in total. Cormorant Garamond, Cinzel and Inter
each ship as ONE variable file with a `font-weight` *range* descriptor
(400 700, 400 700 and 400 600 respectively), so a new weight inside that range
costs no new file. IBM Plex Mono is the exception: it ships as two STATIC files
at 400 and 600, so a third mono weight does mean a third file.

Either way, check the weight is actually covered before using it. A weight with
no matching face is synthesised by the browser — smeared outlines rather than
real bold — and it fails silently, looking merely slightly wrong.

## Pictures

- `assets/portraits/` — 24 regiment portraits, carried across from the
  TravelBattle Hub archive. See the note above `js/render-units.js` → `REGIMENT_IMAGE_DATA`.
- `assets/brigadiers/` — 6 commander portraits: Wellington, Uxbridge,
  Thomas Graham, Napoleon, Soult, Murat.
- `assets/icons/` — 2 cannon icons.

No original source was recorded for any of these. Most are likely period
paintings, which are long out of copyright; some may be modern uniform
illustrations, which aren't. The files themselves don't say which is which.

For a game a few people play on their phones, that's fine and nothing needs
doing. It would only be worth sorting out if the game were ever put in front of
a wider audience or turned into something offered publicly — in which case the
images are the first thing to look at.

## The board game

The rules come from
[TravelBattle](https://boardgamegeek.com/boardgame/228509/travelbattle), which
Matt owns, merged with its advanced rule set. Game rules and mechanics aren't
copyrightable, so a home-made digital version of a game you already own is
ordinary personal use. This project doesn't reproduce the rulebook text.
