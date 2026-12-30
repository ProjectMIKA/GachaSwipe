// ✨ GACHACHAT OFF-WI-FI SOUL CLOUD SYNC — E2E Sync Code Normalizer & Crypto ✨
// INVARIANT: 'L' is in SOUL_SYNC_ALPHABET (and '1' is not) — NEVER corrupt 'L' -> '1'.

export const SOUL_SYNC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SOUL_SYNC_CODE_RE = /^SOUL-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export function generateSoulSyncCode() {
    const bytes = new Uint8Array(8);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    else for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    let body = '';
    for (let i = 0; i < 8; i += 1) body += SOUL_SYNC_ALPHABET[bytes[i] % SOUL_SYNC_ALPHABET.length];
    return `SOUL-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

export function normalizeSoulSyncCode(raw, { allowPassphrase = false } = {}) {
    const s = String(raw || '').trim();
    if (!s) return null;
    const stripped = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let body = stripped;
    if ((body.startsWith('SOUL') || body.startsWith('MIKA')) && body.length === 12) body = body.slice(4);
    else if (body.startsWith('DEN') && body.length === 11) body = body.slice(3);
    if (body.length === 8) {
        const fmt = `SOUL-${body.slice(0, 4)}-${body.slice(4, 8)}`;
        if (SOUL_SYNC_CODE_RE.test(fmt)) return fmt;
    }
    if (allowPassphrase && s.length >= 8) return s;
    return null;
}

function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function base64ToBytes(b64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
}

async function deriveAesKey(passphrase, saltBytes, cryptoImpl) {
    const c = cryptoImpl || globalThis.crypto;
    const subtle = c?.subtle;
    if (!subtle) throw new Error('WebCrypto unavailable');
    const enc = new TextEncoder();
    const baseKey = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
        { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
    );
}

export async function encryptSoulPayload(obj, syncCode, cryptoImpl = null) {
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle) throw new Error('WebCrypto unavailable');
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    c.getRandomValues(salt);
    c.getRandomValues(iv);
    const key = await deriveAesKey(syncCode, salt, c);
    const plain = new TextEncoder().encode(JSON.stringify(obj));
    const cipher = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    return JSON.stringify({
        v: 1,
        alg: 'AES-256-GCM',
        salt: bytesToBase64(salt),
        iv: bytesToBase64(iv),
        ct: bytesToBase64(cipher),
    });
}

export async function decryptSoulPayload(envelopeJson, syncCode, cryptoImpl = null) {
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle) throw new Error('WebCrypto unavailable');
    const env = typeof envelopeJson === 'string' ? JSON.parse(envelopeJson) : envelopeJson;
    if (!env || env.v !== 1 || !env.salt || !env.iv || !env.ct) throw new Error('Invalid encrypted soul envelope');
    const key = await deriveAesKey(syncCode, base64ToBytes(env.salt), c);
    const plainBuf = await c.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(env.iv) },
        key,
        base64ToBytes(env.ct),
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
}
