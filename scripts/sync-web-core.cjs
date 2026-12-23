#!/usr/bin/env node
/**
 * ✨ MIKA'S DUAL-PLATFORM CORE SYNC ✨
 *
 * WHY: GachaSwipe-Web is a 1:1 port of the GachaSwipe Layla app whose shared core
 * MUST stay byte-identical to the Layla source of truth. The v2.7.86 -> v2.7.94
 * catch-up was a hand port (a whole session), and before that the drift sat
 * unnoticed for 6 days while a community user lost trust in exports. This gate
 * turns drift into a COMMAND:
 *
 *   node scripts/sync-web-core.cjs --check    # exit 1 when the web core drifts
 *   node scripts/sync-web-core.cjs --apply    # copy Layla -> web (never deletes)
 *
 * This file is part of the shared core (byte-identical in BOTH repos):
 *  - run inside GachaSwipe     -> source = this repo,   target = ../GachaSwipe-Web
 *  - run inside GachaSwipe-Web -> source = ../GachaSwipe, target = this repo
 *  - --source / --target override either side explicitly.
 *
 * WEB-ONLY SURFACES ARE NEVER TOUCHED (never walked, never copied, never deleted):
 *   src/main.jsx (boot layer), src/web/** (LaylaWebSDK shim platform), src/web
 *   assets, index.html, vite.config.js, package.json, public/**, e2e/**,
 *   playwright.config.mjs, dist/**, node_modules/**.
 *
 * Zero dependencies. Node >= 18. House style: `> SNAKE_CASE` + emoji.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ─── The shared-core contract ───
// Directories whose ENTIRE contents belong to the Layla source of truth.
const SHARED_DIRS = [
    'src/components',
    'src/context',
    'src/data',
    'src/db',
    'src/modules',
    'src/utils',
    'tests',
];

// Individual shared files (everything not covered by a shared dir above).
const SHARED_FILES = [
    'src/App.jsx',
    'src/index.css',
    'src/lame.all.js',
    'scripts/check-hook-imports.cjs',
    'scripts/check-deps-order.cjs',
    'scripts/sync-web-core.cjs',
];

// Documented web-only surface — never part of the sync. Kept as data so the
// contract is inspectable (and diff-reviewable) instead of folklore.
const WEB_ONLY = [
    'src/main.jsx',
    'src/web/**',
    'index.html',
    'vite.config.js',
    'package.json',
    'public/**',
    'e2e/**',
    'playwright.config.mjs',
];

function toPosix(p) {
    return p.split(path.sep).join('/');
}

function walkFiles(root, relDir, out = []) {
    const abs = path.join(root, relDir);
    if (!fs.existsSync(abs)) return out;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
        const rel = toPosix(path.join(relDir, entry.name));
        if (entry.isDirectory()) {
            walkFiles(root, rel, out);
        } else if (entry.isFile()) {
            out.push(rel);
        }
    }
    return out;
}

function listSharedPaths(root) {
    const files = new Set(SHARED_FILES);
    for (const dir of SHARED_DIRS) {
        for (const rel of walkFiles(root, dir)) files.add(rel);
    }
    return Array.from(files).sort();
}

function sha256File(absPath) {
    return crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
}

/**
 * Compare the shared core of source (Layla) against target (web).
 * Returns { sourceFiles, toCopy, inSync, missingInSource, targetExtras }.
 * `targetExtras` = files under shared dirs in the target that Layla does not
 * have (informational only — we never delete; a dead web-only leftover is a
 * human decision, not an automatic one).
 */
function planSync(sourceRoot, targetRoot) {
    const sourceFiles = listSharedPaths(sourceRoot);
    const toCopy = [];
    const inSync = [];
    const missingInSource = [];
    for (const rel of sourceFiles) {
        const srcAbs = path.join(sourceRoot, rel);
        const tgtAbs = path.join(targetRoot, rel);
        if (!fs.existsSync(srcAbs)) {
            missingInSource.push(rel);
            continue;
        }
        if (!fs.existsSync(tgtAbs)) {
            toCopy.push(rel);
            continue;
        }
        if (sha256File(srcAbs) !== sha256File(tgtAbs)) {
            toCopy.push(rel);
            continue;
        }
        inSync.push(rel);
    }
    const sourceSet = new Set(sourceFiles);
    const targetExtras = [];
    for (const dir of SHARED_DIRS) {
        for (const rel of walkFiles(targetRoot, dir)) {
            if (!sourceSet.has(rel)) targetExtras.push(rel);
        }
    }
    return { sourceFiles, toCopy, inSync, missingInSource, targetExtras: targetExtras.sort() };
}

/**
 * Copy the drifted/missing shared files source -> target. Never deletes, never
 * touches web-only surfaces. Returns the list of copied relative paths.
 */
function applySync(sourceRoot, targetRoot, plan) {
    const copied = [];
    for (const rel of plan.toCopy) {
        const srcAbs = path.join(sourceRoot, rel);
        const tgtAbs = path.join(targetRoot, rel);
        fs.mkdirSync(path.dirname(tgtAbs), { recursive: true });
        fs.copyFileSync(srcAbs, tgtAbs);
        copied.push(rel);
    }
    return copied;
}

