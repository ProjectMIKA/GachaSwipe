// ✨ UNIVERSAL 4-APP SOULSYNC v2 — Pure ESM Canonical Schema, Crypto & MQTT-WSS Transport ✨
// Works identically in: GachaSwipe · GachaSwipe-Web · GachaChat · VS Code Den.
//
// Invariants:
//   1. Non-destructive union merge: NEVER deletes or truncates memories, journals, or prose.
//   2. Opaque extension pass-through: `extensions.gachaswipe` (Sparks, Sync, VIP, P.A.W.S., tapes)
//      and `extensions.den` (Cline link, chibi config) survive every round-trip untouched.
//   3. Unified `SOUL-XXXX-XXXX` AES-256-GCM v2 crypto (150k PBKDF2-SHA256) with v1 read compat.
//   4. Zero-login retained MQTT-over-WSS transport works on HTTPS browsers (gachaswipe.com) too!

import {
    applySoulIdentityToWaifu,
    computeCanonicalCharacterId,
    extractSoulIdentityCards,
} from '../soulIdentityAdapter.js';
import {
    mergeMemoriesNonDestructive,
    mergeMessagesNonDestructive,
    mergeThreadsNonDestructive,
    normalizeFactKey,
} from './bridgeProtocol.js';
import { normalizeSoulSyncCode } from './cloudSoulSync.js';

export const SOUL_SYNC_V2_VERSION = 2;
export const SOUL_SYNC_PBKDF2_ITERS_V2 = 150_000;
export const DEFAULT_SOUL_MQTT_BROKERS = Object.freeze([
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
]);
export const SOUL_SYNC_MQTT_MAX_BYTES = 240_000;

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

function safeTs(val) {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

async function sha256Hex(str, cryptoImpl = null) {
    const c = cryptoImpl || globalThis.crypto;
    const enc = new TextEncoder().encode(String(str || ''));
    if (c?.subtle?.digest) {
        const digest = await c.subtle.digest('SHA-256', enc);
        return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // Lightweight deterministic fallback hash if WebCrypto digest unavailable
    let h = 0xcbf29ce484222325n;
    const mask = 0xffffffffffffffffn;
    for (let i = 0; i < enc.length; i += 1) {
        h ^= BigInt(enc[i]);
        h = (h * 0x100000001b3n) & mask;
    }
    return h.toString(16).padStart(16, '0').repeat(4).slice(0, 64);
}

async function deriveKey(code, saltBytes, iterations, cryptoImpl = null) {
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle) throw new Error('WebCrypto unavailable');
    const base = await c.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']);
    return c.subtle.deriveKey(
        { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
    );
}

/**
 * Encrypt a canonical SoulSync v2 envelope with AES-256-GCM (150k PBKDF2-SHA256).
 */
export async function encryptSoulEnvelopeV2(envelope, rawCode, cryptoImpl = null) {
    const code = normalizeSoulSyncCode(rawCode, { allowPassphrase: true });
    if (!code) throw new Error('Invalid SOUL sync code (expected SOUL-XXXX-XXXX).');
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle) throw new Error('WebCrypto unavailable');
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    c.getRandomValues(salt);
    c.getRandomValues(iv);
    const key = await deriveKey(code, salt, SOUL_SYNC_PBKDF2_ITERS_V2, c);
    const plain = new TextEncoder().encode(JSON.stringify(envelope));
    const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    return JSON.stringify({
        v: SOUL_SYNC_V2_VERSION,
        alg: 'AES-256-GCM',
        iter: SOUL_SYNC_PBKDF2_ITERS_V2,
        saltB64: bytesToBase64(salt),
        ivB64: bytesToBase64(iv),
        ctB64: bytesToBase64(ct),
    });
}

/**
 * Decrypt v2 OR v1 envelopes (reads BOTH GachaChat 100k {salt,iv,ct} AND Den 150k {saltB64,ivB64,ctB64}).
 */
export async function decryptSoulEnvelopeV2(rawEnvelope, rawCode, cryptoImpl = null) {
    const code = normalizeSoulSyncCode(rawCode, { allowPassphrase: true });
    if (!code) throw new Error('Invalid SOUL sync code.');
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle) throw new Error('WebCrypto unavailable');
    const env = typeof rawEnvelope === 'string' ? JSON.parse(rawEnvelope) : rawEnvelope;
    if (!env || typeof env !== 'object') throw new Error('Invalid encrypted soul envelope.');

    const saltB64 = env.saltB64 || env.salt || '';
    const ivB64 = env.ivB64 || env.iv || '';
    const ctB64 = env.ctB64 || env.ct || '';
    if (!saltB64 || !ivB64 || !ctB64) throw new Error('Encrypted soul envelope missing fields.');

    const iter = Number(env.iter) > 0
        ? Number(env.iter)
        : (env.saltB64 ? 150_000 : 100_000);
    const key = await deriveKey(code, base64ToBytes(saltB64), iter, c);
    const plainBuf = await c.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(ivB64) },
        key,
        base64ToBytes(ctB64),
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
}

