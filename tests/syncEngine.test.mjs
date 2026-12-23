/**
 * ✨ MIKA'S SYNC ENGINE TESTS ✨
 *
 * Plain `node --test`, zero dependencies. Proves the delta laws BEFORE any
 * transport exists: manifests are deterministic, unchanged rows never churn,
 * deletions travel as tombstones, LWW + deviceId tiebreak are deterministic,
 * concurrent delete-vs-edit is reported (never silent), junk fails closed, and
 * two devices converge through a shared MemoryVaultStore — then a third joins
 * late and converges too.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { deriveVaultKey } from '../src/utils/vaultClient.js';
import { sealObject, parseSealedObject, openObject } from '../src/utils/sync/wire.js';
import {
    buildLocalManifest,
    parseManifest,
    planSync,
    applyRemote,
    nextBaseManifest,
} from '../src/utils/sync/syncEngine.js';
import { MemoryVaultStore } from '../src/utils/sync/store/vaultStore.js';

const deps = { crypto: webcrypto };
const KEY = await deriveVaultKey({ code: 'MIKA-TEST-TEST', passphrase: 'test-passphrase' }, deps);
const dec = new TextDecoder();

// ─── wire: sealed objects ───

test('wire: seal -> parse -> open round-trips the plaintext', async () => {
    const sealed = await sealObject('hello vault', KEY, deps);
    const parsed = parseSealedObject(JSON.stringify(sealed));
    assert.ok(parsed, 'sealed object must parse back');
    assert.equal(parsed.sha256, sealed.sha256);
    const reopened = dec.decode(await openObject(JSON.stringify(sealed), KEY, deps));
    assert.equal(reopened, 'hello vault');
});

test('wire: junk sealed objects fail closed (null, never a guess)', () => {
    const junk = [
        null,
        42,
        'not json',
        '{}',
        JSON.stringify({ v: 99, alg: 'AES-GCM', iv: 'aaaaaaaa', ct: 'zz', sha256: 'a'.repeat(64) }),
        JSON.stringify({ v: 1, alg: 'ROT13', iv: 'aaaaaaaa', ct: 'zz', sha256: 'a'.repeat(64) }),
        JSON.stringify({ v: 1, alg: 'AES-GCM', iv: 'aaaaaaaa', ct: '', sha256: 'a'.repeat(64) }),
        JSON.stringify({ v: 1, alg: 'AES-GCM', iv: 'aaaaaaaa', ct: 'zz', sha256: 'nope' }),
    ];
    for (const sample of junk) assert.equal(parseSealedObject(sample), null);
});

test('wire: wrong key rejects (DECRYPT_FAILED), manifest-hash mismatch refuses BEFORE decrypt', async () => {
    const sealed = await sealObject('secret', KEY, deps);
    const otherKey = await deriveVaultKey({ code: 'MIKA-OTHR-OTHR', passphrase: 'other-passphrase' }, deps);
    await assert.rejects(() => openObject(JSON.stringify(sealed), otherKey, deps), (err) => err.code === 'DECRYPT_FAILED');
    await assert.rejects(
        () => openObject(JSON.stringify(sealed), KEY, deps, { expectedSha256: 'f'.repeat(64) }),
        (err) => err.code === 'SHA_MISMATCH'
    );
    await assert.rejects(() => openObject('{"v":99}', KEY, deps), (err) => err.code === 'SEALED_INVALID');
});

// ─── manifest lifecycle ───

test('manifest: hashes are deterministic and unchanged rows keep their ts', async () => {
    const state = { app_state: { lang: { payload: 'en', ts: 100 } } };
    const m1 = await buildLocalManifest({ deviceId: 'dev-a', state, now: 1000 }, deps);
    const m2 = await buildLocalManifest({ deviceId: 'dev-a', state, previousManifest: m1, now: 2000 }, deps);
    assert.equal(m1.tables.app_state.lang.sha256, m2.tables.app_state.lang.sha256);
    assert.equal(m2.tables.app_state.lang.ts, 100, 'unchanged rows must not churn their timestamp');
});

test('manifest: content changes take the entry ts (column policy) and a new hash', async () => {
    const m1 = await buildLocalManifest({ deviceId: 'dev-a', state: { chats: { c1: { payload: 'v1', ts: 500 } } }, now: 1000 }, deps);
    const m2 = await buildLocalManifest({ deviceId: 'dev-a', state: { chats: { c1: { payload: 'v2', ts: 2500 } } }, previousManifest: m1, now: 9000 }, deps);
    assert.notEqual(m1.tables.chats.c1.sha256, m2.tables.chats.c1.sha256);
    assert.equal(m2.tables.chats.c1.ts, 2500);
});

test('manifest: a vanished row becomes a tombstone at sync-time (stamp policy)', async () => {
    const m1 = await buildLocalManifest({
        deviceId: 'dev-a',
        state: { app_state: { a: { payload: 'x' }, b: { payload: 'y' } } },
        now: 1000,
    }, deps);
    const m2 = await buildLocalManifest({
        deviceId: 'dev-a',
        state: { app_state: { a: { payload: 'x' } } },
        previousManifest: m1,
        now: 5000,
    }, deps);
    assert.equal(m2.tables.app_state.b.deleted, true);
    assert.equal(m2.tables.app_state.b.ts, 5000);
    assert.equal(m2.tables.app_state.a.deleted, undefined);
});

test('manifest: parseManifest round-trips valid input and rejects junk fail-closed', async () => {
    const valid = await buildLocalManifest({ deviceId: 'dev-a', state: { app_state: { k: { payload: 'v' } } }, now: 7 }, deps);
    assert.deepEqual(parseManifest(JSON.stringify(valid)), valid);
    const junk = [
        null,
        'nope',
        JSON.stringify({ v: 99 }),
        JSON.stringify({ v: 1, deviceId: '', tables: {} }),
        JSON.stringify({ v: 1, deviceId: 'd', tables: { t: { k: { ts: 'x' } } } }),
        JSON.stringify({ v: 1, deviceId: 'd', tables: { t: { k: { ts: 1, sha256: 'bad' } } } }),
        JSON.stringify({ v: 1, deviceId: 'd', tables: 'nope' }),
    ];
    for (const sample of junk) assert.equal(parseManifest(sample), null);
});

// ─── planSync: the three-way diff ───

async function manifestFor(deviceId, stateSpec, { previousManifest = null, now = 1000 } = {}) {
    return buildLocalManifest({ deviceId, state: stateSpec, previousManifest, now }, deps);
}

test('planSync: no changes anywhere is a no-op', async () => {
    const state = { app_state: { k: { payload: 'v' } } };
    const local = await manifestFor('dev-a', state, { now: 1000 });
    const remote = await manifestFor('dev-b', state, { now: 1000 });
    const plan = planSync({ localManifest: local, baseManifest: local, remoteManifests: [remote] });
    assert.equal(plan.toFetch.length, 0);
    assert.equal(plan.toPush.length, 0);
    assert.equal(plan.conflicts.length, 0);
});

test('planSync: a local-only change queues a push', async () => {
    const base = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' } } }, { now: 1000 });
    const local = await manifestFor('dev-a', { app_state: { k: { payload: 'v2' } } }, { previousManifest: base, now: 2000 });
    const remote = await manifestFor('dev-b', { app_state: { k: { payload: 'v1' } } }, { now: 1000 });
    const plan = planSync({ localManifest: local, baseManifest: base, remoteManifests: [remote] });
    assert.deepEqual(plan.toPush.map((o) => o.key), ['k']);
    assert.equal(plan.toFetch.length, 0);
});

test('planSync: a remote-only change queues a fetch', async () => {
    const base = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' } } }, { now: 1000 });
    const local = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' } } }, { now: 1000 });
    const remote = await manifestFor('dev-b', { app_state: { k: { payload: 'v9' } } }, { now: 2000 });
    const plan = planSync({ localManifest: local, baseManifest: base, remoteManifests: [remote] });
    assert.deepEqual(plan.toFetch.map((o) => o.key), ['k']);
    assert.equal(plan.toPush.length, 0);
});

test('planSync: both changed -> newer ts wins and the conflict is RECORDED', async () => {
    const base = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' } } }, { now: 1000 });
    const local = await manifestFor('dev-a', { app_state: { k: { payload: 'mine' } } }, { previousManifest: base, now: 1500 });
    const remote = await manifestFor('dev-b', { app_state: { k: { payload: 'theirs' } } }, { now: 2000 });
    const plan = planSync({ localManifest: local, baseManifest: base, remoteManifests: [remote] });
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].winner, 'remote');
    assert.deepEqual(plan.toFetch.map((o) => o.key), ['k']);
});

test('planSync: ts ties break deterministically on deviceId (both directions agree)', async () => {
    const base = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' } } }, { now: 1000 });
    const localA = await manifestFor('dev-a', { app_state: { k: { payload: 'mine' } } }, { previousManifest: base, now: 1500 });
    const remoteB = await manifestFor('dev-b', { app_state: { k: { payload: 'theirs' } } }, { now: 1500 });
    const planAB = planSync({ localManifest: localA, baseManifest: base, remoteManifests: [remoteB] });
    assert.equal(planAB.conflicts[0].winner, 'remote'); // 'dev-b' > 'dev-a'

    const localB = await manifestFor('dev-b', { app_state: { k: { payload: 'theirs' } } }, { previousManifest: base, now: 1500 });
    const remoteA = await manifestFor('dev-a', { app_state: { k: { payload: 'mine' } } }, { now: 1500 });
    const planBA = planSync({ localManifest: localB, baseManifest: base, remoteManifests: [remoteA] });
    assert.equal(planBA.conflicts[0].winner, 'local'); // both devices pick dev-b's bytes
    assert.deepEqual(planAB.toFetch.map((o) => o.key), ['k']);
});

test('planSync: a remote deletion (tombstone) propagates as a fetch', async () => {
    const base = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' }, keep: { payload: 'me' } } }, { now: 1000 });
    const local = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' }, keep: { payload: 'me' } } }, { previousManifest: base, now: 1000 });
    const remotePrev = await manifestFor('dev-b', { app_state: { k: { payload: 'v1' }, keep: { payload: 'me' } } }, { now: 1000 });
    const remote = await manifestFor('dev-b', { app_state: { keep: { payload: 'me' } } }, { previousManifest: remotePrev, now: 2000 });
    const plan = planSync({ localManifest: local, baseManifest: base, remoteManifests: [remote] });
    assert.equal(plan.toFetch.length, 1);
    assert.equal(plan.toFetch[0].key, 'k');
    assert.equal(plan.toFetch[0].entry.deleted, true);
});

test('planSync: delete-vs-edit race is resolved loudly (never silent overwrite)', async () => {
    const base = await manifestFor('dev-a', { app_state: { k: { payload: 'v1' } } }, { now: 1000 });
    // Local DELETED the row at 1500, remote EDITED it at 2000.
    const local = await manifestFor('dev-a', { app_state: {} }, { previousManifest: base, now: 1500 });
    const remote = await manifestFor('dev-b', { app_state: { k: { payload: 'edited' } } }, { now: 2000 });
    const plan = planSync({ localManifest: local, baseManifest: base, remoteManifests: [remote] });
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].winner, 'remote');
    assert.equal(plan.toFetch[0].entry.deleted, undefined, 'newer edit resurrects the row, loudly');

    // Inverse: deletion newer than the edit -> deletion wins, still recorded.
    const localDelNewer = await manifestFor('dev-a', { app_state: {} }, { previousManifest: base, now: 2500 });
    const remoteOlder = await manifestFor('dev-b', { app_state: { k: { payload: 'edited' } } }, { now: 2000 });
    const inverse = planSync({ localManifest: localDelNewer, baseManifest: base, remoteManifests: [remoteOlder] });
    assert.equal(inverse.conflicts[0].winner, 'local');
    assert.equal(inverse.toPush[0].entry.deleted, true);
});

// ─── applyRemote / nextBaseManifest ───

test('applyRemote: pure merge applies payloads and deletions, input untouched', () => {
    const original = { app_state: { a: { payload: 'x', ts: 1 }, b: { payload: 'y', ts: 2 } } };
    const ops = [
        { table: 'app_state', key: 'a', entry: { deleted: true, ts: 5 } },
        { table: 'app_state', key: 'z', entry: { sha256: 'h'.repeat(1), ts: 6 } },
    ];
    const payloads = { 'app_state/z': 'zed' };
    const { state, applied } = applyRemote(original, ops, payloads);
    assert.equal(state.app_state.a, undefined);
    assert.equal(state.app_state.z.payload, 'zed');
    assert.equal(state.app_state.z.ts, 6);
    assert.equal(applied.length, 2);
    assert.ok(original.app_state.a, 'input state must never be mutated');
});

test('applyRemote: a missing payload refuses the whole batch (no half-apply)', () => {
    assert.throws(
        () => applyRemote({}, [{ table: 't', key: 'k', entry: { sha256: 'h'.repeat(1), ts: 1 } }], {}),
        (err) => err.code === 'PAYLOAD_MISSING'
    );
});

test('nextBaseManifest: tombstones are GC\'d only when BOTH sides acknowledge', async () => {
    const local = await manifestFor('dev-a', { app_state: { keep: { payload: 'me' } } }, { now: 1000 });
    const bothDeleted = nextBaseManifest({
        localManifest: local,
        remoteTables: { app_state: { keep: { sha256: local.tables.app_state.keep.sha256, ts: 1000 }, gone: { deleted: true, ts: 900 } } },
        now: 2000,
    });
    // 'gone' exists on ONE side only -> the fact must survive.
    assert.equal(bothDeleted.tables.app_state.gone.deleted, true);

    const fullyDeleted = nextBaseManifest({
        localManifest: { ...local, tables: { app_state: { keep: { sha256: local.tables.app_state.keep.sha256, ts: 1000 }, gone: { deleted: true, ts: 900 } } } },
        remoteTables: { app_state: { keep: { sha256: local.tables.app_state.keep.sha256, ts: 1000 }, gone: { deleted: true, ts: 900 } } },
        now: 2000,
    });
    // Both acknowledge -> GC.
    assert.equal(fullyDeleted.tables.app_state.gone, undefined);
});

// ─── MemoryVaultStore: the transport contract oracle ───

test('MemoryVaultStore: put/get/list/delete honor the contract', async () => {
    const store = new MemoryVaultStore();
    await store.putObject('b/x', 'hello');
    await store.putObject('a/x', new Uint8Array([1, 2, 3]));
    const list = await store.listObjects('');
    assert.deepEqual(list.map((item) => item.path), ['a/x', 'b/x']);

    const got = await store.getObject('b/x');
    assert.equal(dec.decode(got), 'hello');
    got[0] = 65; // mutate the returned copy
    assert.equal(dec.decode(await store.getObject('b/x')), 'hello', 'store must hand out defensive copies');

    assert.equal(await store.getObject('nope'), null);
    await store.deleteObject('nope'); // idempotent by contract
    await store.deleteObject('b/x');
    assert.equal(await store.getObject('b/x'), null);
    await assert.rejects(() => store.putObject('', 'x'), (err) => err.code === 'STORE_PATH_INVALID');
});

// ─── full session simulation: devices converge through a shared store ───

function makeDevice(deviceId) {
    return { deviceId, state: { app_state: {}, chats: {} }, base: null };
}

/**
 * One complete device sync session, exactly as S2/S3 will wire it:
 * build manifest → publish manifest + changed blobs (sealed) → read other
 * manifests → plan → fetch+open → apply → rebuild → new base.
 */
