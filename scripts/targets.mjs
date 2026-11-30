import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../src/shared/constants.js';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TARGETS = ['chrome', 'firefox'];
export const TARGET_DIRS = { chrome: 'dist', firefox: 'dist-firefox' };
export const TARGET_CONFIG = {
  chrome: { dir: TARGET_DIRS.chrome, esbuildTarget: 'chrome120', archive: `flow-runner-${VERSION}.zip` },
  firefox: { dir: TARGET_DIRS.firefox, esbuildTarget: 'firefox140', archive: `flow-runner-${VERSION}-firefox.zip` }
};

export const FIREFOX_BROWSER_SETTINGS = {
  gecko: {
    id: 'flow-runner@mojtabakhedri.github.io',
    strict_min_version: '140.0',
    data_collection_permissions: { required: ['none'] }
  },
  gecko_android: {
    strict_min_version: '142.0'
  }
};

/** Run a per-target task when a script module is executed directly from the CLI. */
export async function runTargetCli(importMetaUrl, run) {
  if (resolve(process.argv[1] || '') !== fileURLToPath(importMetaUrl)) return;
  const requested = process.argv[2] ? [process.argv[2]] : TARGETS;
  for (const target of requested) await run(target);
}
