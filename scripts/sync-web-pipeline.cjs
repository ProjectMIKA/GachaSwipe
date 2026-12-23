#!/usr/bin/env node
/**
 * ✨ MIKA'S SYNC-WEB PIPELINE ✨
 *
 * WHY: the v2.7.86 -> v2.7.94 scar (web drifted 8 releases unnoticed while a
 * community user's exports silently died) proved a drift GATE only helps when
 * someone remembers to run it. This orchestrator compresses the dual-platform
 * ritual — apply, version bump, web tests/build, local chore(sync) commit —
 * into ONE command, so the shared core cannot stall halfway between repos.
 *
 * The byte-level contract itself lives in `sync-web-core.cjs` (shared core,
 * byte-identical in BOTH repos). This file is Layla-ONLY by design: on the
 * shared whitelist it would copy orchestrator code into the web repo where it
 * can never meaningfully run.
 *
 * Usage (run from the GachaSwipe repo):
 *   --plan          dry-run report (default)
 *   --apply         copy core + bump web version
 *   --verify        web npm test + build (--e2e adds playwright)
 *   --commit        apply -> verify -> chore(sync) commit
 *   --pre-commit    git-hook mode: block unsynced shared edits
 * Flags: --source <dir> --target <dir> --e2e --skip-verify --force
 *        --no-remote-check --help
 * Escape hatch: GS_ALLOW_DRIFT=1 bypasses the pre-commit tripwire (one commit).
 *
 * Zero dependencies. Node >= 18. House style: `> SNAKE_CASE` + emoji.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const gate = require('./sync-web-core.cjs');

const WEB_REMOTE_URL = 'https://github.com/ProjectMIKA/GachaSwipe-Web.git';
const ALLOW_DRIFT_ENV = 'GS_ALLOW_DRIFT';
const COMMIT_SUBJECT = 'chore(sync): core sync';

// ─── Pure helpers (node --test friendly) ───

/**
 * Replace ONLY the value of the first `"version"` field. Every other byte of
 * the file survives, so a version bump is a one-line diff in the web repo.
 * Returns null when the file has no version field (fail-closed).
 */
function rewriteVersionField(raw, version) {
    const re = /("version"\s*:\s*")[^"]*(")/;
    if (!re.test(raw)) return null;
    return raw.replace(re, (match, open, close) => `${open}${version}${close}`);
}

function readVersion(pkgPath) {
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const match = raw.match(/"version"\s*:\s*"([^"]+)"/);
    return match ? match[1] : null;
}

/** Is this relative path part of the shared-core contract? */
function isSharedPath(rel) {
    const posix = String(rel).split(path.sep).join('/');
    if (gate.SHARED_FILES.includes(posix)) return true;
    return gate.SHARED_DIRS.some((dir) => posix === dir || posix.startsWith(`${dir}/`));
}

/** Filter a list of repo-relative paths down to the shared-core ones. */
function sharedIntersection(paths) {
    return (paths || [])
        .map((entry) => String(entry).trim())
        .filter(Boolean)
        .filter(isSharedPath);
}

function commitMessage(version) {
    return `${COMMIT_SUBJECT} v${version}`;
}

/** True when `git status --porcelain` output reports ANY worktree change. */
function isDirtyStatus(porcelain) {
    return String(porcelain || '')
        .split('\n')
        .some((line) => line.trim() !== '');
}

/**
 * Fail-closed target validation: the sync target must BE the web repo
 * (contains src/web) and — unless disabled — its origin must point at
 * ProjectMIKA/GachaSwipe-Web. This pipeline can never write to a repo it did
 * not mean to (the sync-public.cjs remote-mismatch pattern).
 */