export async function resolveSoulMqttTopic(rawCode, cryptoImpl = null) {
    const code = normalizeSoulSyncCode(rawCode, { allowPassphrase: true });
    if (!code) return null;
    const hex = await sha256Hex(`soul-sync-v2:${code}`, cryptoImpl);
    return `den-soul-sync/v2/${hex.slice(0, 24)}`;
}

/**
 * Convert any character/waifu + soul banks into a canonical SoulSync v2 character bundle.
 * Preserves FULL untruncated memories and opaque app-specific extensions untouched.
 */
export function buildCanonicalSoulCharacterRecord({
    character = {},
    memories = [],
    dimEchoes = [],
    castSparks = [],
    journal = [],
    lorebook = [],
    soulFiles = [],
    threads = null,
    appOrigin = 'gachachat',
    existingExtensions = {},
    gachaswipeExt = null,
    denExt = null,
} = {}) {
    const identity = extractSoulIdentityCards(character);
    const canonicalId = identity.canonicalId || computeCanonicalCharacterId(character);
    const extensions = { ...(existingExtensions && typeof existingExtensions === 'object' ? existingExtensions : {}) };

    if (gachaswipeExt && typeof gachaswipeExt === 'object') {
        extensions.gachaswipe = { ...(extensions.gachaswipe || {}), ...gachaswipeExt };
    } else if (appOrigin === 'gachaswipe' || appOrigin === 'gachaswipe-web') {
        const gsKeys = [
            'isSSR', 'sparkCost', 'syncScore', 'heat', 'vipSets', 'pawsStats',
            'affection', 'relationshipTier', 'archetype', 'tapes', 'pinnedChatBg',
            'customWall', 'swipeStats',
        ];
        const extracted = {};
        for (const k of gsKeys) {
            if (character[k] !== undefined) extracted[k] = character[k];
        }
        if (Object.keys(extracted).length > 0) {
            extensions.gachaswipe = { ...(extensions.gachaswipe || {}), ...extracted };
        }
    }

    if (denExt && typeof denExt === 'object') {
        extensions.den = { ...(extensions.den || {}), ...denExt };
    } else if (appOrigin === 'vscode-den' && character.builtin) {
        extensions.den = { ...(extensions.den || {}), builtin: true };
    }

    return {
        canonicalId,
        sourceId: String(character.id || canonicalId),
        appOrigin,
        updatedAt: Math.max(safeTs(character.updatedAt), Date.now()),
        identity: {
            ...identity,
            soulColor: character.soulColor || '#00FF41',
            soulAccent: character.soulAccent || '#FFD54F',
            favorite: Boolean(character.favorite),
            mood: character.mood || 'CALM',
            moodUpdatedAt: safeTs(character.moodUpdatedAt),
            avatarDataUrl: (typeof character.avatarDataUrl === 'string' && character.avatarDataUrl.length < 96_000)
                ? character.avatarDataUrl
                : '',
            meowRoutine: character.meowRoutine || null,
            meowClosetOverride: String(character.meowClosetOverride || ''),
            liveLocation: character.liveLocation || null,
            growthTraits: Array.isArray(character.growthTraits) ? character.growthTraits.slice(0, 6) : [],
            bond: character.bond && typeof character.bond === 'object' ? { ...character.bond } : null,
        },
        memories: (Array.isArray(memories) ? memories : []).map((m) => {
            if (typeof m === 'string') return { id: '', text: m, fact: m, pinned: false, importance: 3, ts: Date.now() };
            const full = String(m?.fact ?? m?.text ?? '');
            return { ...m, text: full, fact: full };
        }).filter((m) => m.fact.trim().length > 0),
        dimEchoes: Array.isArray(dimEchoes) ? dimEchoes : [],
        castSparks: Array.isArray(castSparks) ? castSparks : [],
        journal: Array.isArray(journal) ? journal : [],
        lorebook: Array.isArray(lorebook) ? lorebook : [],
        soulFiles: Array.isArray(soulFiles) ? soulFiles : [],
        ...(Array.isArray(threads) ? { threads } : {}),
        extensions,
    };
}

