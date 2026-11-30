import { build } from 'esbuild';
import { mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { VERSION, FLOW_MATCH, BRAND_NAME } from '../src/shared/constants.js';
import { writeIcons } from './icons.mjs';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TARGETS = ['chrome', 'firefox'];

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'; frame-ancestors 'none'";
const TARGET_CONFIG = {
  chrome: { dir: 'dist', esbuildTarget: 'chrome120' },
  firefox: { dir: 'dist-firefox', esbuildTarget: 'firefox140' }
};

function createManifest(target) {
  const icons = Object.fromEntries([16, 32, 48, 128].map(size => [size, `icons/icon-${size}.png`]));
  const base = {
    manifest_version: 3,
    name: BRAND_NAME,
    version: VERSION,
    ...(target === 'chrome' ? { minimum_chrome_version: '120' } : {}),
    default_locale: 'en',
    description: '__MSG_extensionDescription__',
    permissions: ['scripting', 'storage'],
    host_permissions: [FLOW_MATCH],
    background: target === 'chrome'
      ? { service_worker: 'background/worker.js', type: 'module' }
      : { scripts: ['background/worker.js'], type: 'module' },
    action: { default_title: BRAND_NAME, default_popup: 'ui/popup.html', default_icon: icons },
    icons,
    ...(target === 'firefox' ? {
      browser_specific_settings: {
        gecko: {
          id: 'flow-runner@mojtabakhedri.github.io',
          strict_min_version: '140.0',
          data_collection_permissions: { required: ['none'] }
        },
        gecko_android: {
          strict_min_version: '142.0'
        }
      }
    } : {}),
    content_security_policy: { extension_pages: CSP }
  };
  return base;
}

/** Build a single extension target ('chrome' or 'firefox') into its unpacked output directory. */
export async function buildTarget(target, customOutput) {
  const config = TARGET_CONFIG[target];
  if (!config) throw new Error(`Unsupported build target: ${target}`);
  const output = customOutput ? resolve(customOutput) : resolve(root, config.dir);
  // Resolve and verify the full destination before recursively replacing a build.
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const tempRoot = resolve(tmpdir());
  const relTemp = relative(tempRoot, output);
  const inTemp = customOutput && relTemp && !relTemp.startsWith('..') && !isAbsolute(relTemp);
  if ((!customOutput && relative(root, output) !== config.dir) || (customOutput && !inTemp) || pkg.name !== 'flow-runner') {
    throw new Error('Unexpected build destination or project');
  }
  if (pkg.version !== VERSION) throw new Error('Version mismatch');
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await cp(join(root, 'public'), output, { recursive: true });
  const sharedBuildOptions = {
    absWorkingDir: root, bundle: true, minify: false, sourcemap: false,
    target: config.esbuildTarget, legalComments: 'inline', charset: 'utf8',
    outdir: output, logLevel: 'warning',
    define: { __FLOW_RUNNER_TARGET__: JSON.stringify(target) }
  };
  await build({
    ...sharedBuildOptions,
    entryPoints: { 'background/worker': 'src/background/worker.js', 'ui/popup': 'src/ui/popup.js' },
    format: 'esm'
  });
  await build({
    ...sharedBuildOptions,
    entryPoints: { 'content/main': 'src/content/main.js', 'content/status': 'src/content/status.js' },
    format: 'iife'
  });
  await writeIcons(join(output, 'icons'));
  await writeFile(join(output, 'manifest.json'), JSON.stringify(createManifest(target), null, 2) + '\n');
  for (const [locale, description] of Object.entries({
    en: 'Locally adjusts a Google Flow regional configuration response, with a simple on/off switch.'
  })) {
    const folder = join(output, '_locales', locale);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'messages.json'), JSON.stringify({ extensionDescription: { message: description } }, null, 2) + '\n');
  }
  console.log(`Built ${BRAND_NAME} ${VERSION} (${target}): ${output}`);
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const requested = process.argv[2] ? [process.argv[2]] : TARGETS;
  for (const target of requested) await buildTarget(target);
}
