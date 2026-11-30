import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { VERSION } from '../src/shared/constants.js';

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

test('a delayed status poll cannot overwrite the warning from a newer off action', async () => {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', handlers: {}, setAttribute() {}, addEventListener(type, fn) { this.handlers[type] = fn; } });
    return nodes.get(id);
  };
  let poll; let sendCount = 0; let resolveOldStatus;
  const chrome = {
    runtime: { getURL: value => `chrome-extension://test/${value}`, async sendMessage(message) {
      return message.type.endsWith('set-enabled') ? { ok: true, enabled: false, needsReload: true } : { ok: true, enabled: true, needsReload: false };
    } },
    tabs: { async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; }, sendMessage() {
      if (++sendCount === 2) return new Promise(resolve => { resolveOldStatus = resolve; });
      return Promise.resolve({ status: { version: VERSION, state: 'waiting', responses: 0, changes: 0, rejected: 0 } });
    } }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document: { getElementById: get }, chrome, URL,
    window: { setInterval(fn) { poll = fn; }, clearInterval() {}, addEventListener() {} } });
  await flush(); poll(); await flush();
  assert.equal(typeof resolveOldStatus, 'function');
  get('toggle').handlers.click(); await flush();
  resolveOldStatus({ status: { version: VERSION, state: 'schema-mismatch', responses: 1, changes: 0, rejected: 1 } });
  await flush();
  assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
  assert.match(get('notice').textContent, /افزونه خاموش شد/);
  assert.equal(get('notice').hidden, false);
});

test('refresh button is visible on multi-account unsupported-country when enabled and recovers to the same account slot', async () => {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', hidden: false, disabled: false, handlers: {}, setAttribute() {}, addEventListener(type, fn) { this.handlers[type] = fn; } });
    return nodes.get(id);
  };
  const tabUrl = 'https://flow.google.com/u/3/unsupported-country?hl=fa';
  const calls = [];
  let closed = false;
  const chrome = {
    runtime: { getURL: value => `chrome-extension://test/${value}`, async sendMessage() {
      return { ok: true, enabled: true, needsReload: false };
    } },
    tabs: {
      async query() { return [{ id: 7, url: tabUrl }]; },
      async get() { return { id: 7, url: tabUrl }; },
      async sendMessage() { return { status: { version: VERSION, state: 'waiting', responses: 0, changes: 0, rejected: 0 } }; },
      async update(id, options) { calls.push(['update', id, options.url]); },
      async reload(id) { calls.push(['reload', id]); }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document: { getElementById: get }, chrome, URL,
    window: { setInterval() {}, clearInterval() {}, addEventListener() {}, close() { closed = true; } } });
  await flush();
  assert.equal(get('refresh').hidden, false);
  await get('refresh').handlers.click();
  await flush();
  assert.deepEqual(calls, [['update', 7, 'https://flow.google.com/u/3/?hl=fa']]);
  assert.equal(closed, true);
});

test('refresh button stays hidden on unsupported-country when disabled and reloads normal multi-account pages', async () => {
  const makeNodes = () => {
    const nodes = new Map();
    return id => {
      if (!nodes.has(id)) nodes.set(id, { textContent: '', hidden: false, disabled: false, handlers: {}, setAttribute() {}, addEventListener(type, fn) { this.handlers[type] = fn; } });
      return nodes.get(id);
    };
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');

  const disabledGet = makeNodes();
  vm.runInNewContext(source, {
    document: { getElementById: disabledGet }, URL,
    window: { setInterval() {}, clearInterval() {}, addEventListener() {}, close() {} },
    chrome: {
      runtime: { getURL: value => `chrome-extension://test/${value}`, async sendMessage() { return { ok: true, enabled: false, needsReload: false }; } },
      tabs: { async query() { return [{ id: 8, url: 'https://flow.google.com/u/3/unsupported-country' }]; } }
    }
  });
  await flush();
  assert.equal(disabledGet('refresh').hidden, true);

  const calls = [];
  const reloadGet = makeNodes();
  vm.runInNewContext(source, {
    document: { getElementById: reloadGet }, URL,
    window: { setInterval() {}, clearInterval() {}, addEventListener() {}, close() {} },
    chrome: {
      runtime: { getURL: value => `chrome-extension://test/${value}`, async sendMessage() { return { ok: true, enabled: true, needsReload: false }; } },
      tabs: {
        async query() { return [{ id: 9, url: 'https://flow.google.com/u/3/' }]; },
        async get() { return { id: 9, url: 'https://flow.google.com/u/3/' }; },
        async sendMessage() { throw new Error('no receiver'); },
        async update(id, options) { calls.push(['update', id, options.url]); },
        async reload(id) { calls.push(['reload', id]); }
      }
    }
  });
  await flush();
  assert.equal(reloadGet('refresh').hidden, false);
  await reloadGet('refresh').handlers.click();
  await flush();
  assert.deepEqual(calls, [['reload', 9]]);
});