function mergeJournalUnion(localJ = [], remoteJ = []) {
    const byKey = new Map();
    const out = [];
    for (const entry of [...(Array.isArray(localJ) ? localJ : []), ...(Array.isArray(remoteJ) ? remoteJ : [])]) {
        if (!entry || typeof entry !== 'object') continue;
        const body = String(entry.text ?? entry.content ?? '').trim();
        if (!body) continue;
        const key = entry.id || normalizeFactKey(body);
        if (!byKey.has(key)) {
            const copy = { ...entry, text: body, content: body };
            byKey.set(key, copy);
            out.push(copy);
        }
    }
    return out.sort((a, b) => safeTs(b.timestamp ?? b.ts) - safeTs(a.timestamp ?? a.ts));
}

function mergeLoreUnion(localL = [], remoteL = []) {
    const byKey = new Map();
    for (const entry of [...(Array.isArray(localL) ? localL : []), ...(Array.isArray(remoteL) ? remoteL : [])]) {
        if (!entry || typeof entry !== 'object') continue;
        const content = String(entry.content || '').trim();
        if (!content) continue;
        const key = String(entry.id || `${(entry.keys || []).join(',')}|${normalizeFactKey(content).slice(0, 64)}`);
        const prev = byKey.get(key);
        if (!prev || safeTs(entry.updatedAt) >= safeTs(prev.updatedAt)) {
            byKey.set(key, { ...prev, ...entry, content });
        }
    }
    return [...byKey.values()];
}

function mergeDimEchoesUnion(localE = [], remoteE = []) {
    const byKey = new Map();
    for (const e of [...(Array.isArray(localE) ? localE : []), ...(Array.isArray(remoteE) ? remoteE : [])]) {
        if (!e || typeof e !== 'object') continue;
        const txt = String(e.text || '').trim();
        if (!txt) continue;
        const k = normalizeFactKey(txt);
        const prev = byKey.get(k);
        if (!prev) byKey.set(k, { ...e });
        else byKey.set(k, { ...prev, ...e, hits: Math.max(Number(prev.hits) || 1, Number(e.hits) || 1) });
    }
    return [...byKey.values()];
}

function mergeCastSparksUnion(localS = [], remoteS = []) {
    const byKey = new Map();
    for (const s of [...(Array.isArray(localS) ? localS : []), ...(Array.isArray(remoteS) ? remoteS : [])]) {
        if (!s || typeof s !== 'object') continue;
        const name = String(s.name || '').trim();
        if (!name) continue;
        const k = normalizeFactKey(name);
        const prev = byKey.get(k);
        if (!prev) byKey.set(k, { ...s });
        else {
            const facts = Array.from(new Set([...(Array.isArray(prev.facts) ? prev.facts : []), ...(Array.isArray(s.facts) ? s.facts : [])]));
            byKey.set(k, {
                ...prev,
                ...s,
                hits: Math.max(Number(prev.hits) || 1, Number(s.hits) || 1),
                facts: facts.slice(-8),
            });
        }
    }
    return [...byKey.values()].slice(-12);
}

/**
 * Non-destructive merge of two canonical SoulSync v2 character records.
 * Preserves ALL memories (zero truncation), journals, lore, dimEchoes, threads, and opaque extensions.
 */
