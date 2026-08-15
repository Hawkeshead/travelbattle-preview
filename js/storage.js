/* =========================================================
   STORAGE SCOPE — keeps two deployments of this game from overwriting
   each other's saves.

   GitHub Pages serves every project site of an account from ONE origin:
   https://hawkeshead.github.io. The path segment that distinguishes
   /travelbattle-solo/ from /travelbattle-preview/ does NOT isolate
   localStorage — the browser scopes storage by origin, not by path. So a
   preview build and the live build share a single storage area, and whichever
   one you opened last owns the campaign save.

   That is silent, and it destroys real progress: play two battles on a preview
   link and your live campaign is gone, with nothing on screen to suggest it
   happened. A schema change on a branch makes it worse — the live game reads a
   record it cannot parse.

   Every key therefore carries the deployment it belongs to. Opening a preview
   link can no longer touch the live save.

   ON THE LEGACY KEY: saves written before this existed used the bare key with
   no scope. Those are seeded into the current scope on first read and
   DELIBERATELY NOT DELETED — deleting would mean the first person to open a
   preview link silently consumes the live site's only save. Copying is
   recoverable; moving is not.
========================================================= */

// First path segment: 'travelbattle-solo', 'travelbattle-preview', or '' when
// served from a domain root or file://, which becomes 'local'. Deliberately
// derived rather than configured — a deployment should not be able to claim
// another one's saves by being misconfigured, and a new preview link should
// isolate itself with no one having to remember to set anything.
export function storageScope(loc = (typeof location !== 'undefined' ? location : null)) {
  if (!loc || !loc.pathname) return 'local';
  const seg = loc.pathname.split('/').filter(Boolean)[0];
  return seg ? seg.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'local' : 'local';
}

export function scopedKey(baseKey) {
  return `${baseKey}@${storageScope()}`;
}

/* Read a scoped value, falling back once to the unscoped legacy key and
   adopting it into this scope. Returns the raw string, or null. */
export function readScoped(baseKey) {
  try {
    const key = scopedKey(baseKey);
    const own = localStorage.getItem(key);
    if (own !== null) return own;
    const legacy = localStorage.getItem(baseKey);
    if (legacy !== null) {
      localStorage.setItem(key, legacy); // copy, never move — see note above
      return legacy;
    }
    return null;
  } catch (e) {
    return null; // storage disabled (private mode, blocked cookies) — not fatal
  }
}

export function writeScoped(baseKey, value) {
  try {
    localStorage.setItem(scopedKey(baseKey), value);
  } catch (e) {
    /* quota or storage unavailable — the save just won't survive a reload */
  }
}

export function removeScoped(baseKey) {
  try {
    localStorage.removeItem(scopedKey(baseKey));
  } catch (e) {
    /* nothing to do */
  }
}
