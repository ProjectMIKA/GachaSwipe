/**
 * ✨ MIKA'S CLOUD VAULT CLIENT (Phase 3B foundation) ✨
 *
 * WHY: phone (Layla) and web (gachaswipe.com) are separate installs; users hand-
 * carry ZIP backups today. The Cloud Vault is the optional cloud tier: a
 * Sync-Code pair (code + passphrase) lets any device push/pull ONE encrypted
 * whole-save snapshot — no accounts, no OAuth-in-WebView, no plaintext on the
 * server. Design rulings (2026-11-30):
 *   - SYNC-CODE auth, not OAuth: works identically in a browser and a Layla
 *     WebView via plain fetch; pairing feels like a game code, not a signup.
 *   - E2E ENCRYPTION: AES-256-GCM, key = PBKDF2-SHA256(passphrase, salt=code).
 *     The server (Supabase REST + Storage) stores ciphertext only.
 *   - WHOLE-SAVE SNAPSHOT, not granular sync: atomic, no merge logic, reuses the
 *     DATA_MANAGEMENT export machinery. Conflict UX = dated snapshot metadata.
 *   - FAIL-CLOSED (platform law #2): every parsed envelope/row is validated;
 *     junk returns null / throws VaultError — never a silently empty vault.
 *
 * PURE module (platform law #6): no React, no window/document at module top
 * level; fetch + crypto are injectable (`deps`) so `node:test` can drive it.
 * Zero new dependencies — plain fetch against Supabase REST (PostgREST) plus
 * the Storage object API.
 *
 * Storage layout (Supabase):
 *   table   vaults: code_hash (PK), updated_at, device_label, size_bytes, app_version
 *   bucket  vaults (PRIVATE): {code_hash}/latest.json   -> envelope (commit marker)
 *                            {code_hash}/latest.gsv    -> AES-GCM ciphertext
 * Required project setup + RLS notes live in the `cloud-vault-sync` skill.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
const CODE_PREFIX = 'MIKA';
const PBKDF2_ITERATIONS = 210000; // OWASP 2023 guidance for PBKDF2-SHA256
const KEY_SALT_PREFIX = 'gachaswipe-vault-v1:';
const CODE_HASH_PREFIX = 'gachaswipe-vault-code-v1:';

export const VAULT_BUCKET = 'vaults';
export const VAULT_ENVELOPE_OBJECT = 'latest.json';
export const VAULT_CIPHERTEXT_OBJECT = 'latest.gsv';
export const VAULT_ENVELOPE_VERSION = 1;

export class VaultError extends Error {
    constructor(code, message, extra = {}) {
        super(message);
        this.name = 'VaultError';
        this.code = code;
        Object.assign(this, extra);
    }
}

function getCrypto(deps) {
    const cryptoImpl = deps && deps.crypto
        ? deps.crypto
        : (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!cryptoImpl || !cryptoImpl.subtle || typeof cryptoImpl.getRandomValues !== 'function') {
        throw new VaultError('CRYPTO_UNAVAILABLE', 'WebCrypto is unavailable in this environment.');
    }
    return cryptoImpl;
}

function getFetch(deps) {
    const fetchImpl = deps && deps.fetch
        ? deps.fetch
        : (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
    if (typeof fetchImpl !== 'function') {
        throw new VaultError('FETCH_UNAVAILABLE', 'fetch is unavailable in this environment.');
    }
    return fetchImpl;
}

// ─── Bytes / base64 (chunk-safe, no giant binary strings) ───

export function bytesToBase64(bytes) {
    const chunk = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

export function base64ToBytes(b64) {
    const binary = atob(String(b64 || ''));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
}

function toHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
}

// ─── Sync codes ───

/** Fresh code: `MIKA-XXXX-XXXX` (40 bits of entropy, no confusable characters). */
export function createVaultCode(deps) {
    const cryptoImpl = getCrypto(deps);
    const bytes = new Uint8Array(8);
    cryptoImpl.getRandomValues(bytes);
    let core = '';
    for (let i = 0; i < bytes.length; i++) core += ALPHABET[bytes[i] % 32];
    return `${CODE_PREFIX}-${core.slice(0, 4)}-${core.slice(4)}`;
}

/**
 * Normalize user-entered codes: case-insensitive, separators ignored, optional
 * MIKA prefix, Crockford confusable repair (I/L→1, O→0). Returns the canonical
 * 8-char core or null when invalid (fail-closed).
 */