function validateWebTarget(targetRoot, { requireRemote = true } = {}) {
    if (!fs.existsSync(path.join(targetRoot, 'src', 'web'))) {
        return { ok: false, reason: `no src/web under ${targetRoot} — not the GachaSwipe-Web repo` };
    }
    if (!requireRemote) return { ok: true };
    let url = null;
    try {
        url = execFileSync('git', ['-C', targetRoot, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    } catch {
        url = null;
    }
    if (!url) return { ok: false, reason: `cannot read the origin remote of ${targetRoot}` };
    if (url.replace(/\.git$/, '') !== WEB_REMOTE_URL.replace(/\.git$/, '')) {
        return { ok: false, reason: `origin of ${targetRoot} is "${url}" — expected "${WEB_REMOTE_URL}"` };
    }
    return { ok: true };
}

// ─── git / fs plumbing ───

function git(root, args) {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
}

function gitOk(root, args) {
    try {
        return git(root, args);
    } catch {
        return null;
    }
}

function stagedPaths() {
    const repoRoot = path.resolve(__dirname, '..');
    const out = gitOk(repoRoot, ['diff', '--cached', '--name-only']);
    return out ? out.split('\n').filter(Boolean) : [];
}

function hasStagedChanges(root) {
    try {
        execFileSync('git', ['-C', root, 'diff', '--cached', '--quiet'], { stdio: 'ignore' });
        return false;
    } catch {
        return true;
    }
}

/** Align the web package.json version with the Layla source of truth. */
function bumpWebVersion(webRoot, version) {
    const pkgPath = path.join(webRoot, 'package.json');
    if (!fs.existsSync(pkgPath)) return { changed: false, reason: 'web package.json missing' };
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const next = rewriteVersionField(raw, version);
    if (next === null) return { changed: false, reason: 'no version field found' };
    if (next === raw) return { changed: false };
    fs.writeFileSync(pkgPath, next);
    return { changed: true };
}

/** Run a command with inherited stdio; true on exit 0, false on ANY failure. */
function runIn(dir, cmd, args) {
    process.stdout.write(`\n[SYNC-WEB] ➜ ${cmd} ${args.join(' ')}\n`);
    try {
        execFileSync(cmd, args, { cwd: dir, stdio: 'inherit' });
        return true;
    } catch {
        return false;
    }
}

/** Fail-closed web verification: tests + build, playwright behind --e2e. */
function verifyWeb(webRoot, { e2e = false } = {}) {
    if (!runIn(webRoot, 'npm', ['test'])) return false;
    if (!runIn(webRoot, 'npm', ['run', 'build'])) return false;
    if (e2e && !runIn(webRoot, 'npx', ['playwright', 'test'])) return false;
    return true;
}

// ─── pre-commit tripwire ───

/**
 * Hook mode: a commit that stages shared-core paths is only allowed when the
 * working-tree core is already mirrored to the web repo. Compares the LIVE
 * worktree (fs reads via the gate), so `npm run sync-web` silences it.
 */
function preCommitFlow(opts) {
    const stagedShared = sharedIntersection(stagedPaths());
    if (stagedShared.length === 0) return 0;

    const { sourceRoot, targetRoot } = gate.resolveRoots(opts);
    if (!fs.existsSync(path.join(targetRoot, 'src', 'web'))) {
        console.warn('[SYNC-WEB] ⚠️ GachaSwipe-Web sibling not found — tripwire skipped (nothing to sync against).');
        return 0;
    }

    const plan = gate.planSync(sourceRoot, targetRoot);
    if (plan.toCopy.length === 0) {
        console.log(`[SYNC-WEB] ✅ ${stagedShared.length} shared file(s) staged — web core is in sync.`);
        return 0;
    }
    if (process.env[ALLOW_DRIFT_ENV] === '1') {
        console.warn(`[SYNC-WEB] ⚠️ ${ALLOW_DRIFT_ENV}=1 — allowing ${plan.toCopy.length} drifted shared file(s).`);
        return 0;
    }
    console.error(`[SYNC-WEB] 🚨 TRIPWIRE — this commit edits the shared core but ${plan.toCopy.length} file(s) are not synced to GachaSwipe-Web:`);
    for (const rel of plan.toCopy) console.error(`   ⚠️ ${rel}`);
    console.error('[SYNC-WEB] Fix:  npm run sync-web        (apply + version bump + web tests/build)');
    console.error(`[SYNC-WEB] Or:   ${ALLOW_DRIFT_ENV}=1 git commit ...   (deliberate mid-cycle drift)`);
    return 1;
}

// ─── main ───

function printHelp() {
    console.log('Usage: node scripts/sync-web-pipeline.cjs [--plan|--apply|--verify|--commit|--pre-commit] [flags]');
    console.log('  --plan          dry-run drift report (default)');
    console.log('  --apply         copy drifted/missing shared files + bump web version');
    console.log('  --verify        web npm test + npm run build (add --e2e for playwright)');
    console.log('  --commit        apply -> verify -> `chore(sync): core sync vX.Y.Z` commit in web');
    console.log('  --pre-commit    git-hook tripwire mode (staged shared edits must be synced)');
    console.log('Flags: --source <dir> --target <dir> --e2e --skip-verify --force --no-remote-check');
    console.log(`Escape hatch: ${ALLOW_DRIFT_ENV}=1 (one commit of deliberate drift)`);
}

function parseArgs(argv) {
    const opts = {
        apply: false,
        verify: false,
        commit: false,
        preCommit: false,
        e2e: false,
        skipVerify: false,
        force: false,
        remoteCheck: true,
    };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--plan') { /* explicit dry-run (already the default) */ }
        else if (arg === '--apply') opts.apply = true;
        else if (arg === '--verify') opts.verify = true;
        else if (arg === '--commit') opts.commit = true;
        else if (arg === '--pre-commit') opts.preCommit = true;
        else if (arg === '--e2e') opts.e2e = true;
        else if (arg === '--skip-verify') opts.skipVerify = true;
        else if (arg === '--force') opts.force = true;
        else if (arg === '--no-remote-check') opts.remoteCheck = false;
        else if (arg === '--source') opts.sourceRoot = argv[++i];
        else if (arg === '--target') opts.targetRoot = argv[++i];
        else if (arg === '--help' || arg === '-h') { printHelp(); process.exit(0); }
        else {
            console.error(`> UNKNOWN_FLAG ${arg} (see --help)`);
            process.exit(2);
        }
    }
    return opts;
}

function main(argv) {
    const opts = parseArgs(argv);
    if (opts.preCommit) return preCommitFlow(opts);

    const { sourceRoot, targetRoot } = gate.resolveRoots(opts);
    if (!fs.existsSync(path.join(sourceRoot, 'src', 'App.jsx'))) {
        console.error(`> SOURCE_INVALID: no src/App.jsx under ${sourceRoot}`);
        return 2;
    }
    const target = validateWebTarget(targetRoot, { requireRemote: opts.remoteCheck });
    if (!target.ok) {
        console.error(`> TARGET_INVALID: ${target.reason}`);
        return 2;
    }

    const version = readVersion(path.join(sourceRoot, 'package.json'));
    if (!version) {
        console.error('> SOURCE_INVALID: no version field in the Layla package.json');
        return 2;
    }

    const doApply = opts.apply || opts.commit;
    const doVerify = opts.verify || (opts.commit && !opts.skipVerify);

    const plan = gate.planSync(sourceRoot, targetRoot);
    console.log(gate.formatReport(plan, doApply ? 'apply' : 'check', sourceRoot, targetRoot));

    if (!doApply) {
        if (plan.toCopy.length > 0) console.log('> NEXT: npm run sync-web   (apply + version bump + web verification)');
        return 0;
    }

    // Never sweep uncommitted web work into a sync commit — and never clobber it.
    const webStatus = gitOk(targetRoot, ['status', '--porcelain']);
    if (webStatus === null) {
        console.error('> FAIL_CLOSED: cannot read the web git status.');
        return 1;
    }
    if (isDirtyStatus(webStatus) && !opts.force) {
        console.error('> FAIL_CLOSED: GachaSwipe-Web has uncommitted changes — commit or stash them first (or pass --force).');
        for (const line of webStatus.split('\n').filter(Boolean)) console.error(`   ${line}`);
        return 1;
    }

    if (plan.toCopy.length > 0) {
        const copied = gate.applySync(sourceRoot, targetRoot, plan);
        console.log(`> COPIED (${copied.length}):`);
        for (const rel of copied) console.log(`   ➜ ${rel}`);
    } else {
        console.log('> COPY: nothing to copy — core already byte-identical.');
    }

    const bump = bumpWebVersion(targetRoot, version);
    if (bump.changed) console.log(`> VERSION: web package.json bumped to ${version}`);
    else console.log(`> VERSION: already ${version}${bump.reason ? ` (${bump.reason})` : ''}`);

    if (doVerify && !verifyWeb(targetRoot, { e2e: opts.e2e })) {
        console.error('> FAIL_CLOSED: web verification failed — files copied, but no chore(sync) commit was made.');
        return 1;
    }

    if (!opts.commit) {
        console.log(`> NEXT: review the web diff, then commit \`${commitMessage(version)}\` and push (deploy).`);
        return 0;
    }

    try {
        git(targetRoot, ['add', '-A']);
    } catch (err) {
        console.error(`> COMMIT_FAILED on git add: ${err.stderr || err.message}`);
        return 1;
    }
    if (!hasStagedChanges(targetRoot)) {
        console.log('> COMMIT: nothing to commit — web already in sync.');
        return 0;
    }
    const msg = commitMessage(version);
    try {
        git(targetRoot, ['commit', '-m', msg]);
    } catch (err) {
        console.error(`> COMMIT_FAILED: ${err.stderr || err.message}`);
        return 1;
    }
    console.log(`> COMMIT: "${msg}" ✓`);
    console.log(`> NEXT: git -C ${targetRoot} push origin main   (push = deploy via the web repo's CI)`);
    return 0;
}

module.exports = {
    WEB_REMOTE_URL,
    ALLOW_DRIFT_ENV,
    rewriteVersionField,
    readVersion,
    isSharedPath,
    sharedIntersection,
    commitMessage,
    isDirtyStatus,
    validateWebTarget,
    stagedPaths,
    hasStagedChanges,
    bumpWebVersion,
    runIn,
    verifyWeb,
    preCommitFlow,
    main,
};

if (require.main === module) {
    process.exit(main(process.argv.slice(2)));
}


