import { FLOW_HOME, FLOW_MATCH, STATUS_MESSAGE, isFlowPage } from '../shared/constants.js';
import { getExtensionApi } from '../shared/extension.js';
import { sanitizeDiagnostic } from '../core/diagnostics.js';
import { copy } from './copy.js';

const api = getExtensionApi();
const find = id => document.getElementById(id);
const state = { enabled: false, busy: true, tab: null, status: 'waiting', reload: false, error: '', hasPermission: true };
let inspecting = false;
let inspectionVersion = 0;
const noticeStates = new Set(['disabledReload', 'reload', 'paused', 'schema-mismatch', 'error', 'permissionRequired']);

function render() {
  find('toggle').setAttribute('aria-checked', String(state.enabled));
  find('toggle').disabled = state.busy;
  find('enabled-label').textContent = state.enabled ? 'افزونه روشن است' : 'افزونه خاموش است';
  find('notice').hidden = !noticeStates.has(state.status) || !!state.error;
  find('notice').textContent = noticeStates.has(state.status) ? copy[state.status] : '';
  find('refresh').hidden = !isFlowPage(state.tab?.url) || !['reload', 'disabledReload'].includes(state.status);
  find('refresh').disabled = state.busy;
  find('grant-permission').hidden = !(state.enabled && !state.hasPermission);
  find('grant-permission').disabled = state.busy;
  find('error').textContent = state.error ? copy[state.error] : '';
}

async function request(message) {
  const response = await api.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || 'UNAVAILABLE');
  return response;
}

async function hasHostPermission() {
  if (typeof api.permissions?.contains !== 'function') return true;
  try { return Boolean(await api.permissions.contains({ origins: [FLOW_MATCH] })); }
  catch { return false; }
}

function requestHostPermission() {
  if (typeof api.permissions?.request !== 'function') return Promise.resolve(false);
  try { return Promise.resolve(api.permissions.request({ origins: [FLOW_MATCH] })).then(Boolean, () => false); }
  catch { return Promise.resolve(false); }
}

async function inspectTab() {
  if (inspecting) return;
  inspecting = true;
  const version = ++inspectionVersion;
  try {
    const hasPermission = await hasHostPermission();
    if (version !== inspectionVersion) return;
    state.hasPermission = hasPermission;
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (version !== inspectionVersion) return;
    state.tab = tab;
    if (!state.enabled) { state.status = state.reload ? 'disabledReload' : 'disabled'; return; }
    if (!state.hasPermission) { state.status = 'permissionRequired'; return; }
    if (!isFlowPage(state.tab?.url)) { state.status = state.reload ? 'reload' : 'noTab'; return; }
    try {
      const response = await api.tabs.sendMessage(state.tab.id, { type: STATUS_MESSAGE }, { frameId: 0 });
      if (version !== inspectionVersion) return;
      const diagnostic = sanitizeDiagnostic(response?.status);
      state.status = diagnostic && diagnostic.state !== 'disabled' ? diagnostic.state : 'reload';
    } catch { if (version === inspectionVersion) state.status = 'reload'; }
  } catch { if (version === inspectionVersion) state.status = state.enabled ? (state.hasPermission ? 'noTab' : 'permissionRequired') : 'disabled'; }
  finally { if (version === inspectionVersion) { inspecting = false; render(); } }
}

function startBusyAction() {
  // Ignore a previous poll that finishes after this newer user action.
  inspectionVersion++; inspecting = false;
  state.busy = true; state.error = ''; render();
}

async function applyEnabledState(message) {
  try {
    const result = await request(message);
    state.enabled = result.enabled; state.reload = result.needsReload;
    await inspectTab();
  } catch (error) { state.error = error.message === 'RECOVERY_REQUIRED' ? 'recovery' : 'saveError'; }
  finally { state.busy = false; render(); }
}

async function requestAndEnable(permissionPromise) {
  const granted = await permissionPromise;
  if (!granted) { state.hasPermission = false; state.error = 'permissionDenied'; state.busy = false; render(); return; }
  state.hasPermission = true;
  await applyEnabledState({ type: 'flow-problem/set-enabled', enabled: true });
}

find('toggle').addEventListener('click', () => {
  if (state.busy) return;
  if (state.enabled) {
    startBusyAction();
    void applyEnabledState({ type: 'flow-problem/set-enabled', enabled: false });
    return;
  }
  if (!state.hasPermission) {
    const permissionPromise = requestHostPermission();
    startBusyAction();
    void requestAndEnable(permissionPromise);
    return;
  }
  startBusyAction();
  void (async () => {
    const hasPermission = await hasHostPermission();
    await requestAndEnable(hasPermission ? Promise.resolve(true) : requestHostPermission());
  })();
});

find('grant-permission').addEventListener('click', () => {
  if (state.busy) return;
  const permissionPromise = requestHostPermission();
  startBusyAction();
  void requestAndEnable(permissionPromise);
});

find('open').addEventListener('click', () => {
  void api.tabs.create({ url: FLOW_HOME }).catch(() => { state.error = 'unavailable'; render(); });
});

find('refresh').addEventListener('click', async () => {
  if (state.busy || !state.tab?.id) return;
  state.busy = true; state.error = ''; render();
  try {
    const tab = await api.tabs.get(state.tab.id);
    if (!isFlowPage(tab.url)) throw new Error('NOT_FLOW');
    const url = new URL(tab.url);
    if (url.pathname === '/unsupported-country' || url.pathname === '/unsupported-country/') {
      url.pathname = '/';
      await api.tabs.update(tab.id, { url: url.href });
    } else await api.tabs.reload(tab.id);
    state.reload = false;
    window.close();
  } catch (error) { state.error = error.message === 'NOT_FLOW' ? 'tabError' : 'unavailable'; }
  finally { state.busy = false; render(); }
});

for (const page of ['help', 'privacy']) {
  find(page).addEventListener('click', () => {
    void api.tabs.create({ url: api.runtime.getURL(`ui/${page}.html`) }).catch(() => { state.error = 'unavailable'; render(); });
  });
}

async function initialize() {
  try {
    const settings = await request({ type: 'flow-problem/get-state' });
    state.enabled = settings.enabled;
    state.reload = !!settings.needsReload;
    await inspectTab();
  } catch { state.error = 'unavailable'; }
  finally { state.busy = false; render(); }
}
render();
void initialize();
const timer = window.setInterval(() => { if (!state.busy) void inspectTab(); }, 1500);
window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
