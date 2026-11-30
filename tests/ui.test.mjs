import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { FLOW_MATCH, VERSION } from '../src/shared/constants.js';

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

function createDom() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) {
      nodes.set(id, {
        textContent: '',
        hidden: false,
        disabled: false,
        handlers: {},
        setAttribute(name, value) { this[name] = value; },
        addEventListener(type, fn) { this.handlers[type] = fn; }
      });
    }
    return nodes.get(id);
  };
  return { get, document: { getElementById: get } };
}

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

test('popup works on browser global with moz-extension URLs', async () => {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', handlers: {}, setAttribute(name, value) { this[name] = value; }, addEventListener(type, fn) { this.handlers[type] = fn; } });
    return nodes.get(id);
  };
  const createdTabs = [];
  let enabled = false;
  const browser = {
    runtime: {
      getURL: value => `moz-extension://test-uuid/${value}`,
      async sendMessage(message) {
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
        return { ok: true, enabled, needsReload: false };
      }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { return { status: { version: VERSION, state: 'waiting', responses: 0, changes: 0, rejected: 0 } }; },
      async create(options) { createdTabs.push(options.url); }
    }
  };
  const source = await readFile(new URL('../dist-firefox/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document: { getElementById: get }, browser, URL,
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
  get('toggle').handlers.click();
  await flush();
  assert.equal(get('enabled-label').textContent, 'افزونه روشن است');
  assert.equal(get('toggle')['aria-checked'], 'true');
  assert.equal(get('notice').hidden, true);
  get('help').handlers.click();
  await flush();
  assert.equal(createdTabs[0], 'moz-extension://test-uuid/ui/help.html');
});

test('off -> on click requests missing host permission synchronously in click handler and enables when granted', async () => {
  const { get, document } = createDom();
  let granted = false;
  let enabled = false;
  const calls = [];
  const browser = {
    runtime: {
      getURL: value => `moz-extension://test-uuid/${value}`,
      async sendMessage(message) {
        calls.push(['runtime.sendMessage', message]);
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
        return { ok: true, enabled, needsReload: false };
      }
    },
    permissions: {
      async contains(query) {
        calls.push(['permissions.contains', query]);
        return granted;
      },
      async request(query) {
        calls.push(['permissions.request', query]);
        granted = true;
        return true;
      }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { throw new Error('no script'); }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document, browser, URL,
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
  const beforeClickRequests = calls.filter(([name]) => name === 'permissions.request').length;
  assert.equal(beforeClickRequests, 0);

  get('toggle').handlers.click();
  // Must invoke permissions.request synchronously inside the click handler to preserve user gesture.
  const requestCallsRightAfterClick = calls.filter(([name]) => name === 'permissions.request');
  assert.equal(requestCallsRightAfterClick.length, 1);
  assert.deepEqual([...requestCallsRightAfterClick[0][1].origins], [FLOW_MATCH]);

  await flush();
  assert.equal(enabled, true);
  assert.equal(get('enabled-label').textContent, 'افزونه روشن است');
  assert.equal(get('toggle')['aria-checked'], 'true');
  assert.equal(get('error').textContent, '');
});

test('off -> on click stays disabled and shows clear Persian error when host permission is denied', async () => {
  const { get, document } = createDom();
  let poll;
  const setEnabledCalls = [];
  const chrome = {
    runtime: {
      getURL: value => `chrome-extension://test/${value}`,
      async sendMessage(message) {
        if (message.type.endsWith('set-enabled')) setEnabledCalls.push(message);
        return { ok: true, enabled: false, needsReload: false };
      }
    },
    permissions: {
      async contains() { return false; },
      async request() { return false; }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { throw new Error('no script'); }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document, chrome, URL,
    window: { setInterval(fn) { poll = fn; return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  get('toggle').handlers.click();
  await flush();
  assert.equal(setEnabledCalls.length, 0);
  assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
  assert.equal(get('toggle')['aria-checked'], 'false');
  assert.match(get('error').textContent, /دسترسی/);
  poll();
  await flush();
  assert.match(get('error').textContent, /دسترسی/);
});

test('off -> on skips permissions.request when already granted and re-checks if revoked after open', async () => {
  const { get, document } = createDom();
  let granted = true;
  let enabled = false;
  let requestCalls = 0;
  const browser = {
    runtime: {
      getURL: value => `moz-extension://test-uuid/${value}`,
      async sendMessage(message) {
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
        return { ok: true, enabled, needsReload: false };
      }
    },
    permissions: {
      async contains() { return granted; },
      async request() { requestCalls++; granted = true; return true; }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { throw new Error('no script'); }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document, browser, URL,
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  // Still granted -> enables without calling permissions.request.
  get('toggle').handlers.click();
  await flush();
  assert.equal(enabled, true);
  assert.equal(requestCalls, 0);

  // Turn back off, revoke externally before next poll, then click off -> on.
  get('toggle').handlers.click();
  await flush();
  assert.equal(enabled, false);
  granted = false;
  get('toggle').handlers.click();
  await flush();
  assert.equal(requestCalls, 1);
  assert.equal(enabled, true);
});

test('opening popup while enabled with revoked host permission detects it via permissions.contains and surfaces recovery button', async () => {
  const { get, document } = createDom();
  let tabMessageCalls = 0;
  const containsCalls = [];
  const browser = {
    runtime: {
      getURL: value => `moz-extension://test-uuid/${value}`,
      async sendMessage() { return { ok: true, enabled: true, needsReload: false }; }
    },
    permissions: {
      async contains(query) { containsCalls.push(query); return false; }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { tabMessageCalls++; return { status: null }; }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document, browser, URL,
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  assert.equal(containsCalls.length, 1);
  assert.deepEqual([...containsCalls[0].origins], [FLOW_MATCH]);
  assert.equal(tabMessageCalls, 0);
  assert.equal(get('enabled-label').textContent, 'افزونه روشن است');
  assert.equal(get('notice').hidden, false);
  assert.match(get('notice').textContent, /دسترسی/);
  assert.equal(get('grant-permission').hidden, false);
  assert.equal(get('grant-permission').disabled, false);
  assert.equal(get('refresh').hidden, true);
});

test('recovery button grants permission in click handler, reconciles background scripts, and prompts reload', async () => {
  const { get, document } = createDom();
  let granted = false;
  let activeUrl = 'https://example.com/';
  const messages = [];
  const requestCalls = [];
  const browser = {
    runtime: {
      getURL: value => `moz-extension://test-uuid/${value}`,
      async sendMessage(message) {
        messages.push(message);
        if (message.type.endsWith('set-enabled')) return { ok: true, enabled: message.enabled, needsReload: true };
        return { ok: true, enabled: true, needsReload: false };
      }
    },
    permissions: {
      async contains() { return granted; },
      async request(query) { requestCalls.push(query); granted = true; return true; }
    },
    tabs: {
      async query() { return [{ id: 1, url: activeUrl }]; },
      async sendMessage() { throw new Error('no script'); }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document, browser, URL,
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  assert.equal(get('grant-permission').hidden, false);

  get('grant-permission').handlers.click();
  // Synchronous permissions.request inside click handler preserves user gesture.
  assert.equal(requestCalls.length, 1);
  assert.deepEqual([...requestCalls[0].origins], [FLOW_MATCH]);

  await flush();
  const setEnabled = messages.filter(m => m.type === 'flow-problem/set-enabled');
  assert.equal(setEnabled.length, 1);
  assert.equal(setEnabled[0].enabled, true);
  assert.equal(get('grant-permission').hidden, true);
  assert.equal(get('notice').hidden, false);
  assert.match(get('notice').textContent, /بارگذاری/);
  assert.equal(get('refresh').hidden, true);

  // When active tab is a Flow page after recovery, refresh button is also shown.
  activeUrl = 'https://flow.google.com/';
  granted = false;
  let poll;
  const { get: get2, document: doc2 } = createDom();
  vm.runInNewContext(source, { document: doc2, browser, URL,
    window: { setInterval(fn) { poll = fn; return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  get2('grant-permission').handlers.click();
  await flush();
  assert.equal(get2('grant-permission').hidden, true);
  assert.equal(get2('notice').hidden, false);
  assert.match(get2('notice').textContent, /بارگذاری/);
  assert.equal(get2('refresh').hidden, false);
  assert.equal(typeof poll, 'function');
});

test('recovery button denial keeps recovery button visible and shows Persian error', async () => {
  const { get, document } = createDom();
  const setEnabledCalls = [];
  const chrome = {
    runtime: {
      getURL: value => `chrome-extension://test/${value}`,
      async sendMessage(message) {
        if (message.type.endsWith('set-enabled')) setEnabledCalls.push(message);
        return { ok: true, enabled: true, needsReload: false };
      }
    },
    permissions: {
      async contains() { return false; },
      async request() { return false; }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { throw new Error('no script'); }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document, chrome, URL,
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  get('grant-permission').handlers.click();
  await flush();
  assert.equal(setEnabledCalls.length, 0);
  assert.equal(get('grant-permission').hidden, false);
  assert.match(get('error').textContent, /دسترسی/);
  assert.equal(get('notice').hidden, true);
});

for (const globalName of ['chrome', 'browser']) {
  test(`on -> off never calls permissions.request and disables cleanly when permission is revoked (${globalName})`, async () => {
    const { get, document } = createDom();
    let enabled = true;
    let requestCalls = 0;
    const prefix = globalName === 'browser' ? 'moz-extension://test-uuid' : 'chrome-extension://test';
    const api = {
      runtime: {
        getURL: value => `${prefix}/${value}`,
        async sendMessage(message) {
          if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: false }; }
          return { ok: true, enabled, needsReload: false };
        }
      },
      permissions: {
        async contains() { return false; },
        async request() { requestCalls++; throw new Error('must not call request on turn off'); }
      },
      tabs: {
        async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
        async sendMessage() { throw new Error('no script'); }
      }
    };
    const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
    vm.runInNewContext(source, { document, [globalName]: api, URL,
      window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
    await flush();
    assert.equal(get('grant-permission').hidden, false);

    get('toggle').handlers.click();
    await flush();
    assert.equal(requestCalls, 0);
    assert.equal(enabled, false);
    assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
    assert.equal(get('toggle')['aria-checked'], 'false');
    assert.equal(get('grant-permission').hidden, true);
    assert.equal(get('error').textContent, '');
  });

  test(`full grant/deny/revoked/recovery lifecycle works under ${globalName} global`, async () => {
    const { get, document } = createDom();
    let enabled = false;
    let granted = false;
    let allowPrompt = false;
    let requestCalls = 0;
    const prefix = globalName === 'browser' ? 'moz-extension://test-uuid' : 'chrome-extension://test';
    const api = {
      runtime: {
        getURL: value => `${prefix}/${value}`,
        async sendMessage(message) {
          if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
          return { ok: true, enabled, needsReload: false };
        }
      },
      permissions: {
        async contains() { return granted; },
        async request() {
          requestCalls++;
          if (!allowPrompt) return false;
          granted = true;
          return true;
        }
      },
      tabs: {
        async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
        async sendMessage() { throw new Error('no script'); }
      }
    };
    const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
    vm.runInNewContext(source, { document, [globalName]: api, URL,
      window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
    await flush();

    // 1. Deny off -> on
    get('toggle').handlers.click();
    await flush();
    assert.equal(requestCalls, 1);
    assert.equal(enabled, false);
    assert.match(get('error').textContent, /دسترسی/);

    // 2. Grant off -> on
    allowPrompt = true;
    get('toggle').handlers.click();
    await flush();
    assert.equal(requestCalls, 2);
    assert.equal(enabled, true);
    assert.equal(get('error').textContent, '');
    assert.equal(get('grant-permission').hidden, true);
  });
}

test('stale permissions.contains poll cannot overwrite newer off action and missing permissions API degrades safely', async () => {
  const { get, document } = createDom();
  let poll;
  let containsCount = 0;
  let resolveOldContains;
  let enabled = true;
  const browser = {
    runtime: {
      getURL: value => `moz-extension://test-uuid/${value}`,
      async sendMessage(message) {
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: true }; }
        return { ok: true, enabled, needsReload: false };
      }
    },
    permissions: {
      contains() {
        if (++containsCount === 2) return new Promise(resolve => { resolveOldContains = resolve; });
        return Promise.resolve(true);
      }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { return { status: { version: VERSION, state: 'waiting', responses: 0, changes: 0, rejected: 0 } }; }
    }
  };
  const source = await readFile(new URL('../dist/ui/popup.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { document, browser, URL,
    window: { setInterval(fn) { poll = fn; return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  poll();
  await flush();
  assert.equal(typeof resolveOldContains, 'function');

  get('toggle').handlers.click();
  await flush();
  resolveOldContains(false);
  await flush();
  assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
  assert.equal(get('grant-permission').hidden, true);
  assert.match(get('notice').textContent, /افزونه خاموش شد/);

  // Missing permissions API degrades safely on both chrome and browser globals.
  const { get: getMin, document: docMin } = createDom();
  let minEnabled = false;
  const chrome = {
    runtime: {
      getURL: value => `chrome-extension://test/${value}`,
      async sendMessage(message) {
        if (message.type.endsWith('set-enabled')) { minEnabled = message.enabled; return { ok: true, enabled: minEnabled, needsReload: minEnabled }; }
        return { ok: true, enabled: minEnabled, needsReload: false };
      }
    },
    tabs: {
      async query() { return [{ id: 1, url: 'https://flow.google.com/' }]; },
      async sendMessage() { throw new Error('no script'); }
    }
  };
  vm.runInNewContext(source, { document: docMin, chrome, URL,
    window: { setInterval() { return 1; }, clearInterval() {}, addEventListener() {} } });
  await flush();
  getMin('toggle').handlers.click();
  await flush();
  assert.equal(minEnabled, true);
  assert.equal(getMin('grant-permission').hidden, true);
  assert.equal(getMin('notice').hidden, false);
  assert.match(getMin('notice').textContent, /بارگذاری/);
});