export function mergeCanonicalSoulCharacter(localRec, remoteRec) {
    if (!localRec) return remoteRec ? { ...remoteRec } : null;
    if (!remoteRec) return { ...localRec };
    const newer = safeTs(remoteRec.updatedAt) >= safeTs(localRec.updatedAt) ? remoteRec : localRec;
    const older = newer === remoteRec ? localRec : remoteRec;
    const locA = safeTs(localRec.identity?.liveLocation?.updatedAt ?? localRec.identity?.liveLocation?.timestamp);
    const locB = safeTs(remoteRec.identity?.liveLocation?.updatedAt ?? remoteRec.identity?.liveLocation?.timestamp);
    const liveLocation = (locB > locA ? remoteRec.identity?.liveLocation : localRec.identity?.liveLocation)
        || newer.identity?.liveLocation
        || older.identity?.liveLocation
        || null;

    const mergedExtensions = {
        ...(older.extensions || {}),
        ...(newer.extensions || {}),
    };
    if (localRec.extensions?.gachaswipe || remoteRec.extensions?.gachaswipe) {
        mergedExtensions.gachaswipe = {
            ...(older.extensions?.gachaswipe || {}),
            ...(newer.extensions?.gachaswipe || {}),
        };
    }
    if (localRec.extensions?.den || remoteRec.extensions?.den) {
        mergedExtensions.den = {
            ...(older.extensions?.den || {}),
            ...(newer.extensions?.den || {}),
        };
    }

    // Merge threads by id with message-level union + swipes[] preservation
    let mergedThreads;
    if (Array.isArray(localRec.threads) || Array.isArray(remoteRec.threads)) {
        const tMap = new Map();
        for (const t of localRec.threads || []) {
            if (t?.id) tMap.set(t.id, t);
        }
        for (const rt of remoteRec.threads || []) {
            if (!rt?.id) continue;
            const lt = tMap.get(rt.id);
            tMap.set(rt.id, lt ? mergeThreadsNonDestructive(lt, rt) : {
                ...rt,
                messages: mergeMessagesNonDestructive([], rt.messages || []),
            });
        }
        mergedThreads = [...tMap.values()];
    }

    return {
        canonicalId: localRec.canonicalId || remoteRec.canonicalId,
        sourceId: localRec.sourceId || remoteRec.sourceId,
        appOrigin: newer.appOrigin || older.appOrigin || 'gachachat',
        updatedAt: Math.max(safeTs(localRec.updatedAt), safeTs(remoteRec.updatedAt)),
        identity: {
            ...(older.identity || {}),
            ...(newer.identity || {}),
            favorite: Boolean(localRec.identity?.favorite || remoteRec.identity?.favorite),
            liveLocation,
            meowRoutine: newer.identity?.meowRoutine || older.identity?.meowRoutine || null,
            avatarDataUrl: newer.identity?.avatarDataUrl || older.identity?.avatarDataUrl || '',
            growthTraits: Array.from(new Set([
                ...(Array.isArray(older.identity?.growthTraits) ? older.identity.growthTraits : []),
                ...(Array.isArray(newer.identity?.growthTraits) ? newer.identity.growthTraits : []),
            ])).slice(-6),
            bond: { ...(older.identity?.bond || {}), ...(newer.identity?.bond || {}) },
        },
        memories: mergeMemoriesNonDestructive(localRec.memories || [], remoteRec.memories || []),
        dimEchoes: mergeDimEchoesUnion(localRec.dimEchoes || [], remoteRec.dimEchoes || []),
        castSparks: mergeCastSparksUnion(localRec.castSparks || [], remoteRec.castSparks || []),
        journal: mergeJournalUnion(localRec.journal || [], remoteRec.journal || []),
        lorebook: mergeLoreUnion(localRec.lorebook || [], remoteRec.lorebook || []),
        soulFiles: mergeLoreUnion(localRec.soulFiles || [], remoteRec.soulFiles || []),
        ...(mergedThreads ? { threads: mergedThreads } : {}),
        extensions: mergedExtensions,
    };
}

export function buildSoulSyncBundleV2({ characters = [], deviceId = '', appOrigin = 'gachachat', includeThreads = false } = {}) {
    const out = {};
    for (const rec of Array.isArray(characters) ? characters : []) {
        if (!rec?.canonicalId) continue;
        const copy = { ...rec };
        if (!includeThreads) delete copy.threads;
        out[rec.canonicalId] = copy;
    }
    return {
        v: SOUL_SYNC_V2_VERSION,
        updatedAt: Date.now(),
        deviceId: String(deviceId || '').slice(0, 64),
        appOrigin: String(appOrigin || 'gachachat'),
        characters: out,
    };
}

