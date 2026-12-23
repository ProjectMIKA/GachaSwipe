/**
 * ✨ MIKA'S SYNC SESSION — the glue between DB, engine, and transport ✨
 *
 * WHY: the engine (syncEngine.js) is pure and the store is any transport; THIS
 * module is the only place that knows both. One sync session:
 *
 *   read local state → manifest → publish manifest + changed blobs (sealed)
 *   → read remote manifests → plan → fetch/open → write deltas to the DB
 *   → rebuild → save the new base (sealed) in app_meta
 *
 * app_meta is the DEVICE-LOCAL vault: device id, Google tokens, and the base
 * manifest live there because app_meta is NOT a synced table. Losing it (DB
 * rebuild) fails SAFE: reconnect + full re-push, never data loss.
 *
 * The DB is injected as `execSql(query, params)` — the same shape on both
 * platforms (Layla host SQLite / web Dexie adapter). Payload codecs match the
 * web adapter's positional shapes EXACTLY (shapeChatRow order included), so
 * one fake-db test suite doubles as the adapter's behavioral spec.
 */
import { SYNC_TABLES, SYNC_TS_POLICY, isExcludedAppStateKey } from './syncTables.js';
import { buildLocalManifest, parseManifest, planSync, applyRemote, nextBaseManifest, sameEntry } from './syncEngine.js';
import { sealObject, openObject, SyncError } from './wire.js';

export const APP_META_KEYS = {
    DEVICE_ID: 'sync_device_id',
    BASE_MANIFEST: 'sync_base_manifest',
    GOOGLE_TOKENS: 'sync_google_tokens',
};

/** Normalize any Layla/web result-set shape into a plain array of rows. */
export function rowsOf(result) {
    const rows = result && result.rows;
    if (!rows) return [];
    if (typeof rows.raw === 'function') return rows.raw();
    return Array.from(rows);
}

/** Payloads: chats/fallback_ltm travel as JSON rows; the rest as raw strings. */
const PAYLOAD_IS_JSON = { chats: true, fallback_ltm: true, themes: false, history: false, app_state: false };

export function encodePayload(table, payload) {
    return typeof payload === 'string' ? payload : JSON.stringify(payload);
}

export function decodePayload(table, plain) {
    if (!PAYLOAD_IS_JSON[table]) return plain;
    try {
        return JSON.parse(plain);
    } catch {
        throw new SyncError('PAYLOAD_INVALID', `Remote payload for table ${table} is not valid JSON — refusing to apply.`);
    }
}

/** Positional write routes — column order matches the web adapter's shapers. */
export const SYNC_WRITES = {
    app_state: { sql: 'INSERT OR REPLACE INTO app_state (key, val) VALUES (?, ?)', params: (key, row) => [key, String(row)] },
    chats: {
        sql: 'INSERT OR REPLACE INTO chats (id, status, is_favorite, affection, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        params: (key, row) => [key, row.status ?? '', row.is_favorite ?? 0, row.affection ?? 0, row.data ?? '', row.updated_at ?? Date.now()],
    },
    themes: { sql: 'INSERT OR REPLACE INTO themes (id, data) VALUES (?, ?)', params: (key, row) => [key, String(row)] },
    history: { sql: 'INSERT OR REPLACE INTO history (id, data) VALUES (?, ?)', params: (key, row) => [Number(key), String(row)] },
    fallback_ltm: {
        sql: 'INSERT OR REPLACE INTO fallback_ltm (id, waifuId, summary, timestamp) VALUES (?, ?, ?, ?)',
        params: (key, row) => [key, row.waifuId ?? '', row.summary ?? '', row.timestamp ?? Date.now()],
    },
};

export const SYNC_DELETES = {
    app_state: { sql: 'DELETE FROM app_state WHERE key = ?', params: (key) => [key] },
    chats: { sql: 'DELETE FROM chats WHERE id = ?', params: (key) => [key] },
    themes: { sql: 'DELETE FROM themes WHERE id = ?', params: (key) => [key] },
    history: { sql: 'DELETE FROM history WHERE id = ?', params: (key) => [Number(key)] },
    fallback_ltm: { sql: 'DELETE FROM fallback_ltm WHERE id = ?', params: (key) => [key] },
};