async function syncSession(store, device, now) {
    const manifest = await buildLocalManifest({
        deviceId: device.deviceId,
        state: device.state,
        previousManifest: device.base,
        now,
    }, deps);
    await store.putObject(`manifest-${device.deviceId}.json`, JSON.stringify(manifest));

    for (const [table, rows] of Object.entries(manifest.tables)) {
        for (const [key, entry] of Object.entries(rows)) {
            if (entry.deleted) continue;
            const local = device.state[table] && device.state[table][key];
            if (!local) continue;
            const plain = typeof local.payload === 'string' ? local.payload : JSON.stringify(local.payload);
            const sealed = await sealObject(plain, KEY, deps);
            await store.putObject(`state/${device.deviceId}/${table}/${encodeURIComponent(key)}.gsv`, JSON.stringify(sealed));
        }
    }

    const remoteManifests = [];
    for (const { path } of await store.listObjects('manifest-')) {
        if (path === `manifest-${device.deviceId}.json`) continue;
        const remote = parseManifest(dec.decode(await store.getObject(path)));
        if (remote) remoteManifests.push(remote);
    }

    const plan = planSync({ localManifest: manifest, baseManifest: device.base, remoteManifests });

    const payloads = {};
    for (const op of plan.toFetch) {
        if (op.entry.deleted) continue;
        const raw = await store.getObject(`state/${op.entry.deviceId}/${op.table}/${encodeURIComponent(op.key)}.gsv`);
        assert.ok(raw, `missing remote blob for ${op.table}/${op.key}`);
        payloads[`${op.table}/${op.key}`] = dec.decode(await openObject(dec.decode(raw), KEY, deps, { expectedSha256: op.entry.sha256 }));
    }

    device.state = applyRemote(device.state, plan.toFetch, payloads).state;
    const rebuilt = await buildLocalManifest({
        deviceId: device.deviceId,
        state: device.state,
        previousManifest: manifest,
        now,
    }, deps);
    device.base = nextBaseManifest({ localManifest: rebuilt, remoteTables: plan.remoteTables, now });
    return { manifest, plan, rebuilt };
}