export function mergeSoulSyncBundlesV2(localBundle, remoteBundle) {
    const a = localBundle?.characters || {};
    const b = remoteBundle?.characters || {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const merged = {};
    for (const k of keys) {
        merged[k] = mergeCanonicalSoulCharacter(a[k], b[k]);
    }
    return {
        v: SOUL_SYNC_V2_VERSION,
        updatedAt: Math.max(safeTs(localBundle?.updatedAt), safeTs(remoteBundle?.updatedAt), Date.now()),
        deviceId: localBundle?.deviceId || remoteBundle?.deviceId || '',
        appOrigin: localBundle?.appOrigin || remoteBundle?.appOrigin || '',
        characters: merged,
    };
}

/**
 * Restore a canonical SoulSync v2 character record onto an existing GachaSwipe waifu,
 * keeping all GachaSwipe gamification extensions intact.
 */
export function applySoulRecordToGachaSwipeWaifu(existingWaifu = {}, record = {}) {
    const merged = applySoulIdentityToWaifu(existingWaifu, record.identity || {});
    const gsExt = record.extensions?.gachaswipe;
    if (gsExt && typeof gsExt === 'object') {
        Object.assign(merged, gsExt);
    }
    if (record.identity?.meowRoutine) merged.meowRoutine = record.identity.meowRoutine;
    if (record.identity?.meowClosetOverride) merged.meowClosetOverride = record.identity.meowClosetOverride;
    if (record.identity?.liveLocation) merged.liveLocation = record.identity.liveLocation;
    if (record.identity?.favorite) merged.favorite = true;
    return merged;
}

// ─── Minimal Zero-Dep MQTT 3.1.1-over-WSS Retained Push/Pull ──────────────────
function encodeVarLen(n) {
    const out = [];
    let x = n;
    do {
        let d = x % 128;
        x = Math.floor(x / 128);
        if (x > 0) d |= 0x80;
        out.push(d);
    } while (x > 0);
    return new Uint8Array(out);
}
function encStr(s) {
    const b = new TextEncoder().encode(String(s || ''));
    const out = new Uint8Array(2 + b.length);
    out[0] = (b.length >> 8) & 0xff;
    out[1] = b.length & 0xff;
    out.set(b, 2);
    return out;
}
function catBytes(parts) {
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
}
function buildMqttPkt(headByte, parts) {
    const body = catBytes(parts);
    return catBytes([new Uint8Array([headByte]), encodeVarLen(body.length), body]);
}
function decodeMqttPkts(buf) {
    const packets = [];
    let off = 0;
    while (off + 2 <= buf.length) {
        const type = (buf[off] >> 4) & 0x0f;
        let mult = 1; let rem = 0; let pos = off + 1; let ok = false;
        while (pos < buf.length && mult <= 2097152) {
            const b = buf[pos++];
            rem += (b & 0x7f) * mult;
            mult *= 128;
            if ((b & 0x80) === 0) { ok = true; break; }
        }
        if (!ok || pos + rem > buf.length) break;
        const body = buf.subarray(pos, pos + rem);
        off = pos + rem;
        if (type === 2 && body.length >= 2) packets.push({ type: 'CONNACK', code: body[1] });
        else if (type === 3 && body.length >= 2) {
            const tLen = (body[0] << 8) | body[1];
            const payload = new TextDecoder().decode(body.subarray(2 + tLen));
            packets.push({ type: 'PUBLISH', payload });
        }
    }
    return { packets, rest: buf.subarray(off) };
}

export async function pushSoulBundleMqtt({
    bundle,
    syncCode,
    brokers = DEFAULT_SOUL_MQTT_BROKERS,
    WebSocketCtor = globalThis.WebSocket,
    timeoutMs = 8000,
    cryptoImpl = null,
} = {}) {
    if (typeof WebSocketCtor !== 'function') throw new Error('WebSocket unavailable for MQTT soul sync.');
    const topic = await resolveSoulMqttTopic(syncCode, cryptoImpl);
    if (!topic) throw new Error('Invalid SOUL sync code (expected SOUL-XXXX-XXXX).');
    const cipher = await encryptSoulEnvelopeV2(bundle, syncCode, cryptoImpl);
    if (cipher.length > SOUL_SYNC_MQTT_MAX_BYTES) {
        throw new Error(`Soul bundle (${Math.round(cipher.length / 1024)} KB) exceeds 240 KB MQTT limit — strip large avatars or use Google Drive / LAN sync.`);
    }
    let lastErr = null;
    for (const url of brokers) {
        try {
            await new Promise((resolve, reject) => {
                let done = false;
                let rest = new Uint8Array(0);
                const ws = new WebSocketCtor(url, 'mqtt');
                ws.binaryType = 'arraybuffer';
                const timer = setTimeout(() => {
                    if (!done) { done = true; try { ws.close(); } catch { /* ignore */ } reject(new Error('MQTT push timeout')); }
                }, timeoutMs);
                const finish = (err) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    try { ws.close(); } catch { /* ignore */ }
                    if (err) reject(err); else resolve(true);
                };
                ws.onopen = () => {
                    const vh = new Uint8Array([0, 4, 77, 81, 84, 84, 4, 2, 0, 20]);
                    ws.send(buildMqttPkt(0x10, [vh, encStr(`ss2_${Math.random().toString(36).slice(2, 9)}`)]));
                };
                ws.onmessage = (ev) => {
                    const bytes = ev.data instanceof Uint8Array ? ev.data : new Uint8Array(ev.data.buffer || ev.data);
                    rest = catBytes([rest, bytes]);
                    const dec = decodeMqttPkts(rest);
                    rest = dec.rest;
                    for (const p of dec.packets) {
                        if (p.type === 'CONNACK') {
                            if (p.code !== 0) { finish(new Error(`MQTT CONNACK ${p.code}`)); return; }
                            // QoS 0 + RETAIN (0x31)
                            ws.send(buildMqttPkt(0x31, [encStr(topic), new TextEncoder().encode(cipher)]));
                            setTimeout(() => finish(null), 250);
                        }
                    }
                };
                ws.onerror = () => finish(new Error(`MQTT broker unreachable: ${url}`));
                ws.onclose = () => { if (!done) finish(new Error('MQTT socket closed early')); };
            });
            return { ok: true, topic, bytes: cipher.length };
        } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error('MQTT soul push failed.');
}

export async function pullSoulBundleMqtt({
    syncCode,
    brokers = DEFAULT_SOUL_MQTT_BROKERS,
    WebSocketCtor = globalThis.WebSocket,
    timeoutMs = 5500,
    cryptoImpl = null,
} = {}) {
    if (typeof WebSocketCtor !== 'function') throw new Error('WebSocket unavailable for MQTT soul sync.');
    const topic = await resolveSoulMqttTopic(syncCode, cryptoImpl);
    if (!topic) throw new Error('Invalid SOUL sync code (expected SOUL-XXXX-XXXX).');
    let lastErr = null;
    for (const url of brokers) {
        try {
            const raw = await new Promise((resolve, reject) => {
                let done = false;
                let rest = new Uint8Array(0);
                let subTimer = null;
                const ws = new WebSocketCtor(url, 'mqtt');
                ws.binaryType = 'arraybuffer';
                let timer = null;
                const finish = (err, val) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    if (subTimer) clearTimeout(subTimer);
                    try { ws.close(); } catch { /* ignore */ }
                    if (err) reject(err); else resolve(val);
                };
                timer = setTimeout(() => finish(null, null), timeoutMs);
                ws.onopen = () => {
                    const vh = new Uint8Array([0, 4, 77, 81, 84, 84, 4, 2, 0, 20]);
                    ws.send(buildMqttPkt(0x10, [vh, encStr(`ss2p_${Math.random().toString(36).slice(2, 9)}`)]));
                };
                ws.onmessage = (ev) => {
                    const bytes = ev.data instanceof Uint8Array ? ev.data : new Uint8Array(ev.data.buffer || ev.data);
                    rest = catBytes([rest, bytes]);
                    const dec = decodeMqttPkts(rest);
                    rest = dec.rest;
                    for (const p of dec.packets) {
                        if (p.type === 'CONNACK') {
                            if (p.code !== 0) { finish(new Error(`MQTT CONNACK ${p.code}`)); return; }
                            ws.send(buildMqttPkt(0x82, [new Uint8Array([0, 1]), encStr(topic), new Uint8Array([0])]));
                            subTimer = setTimeout(() => finish(null, null), 2200);
                        } else if (p.type === 'PUBLISH' && p.payload) {
                            finish(null, p.payload);
                        }
                    }
                };
                ws.onerror = () => finish(new Error(`MQTT broker unreachable: ${url}`));
            });
            if (!raw) return { ok: true, bundle: null, topic };
            const bundle = await decryptSoulEnvelopeV2(raw, syncCode, cryptoImpl);
            return { ok: true, bundle, topic };
        } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error('MQTT soul pull failed.');
}