/**
 * Read every synced table into engine state:
 *   { [table]: { [key]: { payload, ts } } }
 * Excluded app_state keys never leave the device (filtered HERE, at the edge).
 */
export async function readLocalState(execSql, options = {}) {
    const tables = options.tables || SYNC_TABLES;
    const isExcluded = options.isExcluded || isExcludedAppStateKey;
    const state = {};
    for (const [table, config] of Object.entries(tables)) {
        const rows = rowsOf(await execSql(config.readSql, []));
        state[table] = state[table] || {};
        for (const row of rows) {
            const key = row[config.keyColumn];
            if (key === undefined || key === null) continue;
            const stringKey = String(key);
            if (table === 'app_state' && isExcluded(stringKey)) continue;
            const tsValue = config.tsPolicy === SYNC_TS_POLICY.COLUMN ? Number(row[config.tsColumn]) : null;
            const payload = table === 'app_state' ? String(row.val ?? '')
                : (table === 'themes' || table === 'history') ? String(row.data ?? '')
                    : { ...row };
            state[table][stringKey] = { payload, ts: Number.isFinite(tsValue) ? tsValue : null };
        }
    }
    return state;
}

/** Execute the merged remote ops against the live DB. */
export async function writeOpsToDb(execSql, appliedOps, payloads = {}) {
    for (const op of appliedOps || []) {
        if (op.deleted) {
            const route = SYNC_DELETES[op.table];
            if (!route) throw new SyncError('TABLE_UNSUPPORTED', `No delete route for table ${op.table}.`);
            await execSql(route.sql, route.params(op.key));
            continue;
        }
        const route = SYNC_WRITES[op.table];
        if (!route) throw new SyncError('TABLE_UNSUPPORTED', `No write route for table ${op.table}.`);
        const plain = payloads[`${op.table}/${op.key}`];
        if (typeof plain !== 'string') throw new SyncError('PAYLOAD_MISSING', `Missing payload for ${op.table}/${op.key}.`);
        await execSql(route.sql, route.params(op.key, decodePayload(op.table, plain)));
    }
}

// ─── app_meta plumbing (the device-local vault: never synced) ───

export async function readAppMeta(execSql, key) {
    const rows = rowsOf(await execSql('SELECT val FROM app_meta WHERE key = ?', [key]));
    return rows[0] && rows[0].val !== undefined && rows[0].val !== null ? String(rows[0].val) : null;
}

export async function writeAppMeta(execSql, key, val) {
    await execSql('INSERT OR REPLACE INTO app_meta (key, val) VALUES (?, ?)', [key, String(val)]);
}

