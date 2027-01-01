// ✨ GACHACHAT <-> VS CODE DEN LAN BRIDGE PROTOCOL — Pure ESM ✨
// Shared pairing code, message types, content-addressed media IDs, manifest diff,
// cross-schema converters, and STRICT NON-DESTRUCTIVE merge helpers.

export const BRIDGE_MSG = Object.freeze({
    HELLO: 'HELLO',
    HOST_HELLO: 'HOST_HELLO',
    PING: 'PING',
    PONG: 'PONG',
    SYNC_MANIFEST: 'SYNC_MANIFEST',
    SYNC_REQUEST: 'SYNC_REQUEST',
    SYNC_DELTA: 'SYNC_DELTA',
    SYNC_PUSH: 'SYNC_PUSH',
    SYNC_MEDIA_GET: 'SYNC_MEDIA_GET',
    SYNC_MEDIA_DATA: 'SYNC_MEDIA_DATA',
    SYNC_ACK: 'SYNC_ACK',
    RPC_IMAGE_GEN: 'RPC_IMAGE_GEN',
    RPC_IMAGE_PROGRESS: 'RPC_IMAGE_PROGRESS',
    RPC_IMAGE_RESULT: 'RPC_IMAGE_RESULT',
    RPC_CHAT_STREAM: 'RPC_CHAT_STREAM',
    RPC_CHAT_DELTA: 'RPC_CHAT_DELTA',
    RPC_CHAT_DONE: 'RPC_CHAT_DONE',
    RPC_CHAT_ERROR: 'RPC_CHAT_ERROR',
    RPC_OOB_ASK: 'RPC_OOB_ASK',
    RPC_OOB_RESULT: 'RPC_OOB_RESULT',
    RPC_TTS_GEN: 'RPC_TTS_GEN',
    RPC_TTS_RESULT: 'RPC_TTS_RESULT',
    SOUL_SYNC_REQUEST: 'SOUL_SYNC_REQUEST',
    SOUL_SYNC_BUNDLE: 'SOUL_SYNC_BUNDLE',
    SOUL_SYNC_ACK: 'SOUL_SYNC_ACK',
    RPC_ABORT: 'RPC_ABORT',
});

export const MAX_SYNC_DELTA_BYTES = 3 * 1024 * 1024; // 3 MB safe frame ceiling
const MEDIA_ID_RE = /^[a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif)$/i;
const PHOTO_STATUS_PRIORITY = Object.freeze({
    done: 5,
    generating: 4,
    pending: 3,
    error: 2,
    dismissed: 1,
});

export const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIRING_CODE_RE = /^DEN-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export function generatePairingCode() {
    const bytes = new Uint8Array(8);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    else for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    let body = '';
    for (let i = 0; i < 8; i += 1) body += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
    return `DEN-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

export function normalizePairingCode(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const body = s.startsWith('DEN') && s.length === 11 ? s.slice(3) : s;
    if (body.length !== 8) return null;
    const fmt = `DEN-${body.slice(0, 4)}-${body.slice(4, 8)}`;
    return PAIRING_CODE_RE.test(fmt) ? fmt : null;
}

/**
 * Tailscale uses CGNAT range 100.64.0.0/10 (100.64.x.x – 100.127.x.x).
 */
export function isTailscaleIp(value = '') {
    const m = String(value || '').match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})/);
    if (!m) return false;
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 100 && b >= 64 && b <= 127;
}

/**
 * Build an authenticated WebSocket URL accepted by VS Code Den's denBridgeServer.
 * Accepts bare IP (LAN or Tailscale 100.x.x.x), MagicDNS hostname, or full ws(s):// URL.
 */
export function buildBridgeWsUrl(hostInput = '', port = 8794, pairingCode = '') {
    const raw = String(hostInput || '').trim();
    if (!raw) return null;
    const token = normalizePairingCode(pairingCode);
    if (!token) return null;
    const safePort = Math.max(1, Math.min(65535, Math.floor(Number(port) || 8794)));
    let candidate = raw;
    if (!/^wss?:\/\//i.test(candidate)) {
        if (/^https?:\/\//i.test(candidate)) {
            candidate = candidate.replace(/^http/i, 'ws');
        } else {
            const hasPort = /:\d+(?:\/|$)/.test(candidate);
            candidate = `ws://${candidate}${hasPort ? '' : `:${safePort}`}`;
        }
    }
    try {
        const u = new URL(candidate);
        u.searchParams.set('token', token);
        return u.toString();
    } catch {
        return null;
    }
}

