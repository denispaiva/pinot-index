import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

test('el paquete instalado exporta ENGINE_VERSION igual a la versión de su manifiesto', () => {
  const work = mkdtempSync(join(tmpdir(), 'pinot-ev-'));
  try {
    const packDir = join(work, 'pack');
    const consumer = join(work, 'consumer');
    execFileSync('mkdir', ['-p', packDir, consumer]);
    execFileSync(npm, ['pack', '--silent', '--pack-destination', packDir], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    const [tgz] = readdirSync(packDir).filter((f) => f.endsWith('.tgz'));
    assert.ok(tgz, 'npm pack no produjo un .tgz');
    writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
    execFileSync(npm, ['install', '--silent', '--no-audit', '--no-fund', '--offline', join(packDir, tgz)], {
      cwd: consumer,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const require = createRequire(join(consumer, 'index.js'));
    const pkg = require('pinot-index');
    const manifest = JSON.parse(readFileSync(join(consumer, 'node_modules/pinot-index/package.json'), 'utf8'));
    assert.equal(pkg.ENGINE_VERSION, manifest.version);
    assert.equal(manifest.version, JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version);
    assert.equal(typeof pkg.computeJourneyScores, 'function');
    const dts = readFileSync(join(consumer, 'node_modules/pinot-index/lib/engineVersion.d.ts'), 'utf8');
    assert.match(dts, new RegExp(`"${manifest.version.replaceAll('.', '\\.')}"`));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
