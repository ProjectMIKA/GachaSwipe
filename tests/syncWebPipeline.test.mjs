/**
 * ✨ MIKA'S SYNC-WEB PIPELINE TESTS ✨
 *
 * Plain `node --test`, zero dependencies. Proves the orchestrator contract in
 * scripts/sync-web-pipeline.cjs that sits ON TOP of the drift gate:
 *   - version bump touches exactly ONE line of the web package.json
 *   - shared-path detection catches core edits, never web-only surfaces
 *   - dirty-worktree detection (commit mode's fail-closed guard)
 *   - target validation refuses anything that is not GachaSwipe-Web
 *   - the chore(sync) commit convention
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// The orchestrator is Layla-ONLY: this test file rides the shared-core sync to
// GachaSwipe-Web, where the module does not exist. Skip cleanly there instead
// of failing that repo's suite (the gate + adapter tests still run web-side).
let pipeline = null;
try {
    pipeline = require('../scripts/sync-web-pipeline.cjs');
} catch {
    pipeline = null;
}
const SKIP = pipeline ? false : 'sync-web-pipeline.cjs is Layla-only (absent in GachaSwipe-Web)';
const {
    rewriteVersionField,
    readVersion,
    isSharedPath,
    sharedIntersection,
    commitMessage,
    isDirtyStatus,
    validateWebTarget,
} = pipeline || {};

const SAMPLE_PKG = `{
  "name": "gachaswipe-web",
  "private": true,
  "version": "2.7.94",
  "type": "module"
}
`;

// ─── version bump ───

test('rewriteVersionField: only the version value changes, every other byte survives', { skip: SKIP }, () => {
    const next = rewriteVersionField(SAMPLE_PKG, '2.8.0');
    assert.notEqual(next, SAMPLE_PKG);
    const before = SAMPLE_PKG.split('\n');
    const after = next.split('\n');
    assert.equal(after.length, before.length);
    const changed = before.filter((line, i) => line !== after[i]);
    assert.equal(changed.length, 1, 'exactly one line may change in a version bump');
    assert.equal(after[3], '  "version": "2.8.0",');
});

test('rewriteVersionField: no version field -> null (fail-closed)', { skip: SKIP }, () => {
    assert.equal(rewriteVersionField('{\n  "name": "x"\n}\n', '9.9.9'), null);
});

test('readVersion: reads the single source of truth', { skip: SKIP }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-pipeline-'));
    try {
        const pkg = path.join(dir, 'package.json');
        fs.writeFileSync(pkg, SAMPLE_PKG);
        assert.equal(readVersion(pkg), '2.7.94');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ─── shared-path detection ───

test('isSharedPath: shared-core edits are caught, web-only surfaces never are', { skip: SKIP }, () => {
    assert.equal(isSharedPath('src/App.jsx'), true);
    assert.equal(isSharedPath('src/components/Icons.jsx'), true);
    assert.equal(isSharedPath('src/utils/oobChannel.js'), true);
    assert.equal(isSharedPath('tests/brandOverrides.test.mjs'), true);
    assert.equal(isSharedPath('scripts/sync-web-core.cjs'), true);
    // Web-only: boot layer, adapter platform, page shell, e2e specs
    assert.equal(isSharedPath('src/main.jsx'), false);
    assert.equal(isSharedPath('src/web/adapter.js'), false);
    assert.equal(isSharedPath('index.html'), false);
    assert.equal(isSharedPath('e2e/export-download.spec.mjs'), false);
});

test('sharedIntersection: filters a staged list down to the contract', { skip: SKIP }, () => {
    const staged = ['src/App.jsx', 'src/main.jsx', 'index.html', ' src/utils/x.js ', ''];
    assert.deepEqual(sharedIntersection(staged), ['src/App.jsx', 'src/utils/x.js']);
    assert.deepEqual(sharedIntersection([]), []);
});

// ─── commit convention ───

test('commitMessage: the chore(sync) convention', { skip: SKIP }, () => {
    assert.equal(commitMessage('2.7.94'), 'chore(sync): core sync v2.7.94');
});

// ─── dirty-worktree guard ───

test('isDirtyStatus: empty porcelain is clean, any entry is dirty', { skip: SKIP }, () => {
    assert.equal(isDirtyStatus(''), false);
    assert.equal(isDirtyStatus('\n'), false);
    assert.equal(isDirtyStatus(' M src/App.jsx'), true);
    assert.equal(isDirtyStatus('?? .web/'), true);
});

// ─── target validation (fail-closed) ───

test('validateWebTarget: refuses a directory that is not the web repo', { skip: SKIP }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-pipeline-'));
    try {
        const notWeb = validateWebTarget(dir, { requireRemote: false });
        assert.equal(notWeb.ok, false);
        assert.match(notWeb.reason, /src\/web/);

        fs.mkdirSync(path.join(dir, 'src', 'web'), { recursive: true });
        assert.equal(validateWebTarget(dir, { requireRemote: false }).ok, true);

        // Strict mode on a non-git fixture cannot prove origin -> refuse.
        const strict = validateWebTarget(dir, { requireRemote: true });
        assert.equal(strict.ok, false);
        assert.match(strict.reason, /remote/i);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
