/**
 * ✨ MIKA'S SYNC ENGINE — the delta brain ✨
 *
 * WHY: users hand-carry megabyte ZIPs to move a single setting between phone
 * and browser. This engine replaces whole-save shuffling with STATE-BASED,
 * CONTENT-ADDRESSED DELTAS: hash every synced row, compare per-device
 * manifests, transfer ONLY what changed. Deliberately PURE (no React, no
 * window, no fetch at module top level; crypto injected) so `node:test` can
 * prove the merge laws before any transport exists (platform law #6).
 *
 * The laws this file enforces:
 *   - Last-write-wins by entry timestamp; deterministic deviceId tiebreak.
 *   - DELETIONS are tombstones inside manifests (a vanished row is a fact,
 *     not an absence) and are GC'd only once BOTH sides acknowledge them.
 *   - A deletion NEVER silently stomps a concurrent remote EDIT: newer
 *     timestamp wins and the pair is reported in `conflicts` so the UI can
 *     speak up (never silent overwrite — Master's ruling).
 *   - Fail-closed on every foreign structure: junk manifest ⇒ null/SyncError,
 *     missing payload ⇒ refuse to half-apply (platform law #2).
 *
 * State shape:    { [table]: { [key]: { payload, ts } } }
 * Manifest shape: { v, deviceId, generatedAt,
 *                   tables: { [table]: { [key]: { sha256, ts } | { ts, deleted: true } } } }
 */
import { hashBytes } from '../vaultClient.js';
import { SyncError, SYNC_WIRE_VERSION } from './wire.js';

const HEX64 = /^[0-9a-f]{64}$/;

function payloadToString(payload) {
    return typeof payload === 'string' ? payload : JSON.stringify(payload);
}

/** Content equality (deleted flag + sha256; ts intentionally NOT compared). */
export function sameEntry(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return Boolean(a.deleted) === Boolean(b.deleted) && (a.deleted || a.sha256 === b.sha256);
}

/**
 * Build this device's manifest from live state.
 *
 * `previousManifest` matters twice:
 *   1. Rows present there but absent from state become TOMBSTONES (deleted).
 *   2. Unchanged rows KEEP their previous ts — timestamps must not churn every
 *      sync or LWW would drift.
 * Changed rows take `entry.ts` when the caller supplies one (column-policy
 * tables like chats), else the sync-time `now` (stamp-policy tables).
 */
export async function buildLocalManifest({ deviceId, state, previousManifest = null, now = Date.now() }, deps) {
    if (typeof deviceId !== 'string' || deviceId.length === 0) {
        throw new SyncError('DEVICE_ID_INVALID', 'buildLocalManifest needs a non-empty deviceId.');
    }
    const stamp = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const tables = {};
    const enc = new TextEncoder();

    for (const [table, rows] of Object.entries(state || {})) {
        tables[table] = tables[table] || {};
        for (const [key, entry] of Object.entries(rows || {})) {
            const sha256 = await hashBytes(enc.encode(payloadToString(entry.payload)), deps);
            const prev = previousManifest && previousManifest.tables && previousManifest.tables[table]
                ? previousManifest.tables[table][key]
                : null;
            const ts = prev && !prev.deleted && prev.sha256 === sha256
                ? prev.ts
                : (typeof entry.ts === 'number' && Number.isFinite(entry.ts) ? entry.ts : stamp);
            tables[table][key] = { sha256, ts };
        }
    }

    // Tombstones: anything the previous manifest knew that state no longer has.
    if (previousManifest && previousManifest.tables) {
        for (const [table, keys] of Object.entries(previousManifest.tables)) {
            for (const [key, prev] of Object.entries(keys || {})) {
                tables[table] = tables[table] || {};
                const stillThere = state && state[table] && state[table][key];
                if (prev.deleted) {
                    if (!stillThere) tables[table][key] = { ts: prev.ts, deleted: true }; // carry forward until GC
                } else if (!stillThere) {
                    tables[table][key] = { ts: stamp, deleted: true };
                }
            }
        }
    }

    return { v: SYNC_WIRE_VERSION, deviceId, generatedAt: stamp, tables };
}

