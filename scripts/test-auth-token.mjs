#!/usr/bin/env node
// Offline contract test for .vitepress/theme/composables/useAuthToken.ts:
// no request on import (page load), requestKey() request shape, success
// storage, 401/403/429/other error states, expiry, clear, manual paste.
// Stubs window/localStorage/fetch; no network.
import assert from 'node:assert/strict';

const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
  },
  addEventListener() {},
};
const calls = [];
let next = null;
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  return next;
};
const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
const _setInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => _setInterval(...a).unref();

const mod = await import(new URL('../.vitepress/theme/composables/useAuthToken.ts', import.meta.url));
const a = mod.useAuthToken();

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

await t('importing the composable makes no request', () => {
  assert.equal(calls.length, 0);
});

await t('requestKey sends the exact request', async () => {
  next = reply(200, { key: 'abcd1234', name: 'n', expiresAt: '2099-01-01T00:00:00Z' });
  assert.equal(await a.requestKey(), true);
  const c = calls.at(-1);
  assert.equal(c.url, 'https://civitai.com/api/user/orchestrator-key');
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.credentials, 'include');
  assert.deepEqual(c.init.headers, { 'Content-Type': 'application/json' });
  assert.equal(c.init.body, '{}');
});

await t('success stores key + expiry, not expired', () => {
  assert.equal(a.token.value, 'abcd1234');
  assert.equal(a.expiresAt.value, '2099-01-01T00:00:00Z');
  assert.equal(store.get('civitai-developer-docs:token'), 'abcd1234');
  assert.equal(store.get('civitai-developer-docs:token-expires-at'), '2099-01-01T00:00:00Z');
  assert.equal(a.expired.value, false);
});

await t('clearToken removes both', () => {
  a.clearToken();
  assert.equal(a.token.value, null);
  assert.equal(store.size, 0);
});

for (const [status, msg] of [
  [401, 'Sign in to civitai.com first'],
  [403, 'Sign in to civitai.com first'],
  [429, 'Too many keys requested, try again later'],
]) {
  await t(`${status} -> "${msg}", no token stored`, async () => {
    next = reply(status, {});
    assert.equal(await a.requestKey(), false);
    assert.equal(a.keyError.value, msg);
    assert.equal(a.token.value, null);
  });
}

await t('other status -> generic error', async () => {
  next = reply(500, {});
  assert.equal(await a.requestKey(), false);
  assert.match(a.keyError.value, /Could not get a key/);
});

await t('manual paste still works and has no expiry', () => {
  a.setToken('  pasted-key  ');
  assert.equal(a.token.value, 'pasted-key');
  assert.equal(a.expiresAt.value, null);
  assert.equal(store.get('civitai-developer-docs:token'), 'pasted-key');
});

await t('a past expiry reads as expired', async () => {
  next = reply(200, { key: 'oldkey99', expiresAt: '2000-01-01T00:00:00Z' });
  await a.requestKey();
  assert.equal(a.expired.value, true);
});

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
