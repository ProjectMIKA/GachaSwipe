/**
 * ✨ MIKA'S DUAL-PLATFORM SYNC GATE TESTS ✨
 *
 * Plain `node --test`, zero dependencies. Proves the shared-core sync contract
 * in scripts/sync-web-core.cjs against throwaway temp fixtures:
 *   - identical trees   -> zero drift
 *   - missing target    -> queued for copy
 *   - differing content -> queued for copy
 *   - --apply           -> byte-identical target, web-only files untouched
 *   - extras            -> reported, never deleted
 *
 * This is the gate that keeps GachaSwipe-Web byte-identical to the Layla core.
 * A silently broken gate is worse than no gate — hence the tests.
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
const { planSync, applySync, listSharedPaths, SHARED_DIRS, SHARED_FILES, WEB_ONLY } = require('../scripts/sync-web-core.cjs');

function makeFixtureRepo() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sync-'));
    const write = (rel, content) => {
        const abs = path.join(root, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
    };
    // A representative slice of the shared core
    write('src/App.jsx', 'export default function App() { return null; }\n');
    write('src/index.css', 'body { background: #050308; }\n');
    write('src/utils/oobChannel.js', 'export const OOB_VALIDATORS = {};\n');
    write('src/components/Icons.jsx', 'export const HeartIcon = () => null;\n');
    write('src/data/constants.js', 'export const APP_VERSION = "0.0.0";\n');
    write('tests/someEngine.test.mjs', '// fixture test\n');
    write('scripts/check-hook-imports.cjs', '// fixture guard\n');
    return root;
}

function cloneTree(srcRoot, destRoot) {
    fs.cpSync(srcRoot, destRoot, { recursive: true });
}

function rmTree(root) {
    fs.rmSync(root, { recursive: true, force: true });
}

// ─── planSync ───

test('planSync: identical trees report zero drift', () => {
    const source = makeFixtureRepo();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sync-target-'));
    try {
        cloneTree(source, target);
        const plan = planSync(source, target);
        assert.equal(plan.toCopy.length, 0);
        assert.ok(plan.inSync.includes('src/App.jsx'));
        assert.ok(plan.inSync.includes('src/utils/oobChannel.js'));
        assert.ok(plan.inSync.includes('tests/someEngine.test.mjs'));
    } finally {
        rmTree(source);
        rmTree(target);
    }
});

test('planSync: missing target files are queued for copy', () => {
    const source = makeFixtureRepo();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sync-target-'));
    try {
        // target has App.jsx only; everything else is missing
        fs.mkdirSync(path.join(target, 'src'), { recursive: true });
        fs.copyFileSync(path.join(source, 'src/App.jsx'), path.join(target, 'src/App.jsx'));
        const plan = planSync(source, target);
        assert.ok(plan.toCopy.includes('src/index.css'));
        assert.ok(plan.toCopy.includes('src/utils/oobChannel.js'));
        assert.ok(plan.toCopy.includes('tests/someEngine.test.mjs'));
        assert.ok(!plan.toCopy.includes('src/App.jsx'));
    } finally {
        rmTree(source);
        rmTree(target);
    }
});

test('planSync: differing content is flagged even when the file exists', () => {
    const source = makeFixtureRepo();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sync-target-'));
    try {
        cloneTree(source, target);
        fs.writeFileSync(path.join(target, 'src/utils/oobChannel.js'), '// stale web copy\n');
        const plan = planSync(source, target);
        assert.deepEqual(plan.toCopy, ['src/utils/oobChannel.js']);
        // Contract bookkeeping: every shared path is accounted for exactly once.
        assert.equal(plan.inSync.length + plan.toCopy.length + plan.missingInSource.length, plan.sourceFiles.length);
        // The fixture omits three fixed contract files (lame.all.js + two scripts).
        assert.ok(plan.missingInSource.includes('src/lame.all.js'));
        assert.ok(plan.missingInSource.includes('scripts/sync-web-core.cjs'));
    } finally {
        rmTree(source);
        rmTree(target);
    }
});

test('planSync: web-only extras are reported but never queued for deletion', () => {
    const source = makeFixtureRepo();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sync-target-'));
    try {
        cloneTree(source, target);
        fs.writeFileSync(path.join(target, 'tests/webOnlyExtra.test.mjs'), '// web-only\n');
        const plan = planSync(source, target);
        assert.equal(plan.toCopy.length, 0);
        assert.ok(plan.targetExtras.includes('tests/webOnlyExtra.test.mjs'));
    } finally {
        rmTree(source);
        rmTree(target);
    }
});

// ─── applySync ───

test('applySync: copies drifted files byte-identically and preserves web-only surfaces', () => {
    const source = makeFixtureRepo();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sync-target-'));
    try {
        cloneTree(source, target);
        // Drift one shared file
        fs.writeFileSync(path.join(target, 'src/data/constants.js'), 'export const APP_VERSION = "stale";\n');
        // Web-only surfaces that must survive untouched
        fs.mkdirSync(path.join(target, 'src/web/components'), { recursive: true });
        fs.mkdirSync(path.join(target, 'e2e'), { recursive: true });
        fs.writeFileSync(path.join(target, 'src/main.jsx'), '// web boot layer\n');
        fs.writeFileSync(path.join(target, 'src/web/components/ApiMatrix.jsx'), '// web-only\n');
        fs.writeFileSync(path.join(target, 'e2e/export-download.spec.mjs'), '// web-only spec\n');
        fs.writeFileSync(path.join(target, 'tests/webOnlyExtra.test.mjs'), '// web-only test\n');

        const plan = planSync(source, target);
        assert.deepEqual(plan.toCopy, ['src/data/constants.js']);

        const copied = applySync(source, target, plan);
        assert.deepEqual(copied, ['src/data/constants.js']);
        assert.equal(
            fs.readFileSync(path.join(target, 'src/data/constants.js'), 'utf8'),
            fs.readFileSync(path.join(source, 'src/data/constants.js'), 'utf8')
        );

        // Web-only surfaces untouched
        assert.equal(fs.readFileSync(path.join(target, 'src/main.jsx'), 'utf8'), '// web boot layer\n');
        assert.equal(fs.readFileSync(path.join(target, 'src/web/components/ApiMatrix.jsx'), 'utf8'), '// web-only\n');
        assert.equal(fs.readFileSync(path.join(target, 'e2e/export-download.spec.mjs'), 'utf8'), '// web-only spec\n');
        assert.equal(fs.readFileSync(path.join(target, 'tests/webOnlyExtra.test.mjs'), 'utf8'), '// web-only test\n');

        // Post-apply the tree is fully in sync
        const after = planSync(source, target);
        assert.equal(after.toCopy.length, 0);
    } finally {
        rmTree(source);
        rmTree(target);
    }
});

test('applySync: creates missing directories for newly ported modules', () => {
    const source = makeFixtureRepo();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sync-target-'));
    try {
        fs.mkdirSync(path.join(source, 'src/modules/PresetCtrl'), { recursive: true });
        fs.writeFileSync(path.join(source, 'src/modules/PresetCtrl/index.js'), 'export {};\n');
        const plan = planSync(source, target);
        assert.ok(plan.toCopy.includes('src/modules/PresetCtrl/index.js'));
        applySync(source, target, plan);
        assert.equal(fs.readFileSync(path.join(target, 'src/modules/PresetCtrl/index.js'), 'utf8'), 'export {};\n');
    } finally {
        rmTree(source);
        rmTree(target);
    }
});

// ─── Contract sanity ───

test('contract: web-only surfaces never appear in the shared-core lists', () => {
    for (const webOnly of WEB_ONLY) {
        const plain = webOnly.replace('/**', '');
        assert.ok(!SHARED_FILES.includes(plain), `web-only file leaked into SHARED_FILES: ${plain}`);
        assert.ok(!SHARED_DIRS.some((d) => plain === d || plain.startsWith(d + '/')), `web-only path leaked into SHARED_DIRS: ${plain}`);
    }
    assert.ok(SHARED_FILES.includes('src/App.jsx'));
    assert.ok(SHARED_FILES.includes('scripts/sync-web-core.cjs'));
    assert.ok(SHARED_DIRS.includes('src/utils'));
});

test('contract: listSharedPaths returns sorted unique paths', () => {
    const root = makeFixtureRepo();
    try {
        const paths = listSharedPaths(root);
        const sorted = [...paths].sort();
        assert.deepEqual(paths, sorted);
        assert.equal(new Set(paths).size, paths.length);
    } finally {
        rmTree(root);
    }
});

