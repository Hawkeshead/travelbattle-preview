import test from 'node:test';
import assert from 'node:assert/strict';
import { storageScope, scopedKey, readScoped, writeScoped, removeScoped } from '../js/storage.js';

/* Why this file exists:

   GitHub Pages serves every project site of an account from one origin, so a
   preview deployment and the live deployment share a single localStorage.
   Without scoping, opening a preview link overwrites the live campaign save —
   silently, with no error and nothing on screen.

   These tests pin the scoping rule and, more importantly, the migration rule:
   a legacy unscoped save is COPIED into the current scope, never moved. If
   someone "tidies" that into a move, the first person to open a preview link
   consumes the live site's only save. */

test('scope comes from the first path segment', () => {
  assert.equal(storageScope({ pathname: '/travelbattle-solo/' }), 'travelbattle-solo');
  assert.equal(storageScope({ pathname: '/travelbattle-preview/' }), 'travelbattle-preview');
  assert.equal(storageScope({ pathname: '/travelbattle-solo/index.html' }), 'travelbattle-solo');
});

test('the two deployments never share a scope', () => {
  assert.notEqual(
    storageScope({ pathname: '/travelbattle-solo/' }),
    storageScope({ pathname: '/travelbattle-preview/' })
  );
});

test('a domain root or file:// falls back to a named scope, never an empty one', () => {
  // An empty scope would produce the key "base@", which is a THIRD storage
  // area that looks like a typo — worse than the collision being fixed.
  for (const pathname of ['/', '', '///']) {
    assert.equal(storageScope({ pathname }), 'local', `pathname ${JSON.stringify(pathname)}`);
  }
  assert.equal(storageScope(null), 'local');
  assert.equal(storageScope({}), 'local');
});

test('scope is sanitised, so a hostile path cannot forge another scope', () => {
  assert.equal(storageScope({ pathname: '/Travel Battle Solo/' }), 'travelbattlesolo');
  assert.equal(storageScope({ pathname: '/../../etc/' }), 'local'); // '..' strips to '' -> local
  // percent-escapes survive in pathname; the '%' is stripped, the digits stay
  assert.equal(storageScope({ pathname: '/%40%2F/' }), '402f');
});

/* ---- the localStorage-backed helpers, against a minimal fake ---- */

function withFakeStorage(seed, body) {
  const store = new Map(Object.entries(seed));
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.location = { pathname: '/travelbattle-preview/' };
  try {
    return body(store);
  } finally {
    delete globalThis.localStorage;
    delete globalThis.location;
  }
}

test('a legacy unscoped save is adopted but NOT deleted', () => {
  withFakeStorage({ tbCampaignProgress: '{"campaignId":"live"}' }, (store) => {
    assert.equal(readScoped('tbCampaignProgress'), '{"campaignId":"live"}');
    // adopted into this deployment's scope...
    assert.equal(store.get('tbCampaignProgress@travelbattle-preview'), '{"campaignId":"live"}');
    // ...and the original is still there for the live site to find.
    assert.equal(store.get('tbCampaignProgress'), '{"campaignId":"live"}');
  });
});

test('writing never touches the legacy key or another deployment', () => {
  withFakeStorage(
    { tbCampaignProgress: 'LEGACY', 'tbCampaignProgress@travelbattle-solo': 'LIVE' },
    (store) => {
      writeScoped('tbCampaignProgress', 'PREVIEW');
      assert.equal(store.get('tbCampaignProgress@travelbattle-preview'), 'PREVIEW');
      assert.equal(store.get('tbCampaignProgress@travelbattle-solo'), 'LIVE', 'live save clobbered');
      assert.equal(store.get('tbCampaignProgress'), 'LEGACY', 'legacy save clobbered');
    }
  );
});

test('clearing progress only clears this deployment', () => {
  withFakeStorage(
    {
      'tbCampaignProgress@travelbattle-preview': 'PREVIEW',
      'tbCampaignProgress@travelbattle-solo': 'LIVE',
    },
    (store) => {
      removeScoped('tbCampaignProgress');
      assert.equal(store.has('tbCampaignProgress@travelbattle-preview'), false);
      assert.equal(store.get('tbCampaignProgress@travelbattle-solo'), 'LIVE');
    }
  );
});

test('own scoped value wins over a legacy one', () => {
  withFakeStorage(
    { tbCampaignProgress: 'OLD', 'tbCampaignProgress@travelbattle-preview': 'MINE' },
    () => {
      assert.equal(readScoped('tbCampaignProgress'), 'MINE');
    }
  );
});

test('storage being unavailable degrades quietly rather than throwing', () => {
  // Private browsing and blocked-cookie modes make these throw on access. The
  // game must still start; it just will not remember anything.
  globalThis.location = { pathname: '/travelbattle-preview/' };
  globalThis.localStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('SecurityError'); },
    removeItem() { throw new Error('SecurityError'); },
  };
  try {
    assert.equal(readScoped('tbCampaignProgress'), null);
    assert.doesNotThrow(() => writeScoped('tbCampaignProgress', 'x'));
    assert.doesNotThrow(() => removeScoped('tbCampaignProgress'));
  } finally {
    delete globalThis.localStorage;
    delete globalThis.location;
  }
});

test('scopedKey shape is stable', () => {
  globalThis.location = { pathname: '/travelbattle-preview/' };
  try {
    assert.equal(scopedKey('tb:audioPrefs'), 'tb:audioPrefs@travelbattle-preview');
  } finally {
    delete globalThis.location;
  }
});