/** Stable per-device identity, minted once and kept in app_meta. */
export async function getOrCreateDeviceId(execSql, deps) {
    const existing = await readAppMeta(execSql, APP_META_KEYS.DEVICE_ID);
    if (existing) return existing;
    const cryptoImpl = deps && deps.crypto ? deps.crypto : (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== 'function') {
        throw new SyncError('CRYPTO_UNAVAILABLE', 'WebCrypto is unavailable — cannot mint a device id.');
    }
    const bytes = new Uint8Array(6);
    cryptoImpl.getRandomValues(bytes);
    const id = `dev-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    await writeAppMeta(execSql, APP_META_KEYS.DEVICE_ID, id);
    return id;
}

/** The base manifest at rest is SEALED (hashes are fingerprints; seal them). */
export async function loadBaseManifest(execSql, key, deps) {
    const raw = await readAppMeta(execSql, APP_META_KEYS.BASE_MANIFEST);
    if (!raw) return null;
    let sealed = null;
    try {
        sealed = JSON.parse(raw);
    } catch {
        return null; // corrupted base = fail SAFE (full re-push, no loss)
    }
    let opened = null;
    try {
        opened = await openObject(sealed, key, deps);
    } catch {
        return null; // wrong key / corrupt = fail SAFE
    }
    return parseManifest(new TextDecoder().decode(opened));
}

export async function saveBaseManifest(execSql, key, base, deps) {
    const sealed = await sealObject(JSON.stringify(base), key, deps);
    await writeAppMeta(execSql, APP_META_KEYS.BASE_MANIFEST, JSON.stringify(sealed));
}

// ─── the session ───

export function blobPath(deviceId, table, key) {
    return `state/${deviceId}/${table}/${encodeURIComponent(key)}.gsv`;
}

/** Rows whose content differs from the base agreement (pushes + blob writes). */
export function manifestDelta(localManifest, baseManifest) {
    const out = [];
    for (const [table, rows] of Object.entries(localManifest.tables || {})) {
        for (const [key, entry] of Object.entries(rows || {})) {
            const base = (baseManifest && baseManifest.tables && baseManifest.tables[table] || {})[key] || null;
            if (!sameEntry(entry, base) && !entry.deleted) out.push({ table, key, entry });
        }
    }
    return out;
}

/**
 * One complete sync session. Returns a summary for the UI. Throws SyncError /
 * VaultError on any fail-closed condition — callers show the truth.
 */
export async function runSyncSession({ execSql, store, deviceId, key, now = Date.now(), isExcluded = null, onProgress = null }, deps) {
    const progress = (phase, extra = {}) => {
        if (typeof onProgress === 'function') onProgress(phase, extra);
    };
    if (!store || typeof store.putObject !== 'function') {
        throw new SyncError('STORE_INVALID', 'runSyncSession needs a vault store.');
    }

    progress('reading');
    const state = await readLocalState(execSql, isExcluded ? { isExcluded } : {});
    const base = await loadBaseManifest(execSql, key, deps);

    progress('manifest');
    const localManifest = await buildLocalManifest({ deviceId, state, previousManifest: base, now }, deps);

    // Publish our manifest + every changed blob BEFORE reading the others.
    const delta = manifestDelta(localManifest, base);
    for (const item of delta) {
        const payloadStr = encodePayload(item.table, state[item.table][item.key].payload);
        const sealed = await sealObject(payloadStr, key, deps);
        await store.putObject(blobPath(deviceId, item.table, item.key), JSON.stringify(sealed));
    }
    await store.putObject(`manifest-${deviceId}.json`, JSON.stringify(localManifest));

    progress('planning');
    const remoteManifests = [];
    for (const { path } of await store.listObjects('manifest-')) {
        if (path === `manifest-${deviceId}.json`) continue;
        const raw = await store.getObject(path);
        if (!raw) continue;
        const parsed = parseManifest(new TextDecoder().decode(raw));
        if (parsed) remoteManifests.push(parsed);
    }
    const plan = planSync({ localManifest, baseManifest: base, remoteManifests });

    progress('fetching', { count: plan.toFetch.length });
    const payloads = {};
    for (const op of plan.toFetch) {
        if (op.entry.deleted) continue;
        const raw = await store.getObject(blobPath(op.entry.deviceId, op.table, op.key));
        if (!raw) throw new SyncError('BLOB_MISSING', `Manifest advertised ${op.table}/${op.key} but its object is gone — refusing to guess.`);
        const opened = await openObject(new TextDecoder().decode(raw), key, deps, { expectedSha256: op.entry.sha256 });
        payloads[`${op.table}/${op.key}`] = new TextDecoder().decode(opened);
    }

    progress('writing', { count: plan.toFetch.length });
    const merged = applyRemote(state, plan.toFetch, payloads);
    await writeOpsToDb(execSql, merged.applied, payloads);

    // Rebuild post-apply, re-publish the manifest (blobs we applied live under
    // their origin device; identical hashes need no re-upload), seal the base.
    const rebuilt = await buildLocalManifest({ deviceId, state: merged.state, previousManifest: localManifest, now }, deps);
    await store.putObject(`manifest-${deviceId}.json`, JSON.stringify(rebuilt));
    const nextBase = nextBaseManifest({ localManifest: rebuilt, remoteTables: plan.remoteTables, now });
    await saveBaseManifest(execSql, key, nextBase, deps);

    progress('done');
    return {
        fetched: plan.toFetch.length,
        pushed: delta.length,
        applied: merged.applied.length,
        conflicts: plan.conflicts,
        lastSyncedAt: now,
    };
}


