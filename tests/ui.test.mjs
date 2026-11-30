import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { FLOW_MATCH, VERSION } from '../src/shared/constants.js';

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

const POPUP_TARGETS = [
  { name: 'chrome', bundle: '../dist/ui/popup.js', globalName: 'chrome', urlPrefix: 'chrome-extension://test' },
  { name: 'firefox', bundle: '../dist-firefox/ui/popup.js', globalName: 'browser', urlPrefix: 'moz-extension://test-uuid' }
];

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

async function runPopup(target, api) {
  const { get, document } = createDom();
  let poll;
  const source = await readFile(new URL(target.bundle, import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    document,
    [target.globalName]: api,
    URL,
    window: { setInterval(fn) { poll = fn; return 1; }, clearInterval() {}, addEventListener() {} }
  });
  await flush();
  return { get, triggerPoll: () => poll?.() };
}

function createPopupApi(target, { getTabUrl = () => 'https://flow.google.com/', onSendTabMessage, onSendRuntimeMessage, onCreateTab, permissions } = {}) {
  return {
    runtime: {
      getURL: value => `${target.urlPrefix}/${value}`,
      sendMessage: onSendRuntimeMessage
    },
    ...(permissions ? { permissions } : {}),
    tabs: {
      async query() { return [{ id: 1, url: getTabUrl() }]; },
      sendMessage: onSendTabMessage || (async () => { throw new Error('no script'); }),
      ...(onCreateTab ? { create: onCreateTab } : {})
    }
  };
}

test('a delayed status poll cannot overwrite the warning from a newer off action', async () => {
  let sendCount = 0;
  let resolveOldStatus;
  const api = createPopupApi(POPUP_TARGETS[0], {
    async onSendRuntimeMessage(message) {
      return message.type.endsWith('set-enabled') ? { ok: true, enabled: false, needsReload: true } : { ok: true, enabled: true, needsReload: false };
    },
    onSendTabMessage() {
      if (++sendCount === 2) return new Promise(resolve => { resolveOldStatus = resolve; });
      return Promise.resolve({ status: { version: VERSION, state: 'waiting', responses: 0, changes: 0, rejected: 0 } });
    }
  });
  const { get, triggerPoll } = await runPopup(POPUP_TARGETS[0], api);
  triggerPoll();
  await flush();
  assert.equal(typeof resolveOldStatus, 'function');
  get('toggle').handlers.click();
  await flush();
  resolveOldStatus({ status: { version: VERSION, state: 'schema-mismatch', responses: 1, changes: 0, rejected: 1 } });
  await flush();
  assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
  assert.match(get('notice').textContent, /افزونه خاموش شد/);
  assert.equal(get('notice').hidden, false);
});

