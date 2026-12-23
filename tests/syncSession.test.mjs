/**
 * ✨ MIKA'S SYNC SESSION TESTS ✨
 *
 * Plain `node --test`, zero dependencies. The fake DB below implements exactly
 * the SQL shapes the session glue issues — it IS the behavioral spec the web
 * adapter's router must satisfy (routing table lives in adapterPure.js).
 *
 * Proves: state reading (incl. exclusion filtering), delta writing in the
 * adapter's positional column orders, device-id minting, sealed base
 * manifests, and TWO REAL DEVICES converging through the real syncSession +
 * MemoryVaultStore — edits, deletions, conflicts, and an idle steady state.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { deriveVaultKey } from '../src/utils/vaultClient.js';
import {
    readLocalState,
    writeOpsToDb,
    getOrCreateDeviceId,
    loadBaseManifest,
    saveBaseManifest,
    readAppMeta,
    writeAppMeta,
    manifestDelta,
    runSyncSession,
    APP_META_KEYS,
} from '../src/utils/sync/syncSession.js';
import { MemoryVaultStore } from '../src/utils/sync/store/vaultStore.js';

const deps = { crypto: webcrypto };
const KEY = await deriveVaultKey({ code: 'MIKA-TEST-SYNC', passphrase: 'session-passphrase' }, deps);

/** In-memory DB honoring the exact SQL shapes syncSession issues. */
function makeFakeDb(seed = {}) {
    const t = {
        app_meta: new Map(),
        app_state: new Map(Object.entries(seed.app_state || {})),
        chats: new Map(),
        themes: new Map(Object.entries(seed.themes || {})),
        history: new Map(),
        fallback_ltm: new Map(),
    };
    for (const [id, row] of Object.entries(seed.chats || {})) t.chats.set(id, { ...row });

    const rows = (arr) => ({ rows: arr, rowsAffected: arr.length });

    const execSql = async (sql, params = []) => {
        const q = String(sql).trim();
        if (/^SELECT key, val FROM app_state$/i.test(q)) return rows([...t.app_state].map(([key, val]) => ({ key, val })));
        if (/^SELECT id, status, is_favorite, affection, data, updated_at FROM chats$/i.test(q)) return rows([...t.chats.values()]);
        if (/^SELECT id, data FROM themes$/i.test(q)) return rows([...t.themes].map(([id, data]) => ({ id, data })));
        if (/^SELECT id, data FROM history$/i.test(q)) return rows([...t.history].map(([id, data]) => ({ id: Number(id), data })));
        if (/^SELECT id, waifuId, summary, timestamp FROM fallback_ltm$/i.test(q)) return rows([...t.fallback_ltm.values()]);
        if (/^SELECT val FROM app_meta WHERE key = \?$/i.test(q)) {
            const val = t.app_meta.get(String(params[0]));
            return rows(val === undefined ? [] : [{ val }]);
        }
        if (/^INSERT OR REPLACE INTO app_state \(key, val\) VALUES \(\?, \?\)$/i.test(q)) {
            t.app_state.set(String(params[0]), String(params[1]));
            return rows([]);
        }
        if (/^INSERT OR REPLACE INTO app_meta \(key, val\) VALUES \(\?, \?\)$/i.test(q)) {
            t.app_meta.set(String(params[0]), String(params[1]));
            return rows([]);
        }
        if (/^INSERT OR REPLACE INTO chats \(id, status, is_favorite, affection, data, updated_at\) VALUES \(\?, \?, \?, \?, \?, \?\)$/i.test(q)) {
            t.chats.set(String(params[0]), {
                id: String(params[0]),
                status: String(params[1] ?? ''),
                is_favorite: Number(params[2] ?? 0),
                affection: Number(params[3] ?? 0),
                data: String(params[4] ?? ''),
                updated_at: Number(params[5] ?? 0),
            });
            return rows([]);
        }
        if (/^INSERT OR REPLACE INTO (themes|history) \(id, data\) VALUES \(\?, \?\)$/i.test(q)) {
            const table = q.match(/INTO (themes|history)/i)[1].toLowerCase();
            t[table].set(String(params[0]), String(params[1]));
            return rows([]);
        }
        if (/^INSERT OR REPLACE INTO fallback_ltm \(id, waifuId, summary, timestamp\) VALUES \(\?, \?, \?, \?\)$/i.test(q)) {
            t.fallback_ltm.set(String(params[0]), {
                id: String(params[0]),
                waifuId: String(params[1] ?? ''),
                summary: String(params[2] ?? ''),
                timestamp: Number(params[3] ?? 0),
            });
            return rows([]);
        }
        const del = q.match(/^DELETE FROM (app_state|app_meta|chats|themes|history|fallback_ltm) WHERE (key|id) = \?$/i);
        if (del) {
            t[del[1].toLowerCase()].delete(String(params[0]));
            return rows([]);
        }
        throw new Error(`fakeDb: unsupported SQL -> ${q}`);
    };

    return { execSql, tables: t };
}

