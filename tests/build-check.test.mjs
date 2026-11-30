import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { inflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTarget } from '../scripts/build.mjs';
import { checkTarget } from '../scripts/check.mjs';
import { packageTarget } from '../scripts/package.mjs';
import { BRAND_NAME, FLOW_MATCH, VERSION } from '../src/shared/constants.js';

const execFileAsync = promisify(execFile);

function readZipEntries(buffer) {
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= 0; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocdOffset = i; break; }
  }
  assert.notEqual(eocdOffset, -1, 'Missing ZIP end of central directory');
  const count = buffer.readUInt16LE(eocdOffset + 10);
  let cursor = buffer.readUInt32LE(eocdOffset + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50, 'Invalid ZIP central directory signature');
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50, 'Invalid ZIP local file header signature');
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, method === 8 ? inflateRawSync(raw) : raw);
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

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

test('packageTarget emits target-specific .zip with manifest.json at archive root', async () => {
  const tempBase = await mkdtemp(join(tmpdir(), 'flow-runner-pkg-'));
  try {
    const chromeOut = join(tempBase, 'chrome');
    const firefoxOut = join(tempBase, 'firefox');
    await buildTarget('chrome', chromeOut);
    await buildTarget('firefox', firefoxOut);

    const chromeZip = join(tempBase, `flow-runner-${VERSION}.zip`);
    const firefoxZip = join(tempBase, `flow-runner-${VERSION}-firefox.zip`);
    await packageTarget('chrome', { sourceDir: chromeOut, destination: chromeZip });
    await packageTarget('firefox', { sourceDir: firefoxOut, destination: firefoxZip });

    const chromeEntries = readZipEntries(await readFile(chromeZip));
    const firefoxEntries = readZipEntries(await readFile(firefoxZip));

    assert(chromeEntries.has('manifest.json'));
    assert(firefoxEntries.has('manifest.json'));
    assert.equal(chromeEntries.size, 19);
    assert.equal(firefoxEntries.size, 19);

    const chromeManifest = JSON.parse(chromeEntries.get('manifest.json').toString('utf8'));
    assert.equal(chromeManifest.background?.service_worker, 'background/worker.js');
    assert.equal(chromeManifest.browser_specific_settings, undefined);

    const firefoxManifest = JSON.parse(firefoxEntries.get('manifest.json').toString('utf8'));
    assert.deepEqual(firefoxManifest.background?.scripts, ['background/worker.js']);
    assert.equal(firefoxManifest.browser_specific_settings?.gecko?.id, 'flow-runner@mojtabakhedri.github.io');
    assert.deepEqual(firefoxEntries.get('background/worker.js'), await readFile(join(firefoxOut, 'background', 'worker.js')));
  } finally {
    await rm(tempBase, { recursive: true, force: true });
  }
});

test('packageTarget is reproducible, enforces checkTarget before zipping, and rejects unknown targets', async () => {
  await assert.rejects(() => packageTarget('safari'), /Unsupported package target/);

  const tempBase = await mkdtemp(join(tmpdir(), 'flow-runner-pkg-guard-'));
  try {
    const firefoxOutA = join(tempBase, 'firefox-a');
    const firefoxOutB = join(tempBase, 'firefox-b');
    await buildTarget('firefox', firefoxOutA);
    await buildTarget('firefox', firefoxOutB);

    const zipA = join(tempBase, 'a.zip');
    const zipB = join(tempBase, 'b.zip');
    await packageTarget('firefox', { sourceDir: firefoxOutA, destination: zipA });
    await packageTarget('firefox', { sourceDir: firefoxOutB, destination: zipB });
    assert(Buffer.compare(await readFile(zipA), await readFile(zipB)) === 0, 'Firefox ZIP must be byte-for-byte reproducible');

    await writeFile(join(firefoxOutA, 'unexpected.txt'), 'nope');
    const blockedZip = join(tempBase, 'blocked.zip');
    await assert.rejects(() => packageTarget('firefox', { sourceDir: firefoxOutA, destination: blockedZip }), /Unexpected or missing release files/);
    await assert.rejects(() => access(blockedZip));
  } finally {
    await rm(tempBase, { recursive: true, force: true });
  }
});

test('package.json defines dual-target package scripts and CLI emits only .zip artifacts without .xpi', async () => {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.version, VERSION);
  assert.equal(pkg.scripts.package, 'node scripts/package.mjs');
  assert.equal(pkg.scripts['package:chrome'], 'node scripts/package.mjs chrome');
  assert.equal(pkg.scripts['package:firefox'], 'node scripts/package.mjs firefox');
  assert.deepEqual(pkg.devDependencies, { esbuild: '0.28.2' });

  await execFileAsync(process.execPath, [join(root, 'scripts', 'package.mjs')], { cwd: root });
  const releaseDir = join(root, 'release');
  const releaseFiles = await readdir(releaseDir);
  assert(releaseFiles.includes(`flow-runner-${VERSION}.zip`), 'Missing Chrome release ZIP');
  assert(releaseFiles.includes(`flow-runner-${VERSION}-firefox.zip`), 'Missing Firefox release ZIP');
  assert(!releaseFiles.some(name => name.endsWith('.xpi')), 'Must not emit unsigned .xpi files');
});

test('privacy docs preserve Chrome Web Store Limited Use disclosure without Chrome-only storage wording', async () => {
  const privacyMd = await readFile(join(root, 'PRIVACY.md'), 'utf8');
  const privacyHtml = await readFile(join(root, 'public', 'ui', 'privacy.html'), 'utf8');

  for (const [name, content] of [['PRIVACY.md', privacyMd], ['public/ui/privacy.html', privacyHtml]]) {
    assert(content.includes('Chrome Web Store'), `${name} must preserve Chrome Web Store disclosure`);
    assert(content.includes('استفاده محدود'), `${name} must preserve Limited Use clause`);
    assert(!content.includes('chrome.storage.local'), `${name} must use browser-neutral local storage wording`);
  }
});