/** Fail-closed manifest parsing: junk ⇒ null (never a guess). */
export function parseManifest(input) {
    let manifest = input;
    if (typeof input === 'string') {
        try {
            manifest = JSON.parse(input);
        } catch {
            return null;
        }
    }
    if (!manifest || typeof manifest !== 'object') return null;
    if (manifest.v !== SYNC_WIRE_VERSION) return null;
    if (typeof manifest.deviceId !== 'string' || manifest.deviceId.length === 0) return null;
    if (!manifest.tables || typeof manifest.tables !== 'object') return null;
    for (const rows of Object.values(manifest.tables)) {
        if (!rows || typeof rows !== 'object') return null;
        for (const entry of Object.values(rows)) {
            if (!entry || typeof entry !== 'object') return null;
            if (typeof entry.ts !== 'number' || !Number.isFinite(entry.ts)) return null;
            if (entry.deleted) continue;
            if (typeof entry.sha256 !== 'string' || !HEX64.test(entry.sha256)) return null;
        }
    }
    return manifest;
}

/**
 * Merge several remote device manifests into ONE effective "theirs" view.
 * Per table/key the newest ts wins; equal ts is broken by deviceId so every
 * device computes the SAME aggregate (determinism is the whole game).
 * The winning entry carries `deviceId` so callers know where to fetch it.
 */
export function aggregateRemotes(remoteManifests, { excludeDeviceId = null } = {}) {
    const tables = {};
    for (const manifest of remoteManifests || []) {
        if (!manifest || manifest.v !== SYNC_WIRE_VERSION) continue;
        if (excludeDeviceId && manifest.deviceId === excludeDeviceId) continue;
        for (const [table, rows] of Object.entries(manifest.tables || {})) {
            tables[table] = tables[table] || {};
            for (const [key, entry] of Object.entries(rows || {})) {
                const current = tables[table][key];
                const newer = !current
                    || entry.ts > current.ts
                    || (entry.ts === current.ts && String(manifest.deviceId) > String(current.deviceId));
                if (newer) tables[table][key] = { ...entry, deviceId: manifest.deviceId };
            }
        }
    }
    return { tables };
}

/**
 * Three-way diff: local vs the last agreement (base) vs every remote device.
 *   - toFetch: remote-side changes to pull (a tombstone entry means "delete")
 *   - toPush:  local-side changes to upload
 *   - conflicts: rows changed on BOTH sides — winner already decided
 *     (LWW by ts, deviceId tiebreak) and RECORDED so the UI can speak up.
 */