test('convergence: A publishes, B pulls, B edits, A pulls, A deletes, B receives the tombstone, C joins late', async () => {
    const store = new MemoryVaultStore();
    const A = makeDevice('dev-a');
    const B = makeDevice('dev-b');

    A.state.app_state.lang = { payload: 'en' };
    A.state.app_state.tape = { payload: JSON.stringify({ t: [1, 2, 3] }) };

    // 1) First sync: A publishes, B pulls everything (first-sync seed).
    await syncSession(store, A, 1000);
    await syncSession(store, B, 1100);
    assert.equal(B.state.app_state.lang.payload, 'en');
    assert.equal(B.state.app_state.tape.payload, A.state.app_state.tape.payload);

    // 2) B edits a row; A pulls the delta (and only the delta).
    B.state.app_state.lang = { payload: 'ja' };
    await syncSession(store, B, 2000);
    const pull = await syncSession(store, A, 2100);
    assert.equal(A.state.app_state.lang.payload, 'ja');
    assert.deepEqual(pull.plan.toFetch.map((op) => op.key), ['lang'], 'only the changed row travels');
    assert.equal(pull.plan.conflicts.length, 0);

    // 3) A deletes a row; B receives the tombstone, not a resurrection.
    delete A.state.app_state.tape;
    await syncSession(store, A, 3000);
    const bPlan = await syncSession(store, B, 3100);
    assert.equal(B.state.app_state.tape, undefined);
    assert.ok(bPlan.plan.toFetch.some((op) => op.key === 'tape' && op.entry.deleted));

    // 4) A third device joins late (base = null) and seeds fully.
    const C = makeDevice('dev-c');
    const cSession = await syncSession(store, C, 4000);
    assert.equal(C.state.app_state.lang.payload, 'ja');
    assert.equal(C.state.app_state.tape, undefined);
    assert.ok(cSession.plan.toFetch.length >= 1, 'late joiner must pull the current state');

    // 5) Steady state: a fresh A session has nothing to move and no conflicts.
    const idle = await syncSession(store, A, 5000);
    assert.equal(idle.plan.toFetch.length, 0);
    assert.equal(idle.plan.toPush.length, 0);
    assert.equal(idle.plan.conflicts.length, 0);
});