test('popup works on browser global with moz-extension URLs', async () => {
  const createdTabs = [];
  let enabled = false;
  const firefox = POPUP_TARGETS[1];
  const api = createPopupApi(firefox, {
    async onSendRuntimeMessage(message) {
      if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
      return { ok: true, enabled, needsReload: false };
    },
    async onSendTabMessage() { return { status: { version: VERSION, state: 'waiting', responses: 0, changes: 0, rejected: 0 } }; },
    async onCreateTab(options) { createdTabs.push(options.url); }
  });
  const { get } = await runPopup(firefox, api);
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

for (const target of POPUP_TARGETS) {
  test(`off -> on click requests missing host permission synchronously in click handler and enables when granted (${target.name})`, async () => {
    let granted = false;
    let enabled = false;
    const calls = [];
    const api = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        calls.push(['runtime.sendMessage', message]);
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
        return { ok: true, enabled, needsReload: false };
      },
      permissions: {
        async contains(query) { calls.push(['permissions.contains', query]); return granted; },
        async request(query) { calls.push(['permissions.request', query]); granted = true; return true; }
      }
    });
    const { get } = await runPopup(target, api);
    assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
    assert.equal(calls.filter(([name]) => name === 'permissions.request').length, 0);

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

  test(`off -> on click stays disabled and shows clear Persian error when host permission is denied (${target.name})`, async () => {
    const setEnabledCalls = [];
    const api = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        if (message.type.endsWith('set-enabled')) setEnabledCalls.push(message);
        return { ok: true, enabled: false, needsReload: false };
      },
      permissions: {
        async contains() { return false; },
        async request() { return false; }
      }
    });
    const { get, triggerPoll } = await runPopup(target, api);
    get('toggle').handlers.click();
    await flush();
    assert.equal(setEnabledCalls.length, 0);
    assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
    assert.equal(get('toggle')['aria-checked'], 'false');
    assert.match(get('error').textContent, /دسترسی/);
    triggerPoll();
    await flush();
    assert.match(get('error').textContent, /دسترسی/);
  });

  test(`off -> on calls permissions.request synchronously in click handler even when revoked externally after open (${target.name})`, async () => {
    let granted = true;
    let enabled = false;
    let containsCalls = 0;
    let requestCalls = 0;
    const api = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
        return { ok: true, enabled, needsReload: false };
      },
      permissions: {
        async contains() { containsCalls++; return granted; },
        async request() { requestCalls++; granted = true; return true; }
      }
    });
    const { get } = await runPopup(target, api);
    assert.equal(containsCalls, 1);

    // Already granted -> still invokes permissions.request synchronously (no prompt in real browser) and enables.
    get('toggle').handlers.click();
    assert.equal(requestCalls, 1);
    assert.equal(containsCalls, 1);
    await flush();
    assert.equal(enabled, true);

    // Turn back off, revoke externally after open (state.hasPermission is still true), then click off -> on.
    get('toggle').handlers.click();
    await flush();
    assert.equal(enabled, false);
    granted = false;
    const containsBeforeClick = containsCalls;
    get('toggle').handlers.click();
    // Zero await before permissions.request: invoked synchronously inside click handler to preserve user gesture.
    assert.equal(requestCalls, 2);
    assert.equal(containsCalls, containsBeforeClick);
    await flush();
    assert.equal(enabled, true);
  });

  test(`opening popup while enabled with revoked host permission detects it via permissions.contains and surfaces recovery button (${target.name})`, async () => {
    let tabMessageCalls = 0;
    const containsCalls = [];
    const api = createPopupApi(target, {
      async onSendRuntimeMessage() { return { ok: true, enabled: true, needsReload: false }; },
      permissions: {
        async contains(query) { containsCalls.push(query); return false; }
      },
      async onSendTabMessage() { tabMessageCalls++; return { status: null }; }
    });
    const { get } = await runPopup(target, api);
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

  test(`recovery button grants permission in click handler, reconciles background scripts, and prompts reload (${target.name})`, async () => {
    let granted = false;
    let activeUrl = 'https://example.com/';
    const messages = [];
    const requestCalls = [];
    const api = createPopupApi(target, {
      getTabUrl: () => activeUrl,
      async onSendRuntimeMessage(message) {
        messages.push(message);
        if (message.type.endsWith('set-enabled')) return { ok: true, enabled: message.enabled, needsReload: true };
        return { ok: true, enabled: true, needsReload: false };
      },
      permissions: {
        async contains() { return granted; },
        async request(query) { requestCalls.push(query); granted = true; return true; }
      }
    });
    const { get } = await runPopup(target, api);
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
    const { get: get2 } = await runPopup(target, api);
    get2('grant-permission').handlers.click();
    await flush();
    assert.equal(get2('grant-permission').hidden, true);
    assert.equal(get2('notice').hidden, false);
    assert.match(get2('notice').textContent, /بارگذاری/);
    assert.equal(get2('refresh').hidden, false);
  });

  test(`recovery button denial keeps recovery button visible and shows Persian error (${target.name})`, async () => {
    const setEnabledCalls = [];
    const api = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        if (message.type.endsWith('set-enabled')) setEnabledCalls.push(message);
        return { ok: true, enabled: true, needsReload: false };
      },
      permissions: {
        async contains() { return false; },
        async request() { return false; }
      }
    });
    const { get } = await runPopup(target, api);
    get('grant-permission').handlers.click();
    await flush();
    assert.equal(setEnabledCalls.length, 0);
    assert.equal(get('grant-permission').hidden, false);
    assert.match(get('error').textContent, /دسترسی/);
    assert.equal(get('notice').hidden, true);
  });

  test(`on -> off never calls permissions.request and disables cleanly when permission is revoked (${target.name})`, async () => {
    let enabled = true;
    let requestCalls = 0;
    const api = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: false }; }
        return { ok: true, enabled, needsReload: false };
      },
      permissions: {
        async contains() { return false; },
        async request() { requestCalls++; throw new Error('must not call request on turn off'); }
      }
    });
    const { get } = await runPopup(target, api);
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

  test(`full grant/deny/revoked/recovery lifecycle works (${target.name})`, async () => {
    let enabled = false;
    let granted = false;
    let allowPrompt = false;
    let requestCalls = 0;
    const api = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: enabled }; }
        return { ok: true, enabled, needsReload: false };
      },
      permissions: {
        async contains() { return granted; },
        async request() {
          requestCalls++;
          if (!allowPrompt) return false;
          granted = true;
          return true;
        }
      }
    });
    const { get } = await runPopup(target, api);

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

  test(`stale permissions.contains poll cannot overwrite newer off action and missing permissions API degrades safely (${target.name})`, async () => {
    let containsCount = 0;
    let resolveOldContains;
    let enabled = true;
    const api = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        if (message.type.endsWith('set-enabled')) { enabled = message.enabled; return { ok: true, enabled, needsReload: true }; }
        return { ok: true, enabled, needsReload: false };
      },
      permissions: {
        contains() {
          if (++containsCount === 2) return new Promise(resolve => { resolveOldContains = resolve; });
          return Promise.resolve(true);
        }
      },
      async onSendTabMessage() { return { status: { version: VERSION, state: 'waiting', responses: 0, changes: 0, rejected: 0 } }; }
    });
    const { get, triggerPoll } = await runPopup(target, api);
    triggerPoll();
    await flush();
    assert.equal(typeof resolveOldContains, 'function');

    get('toggle').handlers.click();
    await flush();
    resolveOldContains(false);
    await flush();
    assert.equal(get('enabled-label').textContent, 'افزونه خاموش است');
    assert.equal(get('grant-permission').hidden, true);
    assert.match(get('notice').textContent, /افزونه خاموش شد/);

    // Missing permissions API degrades safely.
    let minEnabled = false;
    const minimalApi = createPopupApi(target, {
      async onSendRuntimeMessage(message) {
        if (message.type.endsWith('set-enabled')) { minEnabled = message.enabled; return { ok: true, enabled: minEnabled, needsReload: minEnabled }; }
        return { ok: true, enabled: minEnabled, needsReload: false };
      }
    });
    const { get: getMin } = await runPopup(target, minimalApi);
    getMin('toggle').handlers.click();
    await flush();
    assert.equal(minEnabled, true);
    assert.equal(getMin('grant-permission').hidden, true);
    assert.equal(getMin('notice').hidden, false);
    assert.match(getMin('notice').textContent, /بارگذاری/);
  });
}