function chatRow(id, data, updatedAt) {
    return { id, status: 'active', is_favorite: 0, affection: 12, data, updated_at: updatedAt };
}

// ─── state reading + delta writing ───

test('readLocalState: shapes rows into engine state with exclusion filtering', async () => {
    const db = makeFakeDb({
        app_state: { lang: 'en', secret_local: 'never-leaves' },
        chats: { c1: chatRow('c1', '{"messages":[]}', 7000) },
        themes: { t1: '{"bg":"#000"}' },
    });
    const state = await readLocalState(db.execSql, { isExcluded: (key) => key === 'secret_local' });
    assert.equal(state.app_state.lang.payload, 'en');
    assert.equal(state.app_state.secret_local, undefined);
    assert.equal(state.chats.c1.ts, 7000, 'chats must use its REAL updated_at');
    assert.equal(state.chats.c1.payload.affection, 12);
    assert.equal(state.themes.t1.payload, '{"bg":"#000"}');
});

test('writeOpsToDb: writes rows in adapter column order and honors deletions', async () => {
    const db = makeFakeDb({ app_state: { gone: 'x' }, chats: { c1: chatRow('c1', 'old', 1) } });
    const payloads = {
        'app_state/fresh': 'hello',
        'chats/c2': JSON.stringify(chatRow('c2', '{"messages":[1]}', 9000)),
    };
    await writeOpsToDb(db.execSql, [
        { table: 'app_state', key: 'fresh', deleted: false },
        { table: 'chats', key: 'c2', deleted: false },
        { table: 'app_state', key: 'gone', deleted: true },
    ], payloads);
    assert.equal(db.tables.app_state.get('fresh'), 'hello');
    assert.equal(db.tables.chats.get('c2').updated_at, 9000);
    assert.equal(db.tables.chats.get('c2').affection, 12);
    assert.equal(db.tables.app_state.get('gone'), undefined);
});

test('getOrCreateDeviceId: mints once, persists, and reuses', async () => {
    const db = makeFakeDb();
    const first = await getOrCreateDeviceId(db.execSql, deps);
    const second = await getOrCreateDeviceId(db.execSql, deps);
    assert.equal(first, second);
    assert.match(first, /^dev-[0-9a-f]{12}$/);
    assert.equal(await readAppMeta(db.execSql, APP_META_KEYS.DEVICE_ID), first);
});

test('base manifest: sealed at rest, round-trips, and corrupt/wrong-key data fails SAFE', async () => {
    const db = makeFakeDb();
    const base = { v: 1, deviceId: 'dev-a', generatedAt: 1, tables: { app_state: { lang: { sha256: 'a'.repeat(64), ts: 5 } } } };
    await saveBaseManifest(db.execSql, KEY, base, deps);
    const raw = await readAppMeta(db.execSql, APP_META_KEYS.BASE_MANIFEST);
    assert.ok(raw && !raw.includes('"tables"'), 'base manifest must never sit in app_meta as plaintext');
    assert.deepEqual(await loadBaseManifest(db.execSql, KEY, deps), base);

    await writeAppMeta(db.execSql, APP_META_KEYS.BASE_MANIFEST, 'not-json');
    assert.equal(await loadBaseManifest(db.execSql, KEY, deps), null);

    const otherKey = await deriveVaultKey({ code: 'MIKA-OTHR-KEY1', passphrase: 'other-pass' }, deps);
    await saveBaseManifest(db.execSql, KEY, base, deps);
    assert.equal(await loadBaseManifest(db.execSql, otherKey, deps), null, 'wrong key must fail safe, not throw');
});

test('manifestDelta: reports exactly the rows that differ from the base', async () => {
    const local = {
        v: 1, deviceId: 'd', generatedAt: 1,
        tables: { app_state: { a: { sha256: 'a'.repeat(64), ts: 1 }, b: { sha256: 'b'.repeat(64), ts: 2 }, dead: { ts: 3, deleted: true } } },
    };
    const base = { v: 1, deviceId: 'd', generatedAt: 1, tables: { app_state: { a: { sha256: 'a'.repeat(64), ts: 1 } } } };
    assert.deepEqual(manifestDelta(local, base).map((item) => item.key), ['b']);
});