export function normalizeVaultCode(code) {
    const raw = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!raw) return null;
    const core = raw.startsWith(CODE_PREFIX) ? raw.slice(CODE_PREFIX.length) : raw;
    if (core.length !== 8) return null;
    const mapped = core.replace(/[IL]/g, '1').replace(/O/g, '0');
    for (let i = 0; i < mapped.length; i++) {
        if (!ALPHABET.includes(mapped[i])) return null;
    }
    return mapped;
}

/** Server locator: SHA-256 of the code core. The raw code never leaves the device. */
export async function computeCodeHash(code, deps) {
    const normalized = normalizeVaultCode(code);
    if (!normalized) throw new VaultError('CODE_INVALID', 'Vault code must look like MIKA-XXXX-XXXX.');
    const cryptoImpl = getCrypto(deps);
    const enc = new TextEncoder();
    const digest = await cryptoImpl.subtle.digest('SHA-256', enc.encode(CODE_HASH_PREFIX + normalized));
    return toHex(new Uint8Array(digest));
}

/** SHA-256 of raw bytes (hex) — used to verify snapshots before decrypting. */
export async function hashBytes(bytes, deps) {
    const cryptoImpl = getCrypto(deps);
    const digest = await cryptoImpl.subtle.digest('SHA-256', bytes);
    return toHex(new Uint8Array(digest));
}

// ─── Key derivation (PBKDF2-SHA256 -> AES-256-GCM) ───

export async function deriveVaultKey({ code, passphrase }, deps) {
    const normalized = normalizeVaultCode(code);
    if (!normalized) throw new VaultError('CODE_INVALID', 'Vault code must look like MIKA-XXXX-XXXX.');
    const pass = String(passphrase || '');
    if (pass.length < 6) throw new VaultError('PASSPHRASE_WEAK', 'Vault passphrase must be at least 6 characters.');
    const cryptoImpl = getCrypto(deps);
    const enc = new TextEncoder();
    const baseKey = await cryptoImpl.subtle.importKey(
        'raw',
        enc.encode(pass),
        'PBKDF2',
        false,
        ['deriveKey']
    );
    return cryptoImpl.subtle.deriveKey(
        { name: 'PBKDF2', salt: enc.encode(KEY_SALT_PREFIX + normalized), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
}

// ─── Snapshot encryption ───

export async function encryptSnapshot(plainBytes, key, deps) {
    const cryptoImpl = getCrypto(deps);
    const iv = new Uint8Array(12);
    cryptoImpl.getRandomValues(iv);
    const ciphertext = new Uint8Array(
        await cryptoImpl.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes)
    );
    return { iv: bytesToBase64(iv), ciphertext };
}

export async function decryptSnapshot({ iv, ciphertext }, key, deps) {
    try {
        const plain = await getCrypto(deps).subtle.decrypt(
            { name: 'AES-GCM', iv: base64ToBytes(iv) },
            key,
            ciphertext
        );
        return new Uint8Array(plain);
    } catch (cause) {
        throw new VaultError('DECRYPT_FAILED', 'Wrong code/passphrase, or the snapshot is corrupted.', { cause });
    }
}

// ─── Envelope (the commit marker object) ───

export function buildVaultEnvelope({ iv, ciphertext, deviceLabel = 'unknown device', appVersion = '' }, { snapshotSha256, now = new Date() }) {
    return {
        v: VAULT_ENVELOPE_VERSION,
        alg: 'AES-GCM',
        iv: String(iv || ''),
        snapshot_sha256: String(snapshotSha256 || ''),
        device: String(deviceLabel || 'unknown device').slice(0, 64),
        app_version: String(appVersion || '').slice(0, 24),
        created_at: now instanceof Date ? now.toISOString() : String(now),
        size_bytes: ciphertext.length,
    };
}

/** Fail-closed envelope parsing (platform law #2): junk -> null, never a guess. */
export function parseVaultEnvelope(input) {
    let env = input;
    if (typeof input === 'string') {
        try {
            env = JSON.parse(input);
        } catch {
            return null;
        }
    }
    if (!env || typeof env !== 'object') return null;
    if (env.v !== VAULT_ENVELOPE_VERSION || env.alg !== 'AES-GCM') return null;
    if (typeof env.iv !== 'string' || env.iv.length < 8) return null;
    if (typeof env.snapshot_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(env.snapshot_sha256)) return null;
    if (env.size_bytes !== undefined && (typeof env.size_bytes !== 'number' || env.size_bytes < 0)) return null;
    return env;
}

// ─── Transport (Supabase REST + Storage via plain fetch) ───

export function assertVaultConfigured(config) {
    if (!config || !config.supabaseUrl || !config.anonKey) {
        throw new VaultError('NOT_CONFIGURED', 'Cloud Vault is not configured (missing Supabase URL or anon key).');
    }
    return config;
}

function storageUrl(config, codeHash, object) {
    return `${String(config.supabaseUrl).replace(/\/+$/, '')}/storage/v1/object/${VAULT_BUCKET}/${codeHash}/${object}`;
}

async function vaultFetch(config, url, init, deps) {
    const fetchImpl = getFetch(deps);
    const res = await fetchImpl(url, {
        ...init,
        headers: {
            apikey: config.anonKey,
            Authorization: `Bearer ${config.anonKey}`,
            ...(init && init.headers ? init.headers : {}),
        },
    });
    if (!res || !res.ok) {
        let body = '';
        try {
            body = String(await res.text()).slice(0, 200);
        } catch { /* body unavailable */ }
        throw new VaultError('HTTP_ERROR', `Vault server returned ${res ? res.status : 'no response'}.`, {
            status: res ? res.status : 0,
            body,
        });
    }
    return res;
}

function metadataRow(envelope, codeHash) {
    return {
        code_hash: codeHash,
        updated_at: envelope.created_at,
        device_label: envelope.device,
        size_bytes: envelope.size_bytes,
        app_version: envelope.app_version,
    };
}

/**
 * Push ONE encrypted whole-save snapshot. Order matters:
 *   1. ciphertext object (upsert)  2. envelope object (commit marker)  3. metadata row.
 * A torn upload never advances the envelope — pulls stay consistent.
 */
export async function pushSnapshot({ config, code, passphrase, plainBytes, deviceLabel, appVersion }, deps) {
    assertVaultConfigured(config);
    const codeHash = await computeCodeHash(code, deps);
    const key = await deriveVaultKey({ code, passphrase }, deps);
    const { iv, ciphertext } = await encryptSnapshot(plainBytes, key, deps);
    const snapshotSha256 = await hashBytes(ciphertext, deps);
    const envelope = buildVaultEnvelope(
        { iv, ciphertext, deviceLabel, appVersion },
        { snapshotSha256 }
    );

    await vaultFetch(config, storageUrl(config, codeHash, VAULT_CIPHERTEXT_OBJECT), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' },
        body: ciphertext,
    }, deps);

    await vaultFetch(config, storageUrl(config, codeHash, VAULT_ENVELOPE_OBJECT), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-upsert': 'true' },
        body: JSON.stringify(envelope),
    }, deps);

    await vaultFetch(config, `${String(config.supabaseUrl).replace(/\/+$/, '')}/rest/v1/vaults`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(metadataRow(envelope, codeHash)),
    }, deps);

    return { codeHash, envelope };
}

