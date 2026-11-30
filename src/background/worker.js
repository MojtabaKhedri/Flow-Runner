import { getExtensionApi } from '../shared/extension.js';
import { createController } from './controller.js';

const BUILD_TARGET = typeof __FLOW_RUNNER_TARGET__ === 'undefined' ? 'chrome' : __FLOW_RUNNER_TARGET__;
const api = getExtensionApi();
const controller = createController(api, { requireStorageAccessLevel: BUILD_TARGET !== 'firefox' });
const initialize = (stopExisting = false) => controller.initialize({ stopExisting }).catch(() => console.warn('Flow Runner: initialization failed. Open the extension to retry.'));
api.runtime.onInstalled.addListener(() => { void initialize(true); });
api.runtime.onStartup.addListener(() => { void initialize(); });
void initialize();

api.runtime.onMessage.addListener((message, sender, respond) => {
  // Control messages are accepted only from this exact packaged popup.
  if (sender.id !== api.runtime.id || sender.tab || sender.url !== api.runtime.getURL('ui/popup.html')) return;
  let operation;
  if (message?.type === 'flow-problem/get-state') operation = controller.getState();
  else if (message?.type === 'flow-problem/set-enabled' && typeof message.enabled === 'boolean') operation = controller.setEnabled(message.enabled);
  else return;
  operation.then(state => respond({ ok: true, ...state }), error => {
    respond({ ok: false, error: error.message === 'RECOVERY_REQUIRED' ? 'RECOVERY_REQUIRED' : 'SETTING_FAILED' });
  });
  return true;
});
