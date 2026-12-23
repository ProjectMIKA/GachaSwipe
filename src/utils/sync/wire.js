/**
 * ✨ MIKA'S SYNC WIRE FORMAT ✨
 *
 * WHY: every byte that leaves a device must be sealed (AES-256-GCM) inside a
 * SELF-DESCRIBING envelope, and every envelope coming back must be validated
 * fail-closed BEFORE anything touches the local database (platform law #2 —
 * junk ⇒ SyncError, never a silent partial state).
 *
 * A sealed object is ONE JSON string:
 *   { v: 1, alg: 'AES-GCM', iv: <b64>, ct: <b64>, sha256: <hex of PLAINTEXT> }
 *
 * Why sha256 of the plaintext: the manifest entries reference blobs by plaintext
 * hash, so a fetched object can be VERIFIED against the manifest entry that
 * requested it *before* decryption — a manifest/blob mismatch fails closed
 * instead of merging someone else's bytes.
 *
 * Crypto is REUSED from vaultClient.js (encryptSnapshot / decryptSnapshot /
 * hashBytes / chunk-safe base64) — this module only adds the sealed dialect.
 * PURE: no React, no window at module top level; deps injectable for node:test.
 */
import { encryptSnapshot, decryptSnapshot, hashBytes, bytesToBase64, base64ToBytes } from '../vaultClient.js';

export const SYNC_WIRE_VERSION = 1;

export class SyncError extends Error {
    constructor(code, message, extra = {}) {
        super(message);
        this.name = 'SyncError';
        this.code = code;
        Object.assign(this, extra);
    }
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Seal plaintext (string or bytes) → serializable sealed object. */
export async function sealObject(plain, key, deps) {
    const bytes = plain instanceof Uint8Array ? plain : new TextEncoder().encode(String(plain));
    const sha256 = await hashBytes(bytes, deps);
    const { iv, ciphertext } = await encryptSnapshot(bytes, key, deps);
    return { v: SYNC_WIRE_VERSION, alg: 'AES-GCM', iv, ct: bytesToBase64(ciphertext), sha256 };
}

/** Fail-closed envelope parsing: junk ⇒ null, never a guess. */
export function parseSealedObject(input) {
    let obj = input;
    if (typeof input === 'string') {
        try {
            obj = JSON.parse(input);
        } catch {
            return null;
        }
    }
    if (!obj || typeof obj !== 'object') return null;
    if (obj.v !== SYNC_WIRE_VERSION || obj.alg !== 'AES-GCM') return null;
    if (typeof obj.iv !== 'string' || obj.iv.length < 8) return null;
    if (typeof obj.ct !== 'string' || obj.ct.length === 0) return null;
    if (typeof obj.sha256 !== 'string' || !HEX64.test(obj.sha256)) return null;
    return obj;
}

/**
 * Parse, verify against the expected manifest hash, decrypt, re-verify.
 * `expectedSha256` comes from the manifest entry — present it and any mismatch
 * refuses BEFORE decryption.
 */
export async function openObject(sealed, key, deps, { expectedSha256 = null } = {}) {
    const obj = parseSealedObject(sealed);
    if (!obj) throw new SyncError('SEALED_INVALID', 'Sealed object is malformed — refusing to guess.');
    if (expectedSha256 && obj.sha256 !== expectedSha256) {
        throw new SyncError('SHA_MISMATCH', 'Sealed object does not match the manifest hash — refusing to decrypt.');
    }
    const bytes = await decryptSnapshot({ iv: obj.iv, ciphertext: base64ToBytes(obj.ct) }, key, deps);
    const actual = await hashBytes(bytes, deps);
    if (actual !== obj.sha256) {
        throw new SyncError('SHA_MISMATCH', 'Decrypted payload fails its checksum — refusing to use it.');
    }
    return bytes;
}

export function sealedToString(sealed) {
    return JSON.stringify(sealed);
}