/** Pull + verify + decrypt. Any inconsistency fails closed. */
export async function pullSnapshot({ config, code, passphrase }, deps) {
    assertVaultConfigured(config);
    const codeHash = await computeCodeHash(code, deps);

    const envRes = await vaultFetch(config, storageUrl(config, codeHash, VAULT_ENVELOPE_OBJECT), { method: 'GET' }, deps);
    const envelope = parseVaultEnvelope(await envRes.text());
    if (!envelope) throw new VaultError('ENVELOPE_INVALID', 'Vault snapshot envelope is malformed — refusing to guess.');

    const binRes = await vaultFetch(config, storageUrl(config, codeHash, VAULT_CIPHERTEXT_OBJECT), { method: 'GET' }, deps);
    const ciphertext = new Uint8Array(await binRes.arrayBuffer());
    const actualSha = await hashBytes(ciphertext, deps);
    if (actualSha !== envelope.snapshot_sha256) {
        throw new VaultError('SHA_MISMATCH', 'Vault snapshot failed its checksum — refusing to decrypt a corrupted download.');
    }

    const key = await deriveVaultKey({ code, passphrase }, deps);
    const plainBytes = await decryptSnapshot({ iv: envelope.iv, ciphertext }, key, deps);
    return { plainBytes, envelope, codeHash };
}

/** Metadata row for the dated conflict dialog. Fail-closed: junk -> null. */
export async function getVaultMeta({ config, code }, deps) {
    assertVaultConfigured(config);
    const codeHash = await computeCodeHash(code, deps);
    const res = await vaultFetch(
        config,
        `${String(config.supabaseUrl).replace(/\/+$/, '')}/rest/v1/vaults?code_hash=eq.${codeHash}&select=*`,
        { method: 'GET' },
        deps
    );
    let rows;
    try {
        rows = await res.json();
    } catch {
        return null;
    }
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row = rows[0];
    if (!row || row.code_hash !== codeHash) return null;
    return row;
}