// ─── end-to-end: two real devices through the real session ───

test('runSyncSession: devices converge — seed, edit, delete, idle; excluded keys stay home', async () => {
    const store = new MemoryVaultStore();
    const A = makeFakeDb({
        app_state: { lang: 'en', device_only: 'local' },
        chats: { c1: chatRow('c1', '{"messages":[1]}', 1000) },
        themes: { t1: '{"bg":"#000"}' },
    });
    const B = makeFakeDb();
    const devA = await getOrCreateDeviceId(A.execSql, deps);
    const devB = await getOrCreateDeviceId(B.execSql, deps);
    const isExcluded = (key) => key === 'device_only';

    // 1) A seeds; B pulls the world.
    const a1 = await runSyncSession({ execSql: A.execSql, store, deviceId: devA, key: KEY, now: 1000, isExcluded }, deps);
    assert.equal(a1.pushed, 3);
    assert.equal(a1.fetched, 0);
    const b1 = await runSyncSession({ execSql: B.execSql, store, deviceId: devB, key: KEY, now: 1100, isExcluded }, deps);
    assert.equal(b1.fetched, 3);
    assert.equal(B.tables.app_state.get('lang'), 'en');
    assert.equal(B.tables.chats.get('c1').updated_at, 1000);
    assert.equal(B.tables.themes.get('t1'), '{"bg":"#000"}');
    assert.equal(B.tables.app_state.get('device_only'), undefined, 'excluded keys must never travel');

    // 2) B edits lang + chat; A catches up on exactly the deltas.
    B.tables.app_state.set('lang', 'ja');
    B.tables.chats.set('c1', chatRow('c1', '{"messages":[1,2]}', 2500));
    const b2 = await runSyncSession({ execSql: B.execSql, store, deviceId: devB, key: KEY, now: 2000, isExcluded }, deps);
    assert.equal(b2.pushed, 2);
    const a2 = await runSyncSession({ execSql: A.execSql, store, deviceId: devA, key: KEY, now: 2100, isExcluded }, deps);
    assert.equal(a2.fetched, 2);
    assert.equal(A.tables.app_state.get('lang'), 'ja');
    assert.equal(A.tables.chats.get('c1').data, '{"messages":[1,2]}');

    // 3) A deletes the theme; B honors the tombstone.
    A.tables.themes.delete('t1');
    await runSyncSession({ execSql: A.execSql, store, deviceId: devA, key: KEY, now: 3000, isExcluded }, deps);
    await runSyncSession({ execSql: B.execSql, store, deviceId: devB, key: KEY, now: 3100, isExcluded }, deps);
    assert.equal(B.tables.themes.get('t1'), undefined);

    // 4) Idle = nothing to move, no conflicts.
    const idle = await runSyncSession({ execSql: A.execSql, store, deviceId: devA, key: KEY, now: 4000, isExcluded }, deps);
    assert.equal(idle.fetched, 0);
    assert.equal(idle.pushed, 0);
    assert.equal(idle.conflicts.length, 0);
});

test('runSyncSession: a genuine conflict is resolved by LWW and REPORTED, never silent', async () => {
    const store = new MemoryVaultStore();
    const A = makeFakeDb({ app_state: { lang: 'en' } });
    const B = makeFakeDb();
    const devA = await getOrCreateDeviceId(A.execSql, deps);
    const devB = await getOrCreateDeviceId(B.execSql, deps);

    await runSyncSession({ execSql: A.execSql, store, deviceId: devA, key: KEY, now: 1000 }, deps);
    await runSyncSession({ execSql: B.execSql, store, deviceId: devB, key: KEY, now: 1100 }, deps);

    A.tables.app_state.set('lang', 'de');
    B.tables.app_state.set('lang', 'fr');
    await runSyncSession({ execSql: A.execSql, store, deviceId: devA, key: KEY, now: 2000 }, deps);
    const bConflict = await runSyncSession({ execSql: B.execSql, store, deviceId: devB, key: KEY, now: 3000 }, deps);
    assert.equal(bConflict.conflicts.length, 1);
    assert.equal(bConflict.conflicts[0].winner, 'local'); // B's stamp 3000 beats A's 2000
    assert.equal(B.tables.app_state.get('lang'), 'fr');

    await runSyncSession({ execSql: A.execSql, store, deviceId: devA, key: KEY, now: 3100 }, deps);
    assert.equal(A.tables.app_state.get('lang'), 'fr');
});


