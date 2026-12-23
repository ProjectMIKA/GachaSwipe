/**
 * ✨ MIKA'S CLOUD VAULT TEST SUITE ✨
 *
 * Plain `node --test`, zero dependencies. Drives src/utils/vaultClient.js with
 * Node's WebCrypto (real PBKDF2/AES-GCM — no fakes) and a fetch stub that
 * records every request, so the Supabase wire contract is pinned:
 *   ciphertext object -> envelope object (commit marker) -> metadata row.
 *
 * Fail-closed cases (platform law #2) are first-class here: junk envelopes,
 * tampered ciphertext and HTTP failures must THROW, never return empty data.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto, createHash } from 'node:crypto';
import {
    VaultError,
    createVaultCode,
    normalizeVaultCode,
    computeCodeHash,
    hashBytes,
    bytesToBase64,
    base64ToBytes,
} from '../src/utils/vaultClient.js';

const deps = (fetchImpl) => ({ crypto: webcrypto, fetch: fetchImpl });
const CONFIG = { supabaseUrl: 'https://demo.supabase.co/', anonKey: 'anon-test-key' };
const CODE = 'MIKA-7K3F-9QPD';
const PASS = 'correct horse battery';

// ─── fetch stubs ───

function jsonResponse(obj, status = 200) {
    const body = JSON.stringify(obj);
    return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => body,
        json: async () => JSON.parse(body),
        arrayBuffer: async () => new ArrayBuffer(0),
    };
}

function binResponse(bytes, status = 200) {
    const copy = Uint8Array.from(bytes);
    return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => '',
        json: async () => null,
        arrayBuffer: async () => copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength),
    };
}

function makeFetchStub(routes) {
    const calls = [];
    const stub = async (url, init) => {
        calls.push({ url: String(url), init });
        const route = routes.find((r) => String(url).includes(r.match));
        if (!route) throw new Error(`Unexpected fetch: ${url}`);
        return route.respond(url, init);
    };
    stub.calls = calls;
    return stub;
}

// ─── Sync codes ───

test('createVaultCode: MIKA-XXXX-XXXX shape, confusable-free alphabet, unique draws', () => {
    const seen = new Set();
    for (let i = 0; i < 50; i++) {
        const code = createVaultCode(deps(null));
        assert.match(code, /^MIKA-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
        seen.add(code);
        assert.equal(normalizeVaultCode(code).length, 8);
    }
    assert.ok(seen.size >= 49, 'codes must be effectively unique');
});

test('normalizeVaultCode: case/separator tolerant, optional prefix, confusable repair', () => {
    assert.equal(normalizeVaultCode('mika-7k3f-9qpd'), '7K3F9QPD');
    assert.equal(normalizeVaultCode('7k3f 9qpd'), '7K3F9QPD');
    assert.equal(normalizeVaultCode('MIKA7K3F9QPD'), '7K3F9QPD');
    // Crockford repair: I/L -> 1, O -> 0
    assert.equal(normalizeVaultCode('MIKA-IIIL-OOOD'), '1111000D');
});

test('normalizeVaultCode: fail-closed on wrong length / illegal characters', () => {
    assert.equal(normalizeVaultCode(''), null);
    assert.equal(normalizeVaultCode('MIKA-7K3F'), null);
    assert.equal(normalizeVaultCode('MIKA-7K3F-9QPDX'), null);
    assert.equal(normalizeVaultCode('MIKA-7K3F-9Q!D'), null);
    assert.equal(normalizeVaultCode(null), null);
    assert.equal(normalizeVaultCode(undefined), null);
});

test('computeCodeHash: 64-hex, stable, distinct per code, never the raw code', async () => {
    const a = await computeCodeHash(CODE, deps(null));
    const b = await computeCodeHash('mika-7k3f-9qpd', deps(null));
    const c = await computeCodeHash('MIKA-AAAA-AAAA', deps(null));
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.equal(a, b, 'normalization must make hashes stable');
    assert.notEqual(a, c);
    assert.ok(!a.toUpperCase().includes('7K3F'), 'hash must not leak the code');
});

test('computeCodeHash: invalid code throws CODE_INVALID', async () => {
    await assert.rejects(() => computeCodeHash('NOPE', deps(null)), (err) => err instanceof VaultError && err.code === 'CODE_INVALID');
});

test('hashBytes: sha256 hex matches Node crypto reference', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const expected = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    assert.equal(await hashBytes(bytes, deps(null)), expected);
});

test('base64 helpers: chunk-safe round-trip for large binary payloads', () => {
    const bytes = new Uint8Array(100 * 1024);
    let seed = 7;
    for (let i = 0; i < bytes.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        bytes[i] = seed % 256;
    }
    const back = base64ToBytes(bytesToBase64(bytes));
    assert.equal(Buffer.from(back).toString('base64'), Buffer.from(bytes).toString('base64'));
});

import {
    deriveVaultKey,
    encryptSnapshot,
    decryptSnapshot,
    buildVaultEnvelope,
    parseVaultEnvelope,
    assertVaultConfigured,
    pushSnapshot,
    pullSnapshot,
    getVaultMeta,
    VAULT_ENVELOPE_OBJECT,
    VAULT_CIPHERTEXT_OBJECT,
} from '../src/utils/vaultClient.js';

// ─── Key derivation + snapshot crypto ───

test('deriveVaultKey: same code+passphrase round-trips; wrong passphrase fails closed', async () => {
    const k1 = await deriveVaultKey({ code: CODE, passphrase: PASS }, deps(null));
    const k2 = await deriveVaultKey({ code: 'mika-7k3f-9qpd', passphrase: PASS }, deps(null));
    const kWrong = await deriveVaultKey({ code: CODE, passphrase: 'wrong horse battery' }, deps(null));

    const plain = new TextEncoder().encode('whole-save snapshot payload');
    const { iv, ciphertext } = await encryptSnapshot(plain, k1, deps(null));
    assert.notDeepEqual(Buffer.from(ciphertext), Buffer.from(plain), 'ciphertext must not equal plaintext');

    const round = await decryptSnapshot({ iv, ciphertext }, k2, deps(null));
    assert.equal(Buffer.from(round).toString('utf8'), 'whole-save snapshot payload');

    await assert.rejects(
        () => decryptSnapshot({ iv, ciphertext }, kWrong, deps(null)),
        (err) => err instanceof VaultError && err.code === 'DECRYPT_FAILED'
    );
});

test('deriveVaultKey: passphrase floor + code validation', async () => {
    await assert.rejects(() => deriveVaultKey({ code: CODE, passphrase: '12345' }, deps(null)), (e) => e.code === 'PASSPHRASE_WEAK');
    await assert.rejects(() => deriveVaultKey({ code: 'bad', passphrase: PASS }, deps(null)), (e) => e.code === 'CODE_INVALID');
});

// ─── Envelope (fail-closed) ───

function sampleEnvelope() {
    const fakeSha = 'a'.repeat(64);
    const ciphertext = new Uint8Array([9, 9, 9, 9]);
    return buildVaultEnvelope(
        { iv: bytesToBase64(new Uint8Array(12)), ciphertext, deviceLabel: 'Test Phone', appVersion: '2.7.94' },
        { snapshotSha256: fakeSha, now: new Date('2026-11-30T12:00:00Z') }
    );
}

test('buildVaultEnvelope: carries iv, checksum, device, timestamp, size', () => {
    const env = sampleEnvelope();
    assert.equal(env.v, 1);
    assert.equal(env.alg, 'AES-GCM');
    assert.equal(env.snapshot_sha256, 'a'.repeat(64));
    assert.equal(env.device, 'Test Phone');
    assert.equal(env.app_version, '2.7.94');
    assert.equal(env.created_at, '2026-11-30T12:00:00.000Z');
    assert.equal(env.size_bytes, 4);
});

test('parseVaultEnvelope: round-trips and parses JSON strings', () => {
    const env = sampleEnvelope();
    assert.deepEqual(parseVaultEnvelope(env), env);
    assert.deepEqual(parseVaultEnvelope(JSON.stringify(env)), env);
});

test('parseVaultEnvelope: junk fails closed to null (never a guess)', () => {
    assert.equal(parseVaultEnvelope('not json{'), null);
    assert.equal(parseVaultEnvelope(null), null);
    assert.equal(parseVaultEnvelope({}), null);
    assert.equal(parseVaultEnvelope({ ...sampleEnvelope(), v: 2 }), null);
    assert.equal(parseVaultEnvelope({ ...sampleEnvelope(), alg: 'AES-CBC' }), null);
    assert.equal(parseVaultEnvelope({ ...sampleEnvelope(), iv: 'x' }), null);
    assert.equal(parseVaultEnvelope({ ...sampleEnvelope(), snapshot_sha256: 'zz' }), null);
    assert.equal(parseVaultEnvelope({ ...sampleEnvelope(), size_bytes: -5 }), null);
});

// ─── Transport ───

test('assertVaultConfigured: missing url/key fails closed', () => {
    assert.throws(() => assertVaultConfigured(null), (e) => e.code === 'NOT_CONFIGURED');
    assert.throws(() => assertVaultConfigured({ supabaseUrl: 'https://x' }), (e) => e.code === 'NOT_CONFIGURED');
    assert.equal(assertVaultConfigured(CONFIG), CONFIG);
});

test('pushSnapshot: ciphertext -> envelope -> metadata row, all authenticated', async () => {
    const fetchStub = makeFetchStub([
        { match: VAULT_CIPHERTEXT_OBJECT, respond: () => jsonResponse({}) },
        { match: VAULT_ENVELOPE_OBJECT, respond: () => jsonResponse({}) },
        { match: '/rest/v1/vaults', respond: () => jsonResponse(null) },
    ]);
    const plainBytes = new TextEncoder().encode('full save payload');
    const result = await pushSnapshot(
        { config: CONFIG, code: CODE, passphrase: PASS, plainBytes, deviceLabel: 'Web Desktop', appVersion: '2.7.94' },
        deps(fetchStub)
    );

    assert.equal(fetchStub.calls.length, 3);
    const [cipherCall, envelopeCall, metaCall] = fetchStub.calls;
    assert.ok(cipherCall.url.includes(`/storage/v1/object/vaults/${result.codeHash}/${VAULT_CIPHERTEXT_OBJECT}`));
    assert.ok(envelopeCall.url.includes('/storage/v1/object/'));
    assert.ok(metaCall.url.endsWith('/rest/v1/vaults'));
    assert.equal(cipherCall.init.method, 'POST');
    assert.equal(cipherCall.init.headers['x-upsert'], 'true');
    assert.equal(cipherCall.init.headers.apikey, CONFIG.anonKey);
    assert.ok(String(cipherCall.init.headers.Authorization).startsWith('Bearer '));

    const envelope = parseVaultEnvelope(envelopeCall.init.body);
    assert.ok(envelope, 'envelope body must be a valid envelope');
    assert.equal(envelope.device, 'Web Desktop');
    const row = JSON.parse(metaCall.init.body);
    assert.equal(row.code_hash, result.codeHash);
    assert.equal(row.device_label, 'Web Desktop');
});

test('pullSnapshot: verifies checksum, decrypts, round-trips the exact payload', async () => {
    let capturedEnvelope = null;
    let capturedCipher = null;
    const pushStub = makeFetchStub([
        { match: VAULT_CIPHERTEXT_OBJECT, respond: (u, init) => { capturedCipher = Uint8Array.from(init.body); return jsonResponse({}); } },
        { match: VAULT_ENVELOPE_OBJECT, respond: (u, init) => { capturedEnvelope = init.body; return jsonResponse({}); } },
        { match: '/rest/v1/vaults', respond: () => jsonResponse(null) },
    ]);
    const plainBytes = new TextEncoder().encode('round-trip save payload');
    await pushSnapshot({ config: CONFIG, code: CODE, passphrase: PASS, plainBytes, deviceLabel: 'Phone', appVersion: '2.7.94' }, deps(pushStub));

    const pullStub = makeFetchStub([
        { match: VAULT_ENVELOPE_OBJECT, respond: () => ({ ok: true, status: 200, text: async () => capturedEnvelope, json: async () => JSON.parse(capturedEnvelope), arrayBuffer: async () => new ArrayBuffer(0) }) },
        { match: VAULT_CIPHERTEXT_OBJECT, respond: () => binResponse(capturedCipher) },
    ]);
    const pulled = await pullSnapshot({ config: CONFIG, code: CODE, passphrase: PASS }, deps(pullStub));
    assert.equal(Buffer.from(pulled.plainBytes).toString('utf8'), 'round-trip save payload');
    assert.equal(pulled.envelope.device, 'Phone');
});

test('pullSnapshot: tampered ciphertext fails with SHA_MISMATCH (no decrypt attempt)', async () => {
    const env = sampleEnvelope();
    const tampered = new Uint8Array([1, 2, 3, 4]);
    const stub = makeFetchStub([
        { match: VAULT_ENVELOPE_OBJECT, respond: () => ({ ok: true, status: 200, text: async () => JSON.stringify(env), json: async () => env, arrayBuffer: async () => new ArrayBuffer(0) }) },
        { match: VAULT_CIPHERTEXT_OBJECT, respond: () => binResponse(tampered) },
    ]);
    await assert.rejects(
        () => pullSnapshot({ config: CONFIG, code: CODE, passphrase: PASS }, deps(stub)),
        (e) => e instanceof VaultError && e.code === 'SHA_MISMATCH'
    );
});

test('pullSnapshot: malformed envelope fails with ENVELOPE_INVALID', async () => {
    const stub = makeFetchStub([
        { match: VAULT_ENVELOPE_OBJECT, respond: () => ({ ok: true, status: 200, text: async () => '{"v":99}', json: async () => ({ v: 99 }), arrayBuffer: async () => new ArrayBuffer(0) }) },
    ]);
    await assert.rejects(
        () => pullSnapshot({ config: CONFIG, code: CODE, passphrase: PASS }, deps(stub)),
        (e) => e instanceof VaultError && e.code === 'ENVELOPE_INVALID'
    );
});

test('vaultFetch errors: non-2xx surfaces HTTP_ERROR with status', async () => {
    const stub = makeFetchStub([
        { match: '/rest/v1/vaults', respond: () => jsonResponse({ message: 'row-level security' }, 403) },
    ]);
    await assert.rejects(
        () => getVaultMeta({ config: CONFIG, code: CODE }, deps(stub)),
        (e) => e instanceof VaultError && e.code === 'HTTP_ERROR' && e.status === 403
    );
});

test('getVaultMeta: returns the matching row, null on junk', async () => {
    const hash = await computeCodeHash(CODE, deps(null));
    const matchingStub = makeFetchStub([
        { match: '/rest/v1/vaults', respond: () => jsonResponse([{ code_hash: hash, updated_at: '2026-11-30T12:00:00Z' }]) },
    ]);
    const row = await getVaultMeta({ config: CONFIG, code: CODE }, deps(matchingStub));
    assert.equal(row.code_hash, hash);

    const junkStub = makeFetchStub([
        { match: '/rest/v1/vaults', respond: () => jsonResponse([{ code_hash: 'someone-else' }]) },
    ]);
    const junk = await getVaultMeta({ config: CONFIG, code: CODE }, deps(junkStub));
    assert.equal(junk, null);
});