export function planSync({ localManifest, baseManifest = null, remoteManifests = [] }) {
    if (!localManifest || localManifest.v !== SYNC_WIRE_VERSION) {
        throw new SyncError('MANIFEST_INVALID', 'planSync needs a valid local manifest.');
    }
    const theirs = aggregateRemotes(remoteManifests, { excludeDeviceId: localManifest.deviceId });
    const toFetch = [];
    const toPush = [];
    const conflicts = [];

    const tables = new Set([
        ...Object.keys(localManifest.tables || {}),
        ...Object.keys(theirs.tables || {}),
        ...Object.keys((baseManifest && baseManifest.tables) || {}),
    ]);

    for (const table of tables) {
        const keys = new Set([
            ...Object.keys((localManifest.tables && localManifest.tables[table]) || {}),
            ...Object.keys(theirs.tables[table] || {}),
            ...Object.keys((baseManifest && baseManifest.tables && baseManifest.tables[table]) || {}),
        ]);
        for (const key of keys) {
            const local = (localManifest.tables[table] || {})[key] || null;
            const base = ((baseManifest && baseManifest.tables && baseManifest.tables[table]) || {})[key] || null;
            const remote = (theirs.tables[table] || {})[key] || null;

            const mineChanged = !sameEntry(local, base);
            // RECENCY GATE: a remote entry OLDER than the agreement is history,
            // not news. A device that has not re-published since its last sync
            // still advertises the old value — without this gate, stale
            // manifests resurrect rows another device already deleted.
            const remoteIsNewer = !base || (remote !== null && remote.ts > base.ts);
            const theirsChanged = !sameEntry(remote, base) && remoteIsNewer;
            if (!mineChanged && !theirsChanged) continue;
            if (theirsChanged && !mineChanged) {
                toFetch.push({ table, key, entry: remote });
                continue;
            }
            if (mineChanged && !theirsChanged) {
                toPush.push({ table, key, entry: local });
                continue;
            }
            // Both sides changed. Identical outcome = converged, not a conflict.
            if (sameEntry(local, remote)) continue;

            const localTs = local ? local.ts : 0;
            const remoteTs = remote ? remote.ts : 0;
            const winner = localTs !== remoteTs
                ? (localTs > remoteTs ? 'local' : 'remote')
                : (String(localManifest.deviceId) > String(remote.deviceId) ? 'local' : 'remote');
            conflicts.push({ table, key, localTs, remoteTs, winner });
            if (winner === 'local') toPush.push({ table, key, entry: local });
            else toFetch.push({ table, key, entry: remote });
        }
    }
    return { toFetch, toPush, conflicts, remoteTables: theirs.tables };
}

/**
 * Apply fetched ops to a COPY of local state (never mutates the input).
 * `payloads` is keyed `${table}/${key}` and holds DECRYPTED plaintext (string).
 * A missing payload for a non-deleted op refuses the whole batch — half-
 * applying a sync is how databases rot.
 */
export function applyRemote(localState, fetchOps, payloads = {}) {
    const next = {};
    for (const [table, rows] of Object.entries(localState || {})) next[table] = { ...rows };
    const applied = [];
    for (const op of fetchOps || []) {
        next[op.table] = next[op.table] || {};
        if (op.entry && op.entry.deleted) {
            delete next[op.table][op.key];
            applied.push({ table: op.table, key: op.key, deleted: true });
            continue;
        }
        const id = `${op.table}/${op.key}`;
        if (!Object.prototype.hasOwnProperty.call(payloads, id)) {
            throw new SyncError('PAYLOAD_MISSING', `Remote object for ${id} was not supplied — refusing to half-apply.`);
        }
        next[op.table][op.key] = { payload: payloads[id], ts: op.entry.ts };
        applied.push({ table: op.table, key: op.key, deleted: false });
    }
    return { state: next, applied };
}

/**
 * The NEW agreement after a sync session: per key the newest of (rebuilt local
 * manifest, remote aggregate). Tombstones are GC'd ONLY when both sides show
 * the same deletion — until then the fact must survive so a stale third
 * device cannot resurrect the row.
 */
export function nextBaseManifest({ localManifest, remoteTables = {}, now = Date.now() }) {
    const stamp = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const tables = {};
    const allTables = new Set([...Object.keys(localManifest.tables || {}), ...Object.keys(remoteTables || {})]);
    for (const table of allTables) {
        const keys = new Set([
            ...Object.keys((localManifest.tables && localManifest.tables[table]) || {}),
            ...Object.keys(remoteTables[table] || {}),
        ]);
        for (const key of keys) {
            const local = (localManifest.tables[table] || {})[key] || null;
            const remote = (remoteTables[table] || {})[key] || null;
            const pick = local && remote ? (remote.ts > local.ts ? remote : local) : (local || remote);
            if (!pick) continue;
            if (pick.deleted && local && remote && local.deleted && remote.deleted) continue; // both acknowledged → GC
            tables[table] = tables[table] || {};
            tables[table][key] = pick.deleted ? { ts: pick.ts, deleted: true } : { sha256: pick.sha256, ts: pick.ts };
        }
    }
    return { v: SYNC_WIRE_VERSION, deviceId: localManifest.deviceId, generatedAt: stamp, tables };
}


