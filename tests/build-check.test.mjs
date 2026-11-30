import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTarget } from '../scripts/build.mjs';
import { checkTarget } from '../scripts/check.mjs';
import { BRAND_NAME, FLOW_MATCH, VERSION } from '../src/shared/constants.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('buildTarget builds both chrome and firefox outputs with target-specific manifests', async () => {
  const tempBase = await mkdtemp(join(tmpdir(), 'flow-runner-build-'));
  const chromeOut = join(tempBase, 'chrome');
  const firefoxOut = join(tempBase, 'firefox');
  try {
    await buildTarget('chrome', chromeOut);
    await buildTarget('firefox', firefoxOut);

    const chromeManifest = JSON.parse(await readFile(join(chromeOut, 'manifest.json'), 'utf8'));
    assert.equal(chromeManifest.manifest_version, 3);
    assert.equal(chromeManifest.name, BRAND_NAME);
    assert.equal(chromeManifest.version, VERSION);
    assert.equal(chromeManifest.minimum_chrome_version, '120');
    assert.deepEqual(chromeManifest.background, { service_worker: 'background/worker.js', type: 'module' });
    assert.equal(chromeManifest.browser_specific_settings, undefined);
    assert.deepEqual(chromeManifest.permissions.sort(), ['scripting', 'storage']);
    assert.deepEqual(chromeManifest.host_permissions, [FLOW_MATCH]);

    const firefoxManifest = JSON.parse(await readFile(join(firefoxOut, 'manifest.json'), 'utf8'));
    assert.equal(firefoxManifest.manifest_version, 3);
    assert.equal(firefoxManifest.name, BRAND_NAME);
    assert.equal(firefoxManifest.version, VERSION);
    assert.equal(firefoxManifest.minimum_chrome_version, undefined);
    assert.deepEqual(firefoxManifest.background, { scripts: ['background/worker.js'], type: 'module' });
    assert.deepEqual(firefoxManifest.browser_specific_settings, {
      gecko: {
        id: 'flow-runner@mojtabakhedri.github.io',
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['none'] }
      },
      gecko_android: {
        strict_min_version: '142.0'
      }
    });
    assert.deepEqual(firefoxManifest.permissions.sort(), ['scripting', 'storage']);
    assert.deepEqual(firefoxManifest.host_permissions, [FLOW_MATCH]);
    assert.equal(
      firefoxManifest.content_security_policy.extension_pages,
      chromeManifest.content_security_policy.extension_pages
    );

    await checkTarget('chrome', chromeOut);
    await checkTarget('firefox', firefoxOut);
  } finally {
    await rm(tempBase, { recursive: true, force: true });
  }
});

test('checkTarget passes on valid chrome and firefox builds', async () => {
  await checkTarget('chrome');
  await checkTarget('firefox');
});

test('checkTarget rejects bad manifests, unsafe CSPs, and unexpected files', async () => {
  const cases = [
    {
      target: 'firefox',
      name: 'firefox manifest containing service_worker',
      mutateManifest: m => { m.background.service_worker = 'background/worker.js'; }
    },
    {
      target: 'firefox',
      name: 'firefox manifest containing minimum_chrome_version',
      mutateManifest: m => { m.minimum_chrome_version = '120'; }
    },
    {
      target: 'firefox',
      name: 'firefox manifest missing data_collection_permissions',
      mutateManifest: m => { delete m.browser_specific_settings.gecko.data_collection_permissions; }
    },
    {
      target: 'firefox',
      name: 'firefox manifest with unsafe CSP',
      mutateManifest: m => { m.content_security_policy.extension_pages = "script-src 'self' 'unsafe-eval'"; }
    },
    {
      target: 'chrome',
      name: 'chrome manifest containing browser_specific_settings',
      mutateManifest: m => { m.browser_specific_settings = { gecko: { id: 'x@y' } }; }
    },
    {
      target: 'firefox',
      name: 'firefox manifest missing script-src directive',
      mutateManifest: m => { m.content_security_policy.extension_pages = "object-src 'none'"; }
    },
    {
      target: 'firefox',
      name: 'firefox manifest with wrong gecko strict_min_version',
      mutateManifest: m => { m.browser_specific_settings.gecko.strict_min_version = '128.0'; }
    },
    {
      target: 'chrome',
      name: 'chrome manifest missing minimum_chrome_version',
      mutateManifest: m => { delete m.minimum_chrome_version; }
    },
    {
      target: 'firefox',
      name: 'extra unexpected file in output directory',
      mutateDir: async dir => { await writeFile(join(dir, 'extra.txt'), 'unexpected'); }
    }
  ];

  for (const item of cases) {
    const tempDir = await mkdtemp(join(tmpdir(), 'flow-runner-check-'));
    try {
      const sourceDir = join(root, item.target === 'chrome' ? 'dist' : 'dist-firefox');
      await cp(sourceDir, tempDir, { recursive: true });
      if (item.mutateManifest) {
        const manifestPath = join(tempDir, 'manifest.json');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
        item.mutateManifest(manifest);
        await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
      }
      if (item.mutateDir) await item.mutateDir(tempDir);
      await assert.rejects(() => checkTarget(item.target, tempDir), new RegExp(''), `Expected rejection for ${item.name}`);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }
});

test('buildTarget and checkTarget reject unknown targets', async () => {
  await assert.rejects(() => buildTarget('safari'), /Unsupported build target/);
  await assert.rejects(() => checkTarget('safari'), /Unsupported check target/);
});