export function extractHostFromWsUrl(wsUrl = '') {
    const raw = String(wsUrl || '').trim();
    if (!raw) return '';
    try {
        const u = new URL(/^wss?:\/\//i.test(raw) ? raw : `ws://${raw}`);
        return u.hostname || '';
    } catch {
        return raw.replace(/^wss?:\/\//i, '').split(/[/:?#]/)[0] || '';
    }
}

export function classifyBridgeEndpoints(lanUrls = []) {
    const tailscale = [];
    const lan = [];
    for (const rawUrl of Array.isArray(lanUrls) ? lanUrls : []) {
        const url = String(rawUrl || '').trim();
        if (!url) continue;
        let host = '';
        let port = 8794;
        try {
            const u = new URL(/^wss?:\/\//i.test(url) ? url : `ws://${url}`);
            host = u.hostname;
            port = Number(u.port) || 8794;
        } catch {
            continue;
        }
        const entry = { url, host, port, isTailscale: isTailscaleIp(host) };
        if (entry.isTailscale) tailscale.push(entry);
        else lan.push(entry);
    }
    return { tailscale, lan, all: [...tailscale, ...lan] };
}

export function buildPairingUri({ host = '', port = 8794, code = '', altHosts = [], name = '' } = {}) {
    const cleanHost = extractHostFromWsUrl(host) || String(host || '').trim();
    const token = normalizePairingCode(code);
    if (!cleanHost || !token) return null;
    const safePort = Math.max(1, Math.min(65535, Math.floor(Number(port) || 8794)));
    const u = new URL('gachachat://pair');
    u.searchParams.set('host', cleanHost);
    u.searchParams.set('port', String(safePort));
    u.searchParams.set('code', token);
    const alts = (Array.isArray(altHosts) ? altHosts : [])
        .map((h) => extractHostFromWsUrl(h) || String(h || '').trim())
        .filter((h) => h && h !== cleanHost);
    if (alts.length > 0) u.searchParams.set('alt', [...new Set(alts)].join(','));
    if (name) u.searchParams.set('name', String(name).trim().slice(0, 48));
    return u.toString();
}

export function parsePairingUri(raw = '') {
    const text = String(raw || '').trim();
    if (!text) return null;

    // 1. JSON payload fallback
    if (text.startsWith('{')) {
        try {
            const parsed = JSON.parse(text);
            const code = normalizePairingCode(parsed.code || parsed.pairingCode || parsed.token || '');
            const host = extractHostFromWsUrl(parsed.host || parsed.url || '');
            if (!host || !code) return null;
            return {
                host,
                port: Math.max(1, Math.min(65535, Math.floor(Number(parsed.port) || 8794))),
                pairingCode: code,
                altHosts: Array.isArray(parsed.altHosts) ? parsed.altHosts.map(String).filter(Boolean) : [],
                name: String(parsed.name || '').trim(),
            };
        } catch {
            return null;
        }
    }

    // 2. gachachat://pair?... | den://pair?... | ws(s)://host:port/?token=DEN-...
    try {
        const u = new URL(text);
        const proto = u.protocol.toLowerCase();
        if (proto === 'gachachat:' || proto === 'den:') {
            const host = extractHostFromWsUrl(u.searchParams.get('host') || '');
            const code = normalizePairingCode(u.searchParams.get('code') || u.searchParams.get('token') || '');
            if (!host || !code) return null;
            const port = Math.max(1, Math.min(65535, Math.floor(Number(u.searchParams.get('port')) || 8794)));
            const altRaw = u.searchParams.get('alt') || '';
            return {
                host,
                port,
                pairingCode: code,
                altHosts: altRaw ? altRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
                name: String(u.searchParams.get('name') || '').trim(),
            };
        }
        if (proto === 'ws:' || proto === 'wss:') {
            const code = normalizePairingCode(u.searchParams.get('token') || u.searchParams.get('code') || '');
            if (!u.hostname || !code) return null;
            return {
                host: u.hostname,
                port: Math.max(1, Math.min(65535, Math.floor(Number(u.port) || 8794))),
                pairingCode: code,
                altHosts: [],
                name: '',
            };
        }
    } catch {
        return null;
    }
    return null;
}

export function mergeRecordsByUpdatedAt(localList = [], remoteList = []) {
    const map = new Map();
    for (const item of [...localList, ...remoteList]) {
        if (!item?.id) continue;
        const prev = map.get(item.id);
        if (!prev || (Number(item.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) {
            map.set(item.id, item);
        }
    }
    return Array.from(map.values());
}

// ─── Pure-JS SHA-256 (FIPS 180-4) — matches Node crypto.createHash('sha256') ───
// Needed because Android WebViews on http/file origins can omit crypto.subtle.
const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256HexBytes(bytes) {
    const len = bytes.length;
    const bitLen = len * 8;
    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(bytes);
    padded[len] = 0x80;
    const view = new DataView(padded.buffer);
    const highBits = Math.floor(bitLen / 0x100000000);
    const lowBits = bitLen >>> 0;
    view.setUint32(paddedLen - 8, highBits, false);
    view.setUint32(paddedLen - 4, lowBits, false);

    let h0 = 0x6a09e667; let h1 = 0xbb67ae85; let h2 = 0x3c6ef372; let h3 = 0xa54ff53a;
    let h4 = 0x510e527f; let h5 = 0x9b05688c; let h6 = 0x1f83d9ab; let h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let off = 0; off < paddedLen; off += 64) {
        for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4, false);
        for (let i = 16; i < 64; i += 1) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let a = h0; let b = h1; let c = h2; let d = h3;
        let e = h4; let f = h5; let g = h6; let h = h7;
        for (let i = 0; i < 64; i += 1) {
            const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
            const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
}

function base64ToBytes(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    if (!clean) return new Uint8Array(0);
    if (typeof atob === 'function') {
        const bin = atob(clean);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
        return out;
    }
    if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    return new Uint8Array(0);
}

export function isValidMediaId(id) {
    return MEDIA_ID_RE.test(String(id || '').trim());
}

export function parseDataUrlToBase64(dataUrl) {
    const raw = String(dataUrl || '').trim();
    const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
    if (!match) return null;
    const extRaw = match[1].toLowerCase();
    const ext = extRaw === 'jpeg' ? 'jpg' : extRaw;
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    const base64 = match[2].replace(/\s+/g, '');
    return { mime, ext, base64 };
}

export async function computeMediaIdFromDataUrl(dataUrl) {
    const parsed = parseDataUrlToBase64(dataUrl);
    if (!parsed || !parsed.base64) return '';
    const bytes = base64ToBytes(parsed.base64);
    if (!bytes.length) return '';
    if (globalThis.crypto?.subtle?.digest) {
        try {
            const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
            const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
            return `${hex.slice(0, 32)}.${parsed.ext}`;
        } catch { /* fall through to pure JS */ }
    }
    return `${sha256HexBytes(bytes).slice(0, 32)}.${parsed.ext}`;
}

export function computeMediaIdFromDataUrlSync(dataUrl) {
    const parsed = parseDataUrlToBase64(dataUrl);
    if (!parsed || !parsed.base64) return '';
    const bytes = base64ToBytes(parsed.base64);
    if (!bytes.length) return '';
    return `${sha256HexBytes(bytes).slice(0, 32)}.${parsed.ext}`;
}

// ─── Stable Hash & Safe Helpers ───
function safeTs(val) {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function canonicalize(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(canonicalize);
    const out = {};
    for (const key of Object.keys(value).sort()) {
        if (value[key] === undefined) continue;
        out[key] = canonicalize(value[key]);
    }
    return out;
}

export function stableHashJson(value) {
    const str = JSON.stringify(canonicalize(value ?? null));
    let hash = 0xcbf29ce484222325n;
    const prime = 0x100000001b3n;
    const mask = 0xffffffffffffffffn;
    for (let i = 0; i < str.length; i += 1) {
        hash ^= BigInt(str.charCodeAt(i));
        hash = (hash * prime) & mask;
    }
    return hash.toString(16).padStart(16, '0');
}

export function normalizeFactKey(text) {
    return String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function dedupeStrings(items) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(items) ? items : []) {
        const s = String(raw ?? '').trim();
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
    }
    return out;
}

function mergePhotoObjects(a, b) {
    if (!a && !b) return undefined;
    if (!a) return { ...b };
    if (!b) return { ...a };
    const pa = PHOTO_STATUS_PRIORITY[a.status] || 0;
    const pb = PHOTO_STATUS_PRIORITY[b.status] || 0;
    const winner = pb >= pa ? b : a;
    const loser = winner === b ? a : b;
    const merged = { ...loser, ...winner };
    if (!merged.mediaId && loser.mediaId) merged.mediaId = loser.mediaId;
    if (!merged.summaryTags && loser.summaryTags) merged.summaryTags = loser.summaryTags;
    if (!merged.prompt && loser.prompt) merged.prompt = loser.prompt;
    if (!merged.hint && loser.hint) merged.hint = loser.hint;
    return merged;
}

function mergeOobTrace(a, b) {
    const listA = Array.isArray(a) ? a : [];
    const listB = Array.isArray(b) ? b : [];
    if (!listA.length && !listB.length) return [];
    const seen = new Set();
    const out = [];
    for (const item of [...listA, ...listB]) {
        if (!item || typeof item !== 'object') continue;
        const key = `${item.kind || ''}|${item.ok ? 1 : 0}|${String(item.reply || item.error || '').slice(0, 80)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
    }
    return out;
}

function normalizeMemoryTextList(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
        if (typeof item === 'string') {
            const s = item.trim();
            if (s) out.push(s);
        } else if (item && typeof item === 'object') {
            const txt = String(item.text || item.fact || '').trim();
            if (!txt) continue;
            const src = String(item.source || 'memory').toUpperCase();
            const loc = item.location ? ` (${item.location})` : '';
            out.push(`[${src}]${loc} ${txt}`.trim());
        }
    }
    return dedupeStrings(out);
}

// ─── Cross-Schema Converters (Den ⇄ Canonical Wire ⇄ GachaChat) ───
export function normalizeMessageForSync(msg) {
    if (!msg || typeof msg !== 'object' || !msg.id) return null;
    const rawRole = String(msg.role || 'assistant').toLowerCase();
    const role = rawRole === 'user' ? 'user' : (rawRole === 'system' ? 'system' : 'assistant');
    const text = String(msg.text ?? msg.content ?? '');
    const ts = safeTs(msg.ts ?? msg.timestamp ?? msg.createdAt);
    const pr = msg.photoRequest && typeof msg.photoRequest === 'object' ? { ...msg.photoRequest } : null;
    const mediaIdRaw = String(msg.mediaId || pr?.mediaId || '').trim();
    const mediaId = isValidMediaId(mediaIdRaw) ? mediaIdRaw : '';
    const photoStatus = pr?.status || msg.photoStatus || (mediaId ? 'done' : undefined);
    const photoRequest = (pr || photoStatus || mediaId)
        ? {
            ...(pr || {}),
            ...(photoStatus ? { status: photoStatus } : {}),
            ...(mediaId ? { mediaId } : {}),
            ...(msg.generatedImagePrompt && !pr?.prompt ? { prompt: String(msg.generatedImagePrompt) } : {}),
            ...(msg.photoHint && !pr?.hint ? { hint: String(msg.photoHint) } : {}),
        }
        : undefined;
    const swipes = Array.isArray(msg.swipes) && msg.swipes.length > 0
        ? dedupeStrings(msg.swipes.map((s) => String(s ?? '')))
        : (text ? [text] : []);
    const swipeIndex = typeof msg.swipeIndex === 'number' && msg.swipeIndex >= 0 && msg.swipeIndex < swipes.length
        ? msg.swipeIndex
        : (swipes.includes(text) ? swipes.indexOf(text) : Math.max(0, swipes.length - 1));
    const recalled = normalizeMemoryTextList(msg.recalledMemories || msg.injectedMemories);
    const loggedMemoryRaw = msg.loggedMemory ?? msg.memoryLogged ?? '';
    const loggedMemoryStr = (loggedMemoryRaw && typeof loggedMemoryRaw === 'object')
        ? `( ${loggedMemoryRaw.charName || 'Companion'}${loggedMemoryRaw.location ? ` • ${loggedMemoryRaw.location}` : ''} )\n»${loggedMemoryRaw.text || loggedMemoryRaw.fact || ''}«`
        : String(loggedMemoryRaw || '');

    return {
        id: String(msg.id),
        role,
        text,
        ts,
        ...(mediaId ? { mediaId } : {}),
        ...(photoRequest ? { photoRequest } : {}),
        ...(msg.generatedImagePrompt || pr?.prompt ? { generatedImagePrompt: String(msg.generatedImagePrompt || pr?.prompt) } : {}),
        ...(msg.photoHint || pr?.hint ? { photoHint: String(msg.photoHint || pr?.hint) } : {}),
        ...(swipes.length > 1 ? { swipes, swipeIndex } : {}),
        ...(msg.reasoning ? { reasoning: String(msg.reasoning) } : {}),
        ...(msg.mood ? { mood: String(msg.mood) } : {}),
        ...(msg.speakerId ? { speakerId: String(msg.speakerId) } : {}),
        ...(msg.speakerName ? { speakerName: String(msg.speakerName) } : {}),
        ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
        ...(Array.isArray(msg.oobTrace) && msg.oobTrace.length > 0 ? { oobTrace: msg.oobTrace } : {}),
        ...(recalled.length > 0 ? { recalledMemories: recalled } : {}),
        ...(loggedMemoryStr ? { loggedMemory: loggedMemoryStr } : {}),
        ...(msg.soulUpdate ? { soulUpdate: msg.soulUpdate } : {}),
    };
}

export function canonicalMessageToGacha(msg, resolveMediaUrl = null) {
    const c = normalizeMessageForSync(msg);
    if (!c) return null;
    const resolvedUrl = c.mediaId && typeof resolveMediaUrl === 'function' ? (resolveMediaUrl(c.mediaId) || '') : '';
    const status = c.photoRequest?.status || (resolvedUrl ? 'done' : undefined);
    return {
        id: c.id,
        role: c.role === 'user' ? 'user' : (c.role === 'system' ? 'system' : 'assistant'),
        content: c.text,
        timestamp: c.ts || Date.now(),
        ...(c.speakerId ? { speakerId: c.speakerId } : {}),
        ...(c.speakerName ? { speakerName: c.speakerName } : {}),
        ...(c.replyTo ? { replyTo: c.replyTo } : {}),
        ...(c.mood ? { mood: c.mood } : {}),
        ...(c.reasoning ? { reasoning: c.reasoning } : {}),
        ...(c.mediaId ? { mediaId: c.mediaId } : {}),
        ...(resolvedUrl ? { imageDataUrl: resolvedUrl } : {}),
        ...(status ? { photoStatus: status } : {}),
        ...(c.generatedImagePrompt ? { generatedImagePrompt: c.generatedImagePrompt } : {}),
        ...(c.photoHint ? { photoHint: c.photoHint } : {}),
        ...(c.swipes ? { swipes: c.swipes, swipeIndex: c.swipeIndex ?? 0 } : {}),
        ...(c.oobTrace ? { oobTrace: c.oobTrace } : {}),
        ...(c.recalledMemories ? { injectedMemories: c.recalledMemories } : {}),
        ...(c.loggedMemory ? { memoryLogged: c.loggedMemory } : {}),
        ...(c.soulUpdate ? { soulUpdate: c.soulUpdate } : {}),
    };
}

export function canonicalMessageToDen(msg) {
    const c = normalizeMessageForSync(msg);
    if (!c) return null;
    return {
        id: c.id,
        role: c.role === 'user' ? 'user' : (c.role === 'system' ? 'system' : 'mika'),
        text: c.text,
        ts: c.ts || Date.now(),
        ...(c.mediaId ? { mediaId: c.mediaId } : {}),
        ...(c.photoRequest ? { photoRequest: c.photoRequest } : {}),
        ...(c.swipes ? { swipes: c.swipes, swipeIndex: c.swipeIndex ?? 0 } : {}),
        ...(c.reasoning ? { reasoning: c.reasoning } : {}),
        ...(c.mood ? { mood: c.mood } : {}),
        ...(c.speakerId ? { speakerId: c.speakerId } : {}),
        ...(c.speakerName ? { speakerName: c.speakerName } : {}),
        ...(c.replyTo ? { replyTo: c.replyTo } : {}),
        ...(c.oobTrace ? { oobTrace: c.oobTrace } : {}),
        ...(c.recalledMemories ? { recalledMemories: c.recalledMemories } : {}),
        ...(c.loggedMemory ? { loggedMemory: c.loggedMemory } : {}),
        ...(c.soulUpdate ? { soulUpdate: c.soulUpdate } : {}),
    };
}

// ─── Non-Destructive Merge Rules (Zero Overwrite, Zero Delete) ───
export function mergeSingleMessageNonDestructive(localMsg, remoteMsg) {
    const a = normalizeMessageForSync(localMsg);
    const b = normalizeMessageForSync(remoteMsg);
    if (!a) return b;
    if (!b) return a;
    const base = b.ts >= a.ts ? { ...a, ...b } : { ...b, ...a };
    const other = b.ts >= a.ts ? a : b;

    // Preserve divergent text via swipes so zero prose is ever lost
    const textA = String(a.text || '');
    const textB = String(b.text || '');
    const activeText = (textB && (!textA || (b.ts >= a.ts && textB.length >= textA.length) || (textB.length > textA.length && !textA.includes(textB))))
        ? textB
        : (textA || textB);
    base.text = activeText;

    const swipesUnion = dedupeStrings([
        ...(Array.isArray(a.swipes) ? a.swipes : (textA ? [textA] : [])),
        ...(Array.isArray(b.swipes) ? b.swipes : (textB ? [textB] : [])),
    ]);
    if (swipesUnion.length > 1) {
        base.swipes = swipesUnion;
        base.swipeIndex = swipesUnion.includes(activeText) ? swipesUnion.indexOf(activeText) : swipesUnion.length - 1;
    }

    const mergedPhoto = mergePhotoObjects(a.photoRequest, b.photoRequest);
    if (mergedPhoto) base.photoRequest = mergedPhoto;
    const mediaId = mergedPhoto?.mediaId || a.mediaId || b.mediaId || '';
    if (mediaId) base.mediaId = mediaId;
    if (!base.generatedImagePrompt && other.generatedImagePrompt) base.generatedImagePrompt = other.generatedImagePrompt;
    if (!base.photoHint && other.photoHint) base.photoHint = other.photoHint;
    if (!base.reasoning && other.reasoning) base.reasoning = other.reasoning;
    if (!base.mood && other.mood) base.mood = other.mood;
    if (!base.speakerId && other.speakerId) base.speakerId = other.speakerId;
    if (!base.speakerName && other.speakerName) base.speakerName = other.speakerName;
    if (!base.replyTo && other.replyTo) base.replyTo = other.replyTo;
    if (!base.loggedMemory && other.loggedMemory) base.loggedMemory = other.loggedMemory;
    if (!base.soulUpdate && other.soulUpdate) base.soulUpdate = other.soulUpdate;
    const oob = mergeOobTrace(a.oobTrace, b.oobTrace);
    if (oob.length > 0) base.oobTrace = oob;
    const recalled = dedupeStrings([...(a.recalledMemories || []), ...(b.recalledMemories || [])]);
    if (recalled.length > 0) base.recalledMemories = recalled;
    base.ts = Math.min(a.ts || Date.now(), b.ts || Date.now());
    return base;
}

export function mergeMessagesNonDestructive(localMsgs = [], remoteMsgs = []) {
    const map = new Map();
    const order = [];
    for (const raw of [...(Array.isArray(localMsgs) ? localMsgs : []), ...(Array.isArray(remoteMsgs) ? remoteMsgs : [])]) {
        const m = normalizeMessageForSync(raw);
        if (!m) continue;
        if (!map.has(m.id)) {
            map.set(m.id, m);
            order.push(m.id);
        } else {
            map.set(m.id, mergeSingleMessageNonDestructive(map.get(m.id), m));
        }
    }
    return order
        .map((id) => map.get(id))
        .sort((x, y) => {
            const diff = safeTs(x.ts) - safeTs(y.ts);
            if (diff !== 0) return diff;
            return String(x.id).localeCompare(String(y.id));
        });
}

export function mergeThreadsNonDestructive(localThread, remoteThread, { resolveMediaUrl = null } = {}) {
    if (!localThread && !remoteThread) return null;
    if (!localThread) {
        return {
            ...remoteThread,
            messages: mergeMessagesNonDestructive([], remoteThread.messages || []).map((m) => canonicalMessageToGacha(m, resolveMediaUrl)).filter(Boolean),
        };
    }
    if (!remoteThread) {
        return {
            ...localThread,
            messages: mergeMessagesNonDestructive(localThread.messages || [], []).map((m) => canonicalMessageToGacha(m, resolveMediaUrl)).filter(Boolean),
        };
    }
    const newer = safeTs(remoteThread.updatedAt) >= safeTs(localThread.updatedAt) ? remoteThread : localThread;
    const older = newer === remoteThread ? localThread : remoteThread;
    const mergedMsgs = mergeMessagesNonDestructive(localThread.messages || [], remoteThread.messages || [])
        .map((m) => {
            const existingLocal = (localThread.messages || []).find((x) => x && x.id === m.id);
            const g = canonicalMessageToGacha(m, (id) => (typeof resolveMediaUrl === 'function' ? resolveMediaUrl(id) : '') || existingLocal?.imageDataUrl || '');
            if (g && !g.imageDataUrl && existingLocal?.imageDataUrl) g.imageDataUrl = existingLocal.imageDataUrl;
            return g;
        })
        .filter(Boolean);

    const bmMap = new Map();
    for (const bm of [...(localThread.bookmarks || []), ...(remoteThread.bookmarks || [])]) {
        if (bm && bm.id) bmMap.set(bm.id, bm);
    }

    const bestSummary = String(newer.summary || '').length >= String(older.summary || '').length
        ? (newer.summary || older.summary || '')
        : (older.summary || '');

    return {
        ...older,
        ...newer,
        id: localThread.id || remoteThread.id,
        characterId: localThread.characterId || remoteThread.characterId || 'mika',
        title: (newer.title && newer.title !== 'Den Session' && newer.title !== 'Chat') ? newer.title : (older.title || newer.title || 'Chat'),
        summary: bestSummary,
        anchoredStart: Math.max(Number(localThread.anchoredStart ?? localThread.sessionStartIndex) || 0, Number(remoteThread.anchoredStart ?? remoteThread.sessionStartIndex) || 0),
        sessionStartIndex: Math.max(Number(localThread.sessionStartIndex ?? localThread.anchoredStart) || 0, Number(remoteThread.sessionStartIndex ?? remoteThread.anchoredStart) || 0),
        summaryUpToIndex: Math.max(Number(localThread.summaryUpToIndex) || 0, Number(remoteThread.summaryUpToIndex) || 0),
        scenario: newer.scenario || older.scenario || '',
        authorsNote: newer.authorsNote || older.authorsNote || '',
        heat: newer.heat || older.heat || '',
        ...(bmMap.size > 0 ? { bookmarks: [...bmMap.values()] } : {}),
        createdAt: Math.min(safeTs(localThread.createdAt) || Date.now(), safeTs(remoteThread.createdAt) || Date.now()),
        updatedAt: Math.max(safeTs(localThread.updatedAt), safeTs(remoteThread.updatedAt)),
        messages: mergedMsgs,
    };
}

export function mergeGroupsNonDestructive(localGroup, remoteGroup, { resolveMediaUrl = null } = {}) {
    if (!localGroup && !remoteGroup) return null;
    if (!localGroup) {
        return {
            ...remoteGroup,
            participantIds: dedupeStrings(remoteGroup.participantIds || []),
            messages: mergeMessagesNonDestructive([], remoteGroup.messages || []).map((m) => canonicalMessageToGacha(m, resolveMediaUrl)).filter(Boolean),
        };
    }
    if (!remoteGroup) {
        return {
            ...localGroup,
            participantIds: dedupeStrings(localGroup.participantIds || []),
            messages: mergeMessagesNonDestructive(localGroup.messages || [], []).map((m) => canonicalMessageToGacha(m, resolveMediaUrl)).filter(Boolean),
        };
    }
    const newer = safeTs(remoteGroup.updatedAt) >= safeTs(localGroup.updatedAt) ? remoteGroup : localGroup;
    const older = newer === remoteGroup ? localGroup : remoteGroup;
    const mergedMsgs = mergeMessagesNonDestructive(localGroup.messages || [], remoteGroup.messages || [])
        .map((m) => {
            const existingLocal = (localGroup.messages || []).find((x) => x && x.id === m.id);
            const g = canonicalMessageToGacha(m, (id) => (typeof resolveMediaUrl === 'function' ? resolveMediaUrl(id) : '') || existingLocal?.imageDataUrl || '');
            if (g && !g.imageDataUrl && existingLocal?.imageDataUrl) g.imageDataUrl = existingLocal.imageDataUrl;
            return g;
        })
        .filter(Boolean);
    return {
        ...older,
        ...newer,
        id: localGroup.id || remoteGroup.id,
        name: newer.name || older.name || 'Group Chat',
        scenario: newer.scenario || older.scenario || '',
        favorite: Boolean(localGroup.favorite || remoteGroup.favorite),
        participantIds: dedupeStrings([...(localGroup.participantIds || []), ...(remoteGroup.participantIds || [])]),
        updatedAt: Math.max(safeTs(localGroup.updatedAt), safeTs(remoteGroup.updatedAt)),
        messages: mergedMsgs,
    };
}

export function mergeCharactersNonDestructive(localChar, remoteChar) {
    if (!localChar) return remoteChar ? { ...remoteChar } : null;
    if (!remoteChar) return { ...localChar };
    const isMika = localChar.id === 'mika' || remoteChar.id === 'mika' || localChar.builtin || remoteChar.builtin;
    const newer = safeTs(remoteChar.updatedAt) >= safeTs(localChar.updatedAt) ? remoteChar : localChar;
    const older = newer === remoteChar ? localChar : remoteChar;
    const lLocTs = safeTs(localChar.liveLocation?.updatedAt ?? localChar.liveLocation?.timestamp);
    const rLocTs = safeTs(remoteChar.liveLocation?.updatedAt ?? remoteChar.liveLocation?.timestamp);
    const liveLocation = (rLocTs > lLocTs ? remoteChar.liveLocation : localChar.liveLocation) || newer.liveLocation || older.liveLocation || null;
    return {
        ...older,
        ...newer,
        id: isMika ? 'mika' : (localChar.id || remoteChar.id),
        builtin: Boolean(isMika || localChar.builtin || remoteChar.builtin),
        name: newer.name || older.name || (isMika ? 'Mika' : 'Character'),
        description: newer.description || older.description || '',
        personality: newer.personality || older.personality || '',
        scenario: newer.scenario || older.scenario || '',
        first_mes: newer.first_mes || older.first_mes || '',
        system_prompt: newer.system_prompt || older.system_prompt || '',
        post_history_instructions: newer.post_history_instructions || older.post_history_instructions || '',
        subtitle: newer.subtitle || older.subtitle || '',
        coreAppearance: newer.coreAppearance || older.coreAppearance || '',
        avatarDataUrl: newer.avatarDataUrl || older.avatarDataUrl || '',
        favorite: Boolean(localChar.favorite || remoteChar.favorite),
        alternate_greetings: dedupeStrings([...(localChar.alternate_greetings || []), ...(remoteChar.alternate_greetings || [])]),
        tags: dedupeStrings([...(localChar.tags || []), ...(remoteChar.tags || [])]),
        defaultOutfits: dedupeStrings([...(localChar.defaultOutfits || []), ...(remoteChar.defaultOutfits || [])]),
        growthTraits: dedupeStrings([...(localChar.growthTraits || []), ...(remoteChar.growthTraits || [])]).slice(-6),
        bond: (localChar.bond || remoteChar.bond) ? { ...(older.bond || {}), ...(newer.bond || {}) } : undefined,
        meowRoutine: newer.meowRoutine || older.meowRoutine || null,
        meowClosetOverride: newer.meowClosetOverride || older.meowClosetOverride || '',
        liveLocation,
        updatedAt: Math.max(safeTs(localChar.updatedAt), safeTs(remoteChar.updatedAt)),
    };
}

function extractMemoryEntries(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object' && Array.isArray(raw.entries)) return raw.entries;
    return [];
}

export function mergeMemoriesNonDestructive(localMem, remoteMem) {
    const byId = new Map();
    const byFact = new Map();
    const out = [];
    const all = [...extractMemoryEntries(localMem), ...extractMemoryEntries(remoteMem)];
    for (const raw of all) {
        if (!raw || typeof raw !== 'object') continue;
        const text = String(raw.fact ?? raw.text ?? '').trim();
        if (!text) continue;
        const key = normalizeFactKey(text);
        const ts = safeTs(raw.ts ?? raw.timestamp ?? raw.createdAt);
        const prev = (raw.id && byId.get(raw.id)) || byFact.get(key);
        if (!prev) {
            const copy = {
                ...raw,
                id: String(raw.id || `mem_${stableHashJson(key).slice(0, 12)}`),
                text,
                fact: text,
                keywords: dedupeStrings(raw.keywords || []),
                pinned: Boolean(raw.pinned),
                importance: Math.max(1, Number(raw.importance) || 3),
                ts,
                timestamp: ts || Date.now(),
            };
            byId.set(copy.id, copy);
            byFact.set(key, copy);
            out.push(copy);
        } else {
            const bestText = text.length >= String(prev.fact || prev.text || '').length ? text : (prev.fact || prev.text);
            const bestKey = normalizeFactKey(bestText);
            const merged = {
                ...prev,
                ...raw,
                id: prev.id || raw.id,
                text: bestText,
                fact: bestText,
                pinned: Boolean(prev.pinned || raw.pinned),
                importance: Math.max(Number(prev.importance) || 1, Number(raw.importance) || 1),
                keywords: dedupeStrings([...(prev.keywords || []), ...(raw.keywords || [])]),
                ts: Math.min(safeTs(prev.ts) || ts, ts || safeTs(prev.ts)),
                timestamp: Math.max(safeTs(prev.timestamp ?? prev.ts), ts),
                lastRecalledAt: Math.max(safeTs(prev.lastRecalledAt), safeTs(raw.lastRecalledAt)),
            };
            Object.assign(prev, merged);
            byId.set(prev.id, prev);
            byFact.set(key, prev);
            byFact.set(bestKey, prev);
        }
    }
    return out.sort((a, b) => safeTs(b.timestamp ?? b.ts) - safeTs(a.timestamp ?? a.ts));
}

export function toDenMemoriesDoc(list) {
    return {
        v: 1,
        entries: extractMemoryEntries(list).map((m) => ({
            ...m,
            fact: String(m.fact ?? m.text ?? '').trim(),
            ts: safeTs(m.ts ?? m.timestamp ?? m.createdAt) || Date.now(),
        })),
    };
}

export function toGachaMemoriesList(list) {
    return extractMemoryEntries(list).map((m) => {
        const text = String(m.text ?? m.fact ?? '').trim();
        const ts = safeTs(m.timestamp ?? m.ts ?? m.createdAt) || Date.now();
        return { ...m, text, fact: text, timestamp: ts, createdAt: safeTs(m.createdAt) || ts };
    });
}

function extractLoreEntries(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object' && Array.isArray(raw.entries)) return raw.entries;
    return [];
}

export function mergeLorebooksNonDestructive(localLore, remoteLore) {
    const byId = new Map();
    const byNameKey = new Map();
    const out = [];
    for (const raw of [...extractLoreEntries(localLore), ...extractLoreEntries(remoteLore)]) {
        if (!raw || typeof raw !== 'object') continue;
        const content = String(raw.content || '').trim();
        const name = String(raw.name || '').trim();
        if (!content && !name) continue;
        const fallbackKey = `${normalizeFactKey(name)}::${normalizeFactKey(content).slice(0, 80)}`;
        const prev = (raw.id && byId.get(raw.id)) || byNameKey.get(fallbackKey);
        if (!prev) {
            const copy = {
                ...raw,
                id: String(raw.id || `lore_${stableHashJson(fallbackKey).slice(0, 12)}`),
                name: name || (Array.isArray(raw.keys) && raw.keys[0]) || 'Lore Entry',
                keys: dedupeStrings(raw.keys || []),
                content,
                enabled: raw.enabled !== false,
                constant: Boolean(raw.constant),
            };
            byId.set(copy.id, copy);
            byNameKey.set(fallbackKey, copy);
            out.push(copy);
        } else {
            const preferNew = content.length >= String(prev.content || '').length;
            const merged = {
                ...(preferNew ? prev : raw),
                ...(preferNew ? raw : prev),
                id: prev.id || raw.id,
                name: preferNew ? (name || prev.name) : (prev.name || name),
                content: preferNew ? content : prev.content,
                keys: dedupeStrings([...(prev.keys || []), ...(raw.keys || [])]),
                enabled: Boolean(prev.enabled !== false || raw.enabled !== false),
                constant: Boolean(prev.constant || raw.constant),
            };
            Object.assign(prev, merged);
            byId.set(prev.id, prev);
            byNameKey.set(fallbackKey, prev);
        }
    }
    return out;
}

function normalizeJournalToDoc(raw) {
    if (!raw) return { heart_page: null, blinks: [], timeline: [] };
    if (Array.isArray(raw)) {
        return {
            heart_page: null,
            blinks: [],
            timeline: raw
                .filter((e) => e && typeof e === 'object')
                .map((e, i) => ({
                    uid: String(e.uid || e.id || `jrnl_${i}`),
                    content: String(e.content ?? e.text ?? '').trim(),
                    tags: String(e.tags || e.title || ''),
                    date: String(e.date || ''),
                    reason: String(e.reason || ''),
                    ts: safeTs(e.ts ?? e.createdAt ?? e.timestamp),
                }))
                .filter((e) => e.content),
        };
    }
    if (typeof raw === 'object') {
        return {
            heart_page: raw.heart_page || null,
            blinks: Array.isArray(raw.blinks) ? raw.blinks : [],
            timeline: Array.isArray(raw.timeline) ? raw.timeline : [],
            ...(Array.isArray(raw.recycle_bin) ? { recycle_bin: raw.recycle_bin } : {}),
        };
    }
    return { heart_page: null, blinks: [], timeline: [] };
}

export function mergeJournalsNonDestructive(localJournal, remoteJournal) {
    const lDoc = normalizeJournalToDoc(localJournal);
    const rDoc = normalizeJournalToDoc(remoteJournal);
    const byUid = new Map();
    const byContent = new Map();
    const timeline = [];
    for (const raw of [...lDoc.timeline, ...rDoc.timeline]) {
        if (!raw || typeof raw !== 'object') continue;
        const content = String(raw.content ?? raw.text ?? '').trim();
        if (!content) continue;
        const uid = String(raw.uid || raw.id || '').trim();
        const cKey = normalizeFactKey(content);
        const prev = (uid && byUid.get(uid)) || byContent.get(cKey);
        if (!prev) {
            const copy = {
                ...raw,
                ...(uid ? { uid } : {}),
                content,
            };
            if (uid) byUid.set(uid, copy);
            byContent.set(cKey, copy);
            timeline.push(copy);
        } else {
            if (content.length > String(prev.content || '').length) prev.content = content;
            if (!prev.tags && raw.tags) prev.tags = raw.tags;
            if (!prev.date && raw.date) prev.date = raw.date;
            if (!prev.reason && raw.reason) prev.reason = raw.reason;
            if (!prev.ts && raw.ts) prev.ts = raw.ts;
            if (!prev.uid && uid) {
                prev.uid = uid;
                byUid.set(uid, prev);
            }
        }
    }

    const blinkSeen = new Set();
    const blinks = [];
    for (const b of [...lDoc.blinks, ...rDoc.blinks]) {
        if (!b || typeof b !== 'object') continue;
        const content = String(b.content ?? b.text ?? '').trim();
        if (!content) continue;
        const key = String(b.uid || b.id || normalizeFactKey(content));
        if (blinkSeen.has(key)) continue;
        blinkSeen.add(key);
        blinks.push({ ...b, content });
    }

    return {
        heart_page: lDoc.heart_page?.content ? lDoc.heart_page : (rDoc.heart_page || lDoc.heart_page || null),
        blinks,
        timeline,
        ...(Array.isArray(lDoc.recycle_bin) ? { recycle_bin: lDoc.recycle_bin } : {}),
    };
}

export function toGachaJournalList(journalDoc) {
    const doc = normalizeJournalToDoc(journalDoc);
    return doc.timeline.map((e, i) => ({
        id: String(e.uid || e.id || `jrnl_${i}`),
        title: String(e.date || e.tags || `Entry ${i + 1}`),
        text: String(e.content ?? e.text ?? ''),
        tags: String(e.tags || ''),
        reason: String(e.reason || ''),
        createdAt: safeTs(e.ts ?? e.createdAt) || Date.now(),
    }));
}

export function mergeSoulFilesNonDestructive(localFiles = [], remoteFiles = []) {
    const map = new Map();
    const order = [];
    for (const item of [...(Array.isArray(localFiles) ? localFiles : []), ...(Array.isArray(remoteFiles) ? remoteFiles : [])]) {
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || '').trim();
        const content = String(item.content || '');
        if (!name || !content.trim()) continue;
        if (!map.has(name)) {
            map.set(name, { name, content });
            order.push(name);
        } else {
            const prev = map.get(name);
            if (content.length >= prev.content.length) {
                map.set(name, { name, content });
            }
        }
    }
    return order.map((name) => map.get(name));
}

// ─── Full Sync Manifest v2 & Strictly Additive Diff ───
export function buildFullSyncManifest({
    deviceId = '',
    threads = [],
    groups = [],
    characters = [],
    memoriesByChar = {},
    lorebookByChar = {},
    journalByChar = {},
    soulFilesByChar = {},
    mediaIds = [],
    nowMs = Date.now(),
} = {}) {
    const threadMap = {};
    for (const t of Array.isArray(threads) ? threads : []) {
        if (!t?.id) continue;
        const msgs = (Array.isArray(t.messages) ? t.messages : []).map(normalizeMessageForSync).filter(Boolean);
        threadMap[t.id] = {
            updatedAt: safeTs(t.updatedAt),
            messageCount: msgs.length,
            hash: stableHashJson({
                id: t.id,
                characterId: t.characterId || 'mika',
                title: t.title || '',
                summary: t.summary || '',
                scenario: t.scenario || '',
                msgs: msgs.map((m) => [m.id, m.text, m.mediaId || '', m.photoRequest?.status || '', m.swipes?.length || 1]),
            }),
        };
    }

    const groupMap = {};
    for (const g of Array.isArray(groups) ? groups : []) {
        if (!g?.id) continue;
        const msgs = (Array.isArray(g.messages) ? g.messages : []).map(normalizeMessageForSync).filter(Boolean);
        groupMap[g.id] = {
            updatedAt: safeTs(g.updatedAt),
            messageCount: msgs.length,
            hash: stableHashJson({
                id: g.id,
                name: g.name || '',
                scenario: g.scenario || '',
                participants: dedupeStrings(g.participantIds || []).sort(),
                msgs: msgs.map((m) => [m.id, m.text, m.mediaId || '', m.photoRequest?.status || '']),
            }),
        };
    }

    const charMap = {};
    for (const c of Array.isArray(characters) ? characters : []) {
        if (!c?.id) continue;
        charMap[c.id] = {
            updatedAt: safeTs(c.updatedAt),
            hash: stableHashJson({
                id: c.id,
                name: c.name || '',
                subtitle: c.subtitle || '',
                description: c.description || '',
                coreAppearance: c.coreAppearance || '',
                hasAvatar: Boolean(c.avatarDataUrl),
                avatarLen: String(c.avatarDataUrl || '').length,
                meowClosetOverride: c.meowClosetOverride || '',
                liveLocation: c.liveLocation?.place || '',
                hasRoutine: Boolean(c.meowRoutine),
                updatedAt: safeTs(c.updatedAt),
            }),
        };
    }

    const memMap = {};
    if (memoriesByChar && typeof memoriesByChar === 'object') {
        for (const [cid, raw] of Object.entries(memoriesByChar)) {
            const entries = extractMemoryEntries(raw);
            memMap[cid] = {
                count: entries.length,
                hash: stableHashJson(entries.map((e) => [e.id || '', normalizeFactKey(e.fact ?? e.text ?? ''), Boolean(e.pinned)]).sort()),
            };
        }
    }

    const loreMap = {};
    if (lorebookByChar && typeof lorebookByChar === 'object') {
        for (const [cid, raw] of Object.entries(lorebookByChar)) {
            const entries = extractLoreEntries(raw);
            loreMap[cid] = {
                count: entries.length,
                hash: stableHashJson(entries.map((e) => [e.id || '', e.name || '', String(e.content || '').length]).sort()),
            };
        }
    }

    const journalMap = {};
    if (journalByChar && typeof journalByChar === 'object') {
        for (const [cid, raw] of Object.entries(journalByChar)) {
            const doc = normalizeJournalToDoc(raw);
            journalMap[cid] = {
                count: doc.timeline.length,
                hash: stableHashJson({
                    hasHeart: Boolean(doc.heart_page?.content),
                    blinks: doc.blinks.length,
                    timeline: doc.timeline.map((e) => [String(e.uid || e.id || ''), String(e.content ?? e.text ?? '').length]).sort(),
                }),
            };
        }
    }

    const soulMap = {};
    if (soulFilesByChar && typeof soulFilesByChar === 'object') {
        for (const [cid, list] of Object.entries(soulFilesByChar)) {
            const files = Array.isArray(list) ? list : [];
            soulMap[cid] = {
                count: files.length,
                hash: stableHashJson(files.map((f) => [f.name || '', String(f.content || '').length]).sort()),
            };
        }
    }

    return {
        v: 2,
        deviceId: String(deviceId || ''),
        generatedAt: safeTs(nowMs) || Date.now(),
        threads: threadMap,
        groups: groupMap,
        characters: charMap,
        memories: memMap,
        lorebook: loreMap,
        journals: journalMap,
        soulFiles: soulMap,
        media: [...new Set((Array.isArray(mediaIds) ? mediaIds : []).filter(isValidMediaId))].sort(),
        tombstones: { threads: {}, characters: {} },
    };
}

function diffMapSymmetric(localMap = {}, remoteMap = {}, { requirePositiveCount = false } = {}) {
    const want = [];
    const push = [];
    for (const key of new Set([...Object.keys(localMap), ...Object.keys(remoteMap)])) {
        const l = localMap[key];
        const r = remoteMap[key];
        const lCount = requirePositiveCount ? (Number(l?.count) || 0) : 1;
        const rCount = requirePositiveCount ? (Number(r?.count) || 0) : 1;
        if (l && !r) {
            if (lCount > 0) push.push(key);
        } else if (!l && r) {
            if (rCount > 0) want.push(key);
        } else if (l && r && l.hash !== r.hash) {
            if (rCount > 0) want.push(key);
            if (lCount > 0) push.push(key);
        }
    }
    return { want: want.sort(), push: push.sort() };
}

export function diffFullSyncManifests(localManifest, remoteManifest) {
    const l = localManifest && typeof localManifest === 'object' ? localManifest : {};
    const r = remoteManifest && typeof remoteManifest === 'object' ? remoteManifest : {};
    const threads = diffMapSymmetric(l.threads, r.threads);
    const groups = diffMapSymmetric(l.groups, r.groups);
    const characters = diffMapSymmetric(l.characters, r.characters);
    const memories = diffMapSymmetric(l.memories, r.memories, { requirePositiveCount: true });
    const lorebook = diffMapSymmetric(l.lorebook, r.lorebook, { requirePositiveCount: true });
    const journals = diffMapSymmetric(l.journals, r.journals, { requirePositiveCount: true });
    const soulFiles = diffMapSymmetric(l.soulFiles, r.soulFiles, { requirePositiveCount: true });
    const lMedia = new Set(Array.isArray(l.media) ? l.media : []);
    const rMedia = new Set(Array.isArray(r.media) ? r.media : []);
    const wantMedia = [...rMedia].filter((id) => !lMedia.has(id) && isValidMediaId(id)).sort();
    const pushMedia = [...lMedia].filter((id) => !rMedia.has(id) && isValidMediaId(id)).sort();
    return {
        wantThreads: threads.want,
        pushThreads: threads.push,
        wantGroups: groups.want,
        pushGroups: groups.push,
        wantCharacters: characters.want,
        pushCharacters: characters.push,
        wantMemories: memories.want,
        pushMemories: memories.push,
        wantLorebooks: lorebook.want,
        pushLorebooks: lorebook.push,
        wantJournals: journals.want,
        pushJournals: journals.push,
        wantSoulFiles: soulFiles.want,
        pushSoulFiles: soulFiles.push,
        wantMedia,
        pushMedia,
        deleteLocalThreads: [],
        deleteLocalCharacters: [],
    };
}

export function chunkSyncDeltaPayload(payload = {}, maxBytes = MAX_SYNC_DELTA_BYTES) {
    const limit = Math.max(64 * 1024, Number(maxBytes) || MAX_SYNC_DELTA_BYTES);
    const chunks = [];
    let current = {};
    let currentSize = 32;

    const flush = () => {
        if (Object.keys(current).length > 0) {
            chunks.push(current);
            current = {};
            currentSize = 32;
        }
    };

    const addArrayField = (key, items) => {
        for (const item of Array.isArray(items) ? items : []) {
            const size = JSON.stringify(item).length + 4;
            if (currentSize + size > limit && Object.keys(current).length > 0) flush();
            if (!current[key]) current[key] = [];
            current[key].push(item);
            currentSize += size;
        }
    };

    const addMapField = (key, mapObj) => {
        if (!mapObj || typeof mapObj !== 'object') return;
        for (const [k, v] of Object.entries(mapObj)) {
            const size = k.length + JSON.stringify(v).length + 8;
            if (currentSize + size > limit && Object.keys(current).length > 0) flush();
            if (!current[key]) current[key] = {};
            current[key][k] = v;
            currentSize += size;
        }
    };

    addArrayField('characters', payload.characters);
    addArrayField('threads', payload.threads);
    addArrayField('groups', payload.groups);
    addMapField('memories', payload.memories);
    addMapField('lorebook', payload.lorebook);
    addMapField('journals', payload.journals);
    addMapField('soulFiles', payload.soulFiles);
    flush();
    return chunks;
}