/**
 * Default roots with platform detection: the repo containing this script is
 * the source when it is Layla, and the target when it is the web port.
 */
function resolveRoots(options = {}) {
    const scriptRepoRoot = path.resolve(__dirname, '..');
    const isWebRepo = fs.existsSync(path.join(scriptRepoRoot, 'src', 'web'));
    const defaultSource = isWebRepo
        ? path.resolve(scriptRepoRoot, '..', 'GachaSwipe')
        : scriptRepoRoot;
    const defaultTarget = isWebRepo
        ? scriptRepoRoot
        : path.resolve(scriptRepoRoot, '..', 'GachaSwipe-Web');
    return {
        sourceRoot: path.resolve(options.sourceRoot || defaultSource),
        targetRoot: path.resolve(options.targetRoot || defaultTarget),
    };
}

function formatReport(plan, mode, sourceRoot, targetRoot) {
    const lines = [];
    lines.push(`> SHARED_CORE_SYNC [${mode.toUpperCase()}]`);
    lines.push(`> SOURCE: ${sourceRoot}`);
    lines.push(`> TARGET: ${targetRoot}`);
    lines.push(`  📦 ${plan.sourceFiles.length} shared files · ✅ ${plan.inSync.length} in sync · ⚠️ ${plan.toCopy.length} drifted/missing`);
    if (plan.missingInSource.length > 0) {
        lines.push(`> SOURCE MISSING (${plan.missingInSource.length}) — listed in contract but absent from source:`);
        for (const rel of plan.missingInSource) lines.push(`   ❓ ${rel}`);
    }
    if (plan.targetExtras.length > 0) {
        lines.push(`> WEB-ONLY EXTRAS (${plan.targetExtras.length}) — kept, never auto-deleted:`);
        for (const rel of plan.targetExtras) lines.push(`   ＋ ${rel}`);
    }
    if (plan.toCopy.length === 0) {
        lines.push('> RESULT: ✨ CORE IN SYNC (shared core is byte-identical)');
    } else {
        lines.push(`> DRIFT (${plan.toCopy.length}):`);
        for (const rel of plan.toCopy) lines.push(`   ⚠️ ${rel}`);
        lines.push(mode === 'apply'
            ? '> RESULT: 🌱 APPLIED — re-run --check to confirm'
            : '> RESULT: 🚨 DRIFT DETECTED — run `node scripts/sync-web-core.cjs --apply`');
    }
    return lines.join('\n');
}

function main(argv) {
    let mode = 'check';
    const options = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--check') mode = 'check';
        else if (arg === '--apply') mode = 'apply';
        else if (arg === '--source') options.sourceRoot = argv[++i];
        else if (arg === '--target') options.targetRoot = argv[++i];
        else if (arg === '--help' || arg === '-h') {
            console.log('Usage: node scripts/sync-web-core.cjs [--check|--apply] [--source <dir>] [--target <dir>]');
            console.log(`Shared dirs:  ${SHARED_DIRS.join(', ')}`);
            console.log(`Shared files: ${SHARED_FILES.join(', ')}`);
            console.log(`Web-only (never touched): ${WEB_ONLY.join(', ')}`);
            return 0;
        } else {
            console.error(`> UNKNOWN_FLAG ${arg} (see --help)`);
            return 2;
        }
    }

    const { sourceRoot, targetRoot } = resolveRoots(options);
    if (!fs.existsSync(path.join(sourceRoot, 'src', 'App.jsx'))) {
        console.error(`> SOURCE_INVALID: no src/App.jsx under ${sourceRoot}`);
        console.error('  Pass --source <path-to-GachaSwipe> (defaults to the sibling repo).');
        return 2;
    }
    if (!fs.existsSync(targetRoot)) {
        console.error(`> TARGET_MISSING: ${targetRoot}`);
        console.error('  Pass --target <path-to-GachaSwipe-Web> (defaults to the sibling repo).');
        return 2;
    }

    const plan = planSync(sourceRoot, targetRoot);
    console.log(formatReport(plan, mode, sourceRoot, targetRoot));

    if (mode === 'apply' && plan.toCopy.length > 0) {
        const copied = applySync(sourceRoot, targetRoot, plan);
        console.log(`> COPIED (${copied.length}):`);
        for (const rel of copied) console.log(`   ➜ ${rel}`);
        console.log('> NEXT: (in GachaSwipe-Web) npm test && npx playwright test && npm run build, then deploy; bump its package.json version to match the core sync.');
        return 0;
    }
    if (mode === 'check' && plan.toCopy.length > 0) return 1;
    return 0;
}

module.exports = {
    SHARED_DIRS,
    SHARED_FILES,
    WEB_ONLY,
    listSharedPaths,
    planSync,
    applySync,
    resolveRoots,
    formatReport,
};

if (require.main === module) {
    process.exit(main(process.argv.slice(2)));
}


