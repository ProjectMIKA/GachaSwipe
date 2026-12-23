#!/usr/bin/env node
/**
 * ✨ MIKA'S GIT HOOK BOOTSTRAP ✨
 *
 * WHY: the pre-commit drift tripwire only exists if git is told where it
 * lives — clone never installs hooks, and a tripwire nobody armed protects
 * nobody. This wires `scripts/githooks` as core.hooksPath (idempotent, safe to
 * re-run). The hook content lives in-repo so it is versioned like everything
 * else and cannot rot outside git.
 *
 * Usage: npm run setup:hooks
 * Zero dependencies. Node >= 18.
 */
'use strict';

const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const repoRoot = path.resolve(__dirname, '..');
const hooksDir = path.join(repoRoot, 'scripts', 'githooks');
const preCommit = path.join(hooksDir, 'pre-commit');

if (!fs.existsSync(path.join(repoRoot, '.git'))) {
    console.error('> NOT_A_GIT_REPO: run this from inside the GachaSwipe repo.');
    process.exit(1);
}
if (!fs.existsSync(preCommit)) {
    console.error('> HOOK_MISSING: scripts/githooks/pre-commit not found.');
    process.exit(1);
}

try {
    execFileSync('git', ['-C', repoRoot, 'config', 'core.hooksPath', 'scripts/githooks'], { stdio: 'inherit' });
} catch (err) {
    console.error(`> HOOK_INSTALL_FAILED: ${err.stderr || err.message}`);
    process.exit(1);
}

try {
    fs.chmodSync(preCommit, 0o755);
} catch {
    // Non-fatal: odd filesystems (or Windows) may refuse; git hookPath still applies.
}

console.log('> HOOKS_WIRED: core.hooksPath = scripts/githooks (pre-commit drift tripwire active)');
console.log('> ESCAPE_HATCH: GS_ALLOW_DRIFT=1 git commit ... bypasses the tripwire for one commit.');
console.log('> NOTE: hooks are per-clone — run `npm run setup:hooks` once on every fresh clone.');
