// ✨ MIKA LIVE BRIDGE — E2E AES-256-GCM Encrypted MQTT 3.1.1-over-WSS Transport ✨
// Zero-dependency pure ESM — shared across GachaSwipe, GachaSwipe-Web, GachaChat & Den.
//
// Why MQTT-over-WSS?
//   HTTPS web apps (gachaswipe.com) cannot open a listening TCP/WS server and
//   browsers block mixed-content ws:// connections to LAN/Tailscale IPs.
//   This transport pairs Hub (GachaSwipe-Web) and Mobile (GachaSwipe / GachaChat)
//   over public WSS MQTT brokers with:
//     • Directional topics hashed from the pairing code (`mika-bridge/v1/<hex24>/h2m|m2h`)
//     • Mandatory AES-256-GCM E2E encryption (PBKDF2-SHA256 100k derived from pairing code)
//       — fails closed if WebCrypto is unavailable (never sends plaintext!)
//     • Transparent chunking (<= 40 KB encrypted slices) for PNG image RPCs & SoulSync bundles
//     • Auto-reconnect with bounded backoff and broker failover

export const DEFAULT_BRIDGE_MQTT_BROKERS = Object.freeze([
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
]);

export const BRIDGE_MQTT_CHUNK_SIZE = 40_000;
export const BRIDGE_MQTT_PACE_THRESHOLD = 8;
export const BRIDGE_MQTT_PACE_MS = 15;
export const BRIDGE_MQTT_KEEPALIVE_SEC = 45;
export const BRIDGE_MQTT_PING_MS = 18_000;
export const BRIDGE_MQTT_CHUNK_TTL_MS = 90_000;
export const BRIDGE_MQTT_PBKDF2_ITERS = 100_000;
const BRIDGE_PAIRING_RE = /^DEN-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

function normalizeCodeLocal(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const body = s.startsWith('DEN') && s.length === 11 ? s.slice(3) : s;
    if (body.length !== 8) return null;
    const fmt = `DEN-${body.slice(0, 4)}-${body.slice(4, 8)}`;
    return BRIDGE_PAIRING_RE.test(fmt) ? fmt : null;
}

// ─── Pure-JS SHA-256 fallback (for environments without crypto.subtle.digest) ───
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

function sha256HexSync(str) {
    const bytes = new TextEncoder().encode(String(str || ''));
    const len = bytes.length;
    const bitLen = len * 8;
    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(bytes);
    padded[len] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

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

async function sha256Hex(str, cryptoImpl = null) {
    const c = cryptoImpl || globalThis.crypto;
    if (c?.subtle?.digest) {
        try {
            const buf = await c.subtle.digest('SHA-256', new TextEncoder().encode(String(str || '')));
            return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
        } catch {
            // Fall through to pure JS SHA-256
        }
    }
    return sha256HexSync(str);
}

function bytesToBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
}

function base64ToBytes(b64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
}

export async function resolveBridgeMqttTopics(rawCode, cryptoImpl = null) {
    const code = normalizeCodeLocal(rawCode);
    if (!code) throw new Error('Invalid pairing code (expected DEN-XXXX-XXXX).');
    const hex = await sha256Hex(`mika-live-bridge-v1:${code}`, cryptoImpl);
    const prefix = `mika-bridge/v1/${hex.slice(0, 24)}`;
    return {
        code,
        prefix,
        hubToMobile: `${prefix}/h2m`,
        mobileToHub: `${prefix}/m2h`,
    };
}

export async function deriveBridgeAesKey(rawCode, cryptoImpl = null) {
    const code = normalizeCodeLocal(rawCode);
    if (!code) throw new Error('Invalid pairing code (expected DEN-XXXX-XXXX).');
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle?.importKey || !c?.subtle?.deriveKey) {
        throw new Error('WebCrypto AES-256-GCM unavailable — refusing to send unencrypted bridge traffic.');
    }
    const enc = new TextEncoder();
    const baseKey = await c.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
    const salt = enc.encode(`mika-live-bridge-v1:${code}`);
    return c.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: BRIDGE_MQTT_PBKDF2_ITERS, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
    );
}

export async function encryptBridgeFrame(obj, key, cryptoImpl = null) {
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle?.encrypt || !c?.getRandomValues) {
        throw new Error('WebCrypto AES-256-GCM unavailable — refusing to send unencrypted bridge traffic.');
    }
    const iv = new Uint8Array(12);
    c.getRandomValues(iv);
    const plain = new TextEncoder().encode(JSON.stringify(obj));
    const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    return JSON.stringify({
        v: 1,
        iv: bytesToBase64(iv),
        ct: bytesToBase64(ct),
    });
}

export async function decryptBridgeFrame(jsonStr, key, cryptoImpl = null) {
    const c = cryptoImpl || globalThis.crypto;
    if (!c?.subtle?.decrypt) {
        throw new Error('WebCrypto AES-256-GCM unavailable.');
    }
    const env = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
    if (!env || env.v !== 1 || typeof env.iv !== 'string' || typeof env.ct !== 'string') {
        throw new Error('Invalid encrypted bridge frame.');
    }
    const plainBuf = await c.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(env.iv) },
        key,
        base64ToBytes(env.ct),
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
}

export function splitEncryptedPayload(encryptedStr, chunkSize = BRIDGE_MQTT_CHUNK_SIZE) {
    const s = String(encryptedStr || '');
    if (s.length <= chunkSize) return [s];
    const cid = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const total = Math.ceil(s.length / chunkSize);
    const frames = [];
    for (let i = 0; i < total; i += 1) {
        frames.push(JSON.stringify({
            v: 1,
            cid,
            i,
            n: total,
            d: s.slice(i * chunkSize, (i + 1) * chunkSize),
        }));
    }
    return frames;
}

// ─── Zero-Dependency MQTT 3.1.1 Binary Codec ────────────────────────────────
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
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
        out.set(p, off);
        off += p.length;
    }
    return out;
}

function buildMqttPacket(headByte, parts = []) {
    const body = parts.length > 0 ? catBytes(parts) : new Uint8Array(0);
    return catBytes([new Uint8Array([headByte]), encodeVarLen(body.length), body]);
}

function buildConnectPacket(clientId, keepAliveSec = BRIDGE_MQTT_KEEPALIVE_SEC) {
    const vh = new Uint8Array([
        0, 4, 77, 81, 84, 84, // "MQTT"
        4,                    // protocol level 3.1.1
        2,                    // cleanSession = 1
        (keepAliveSec >> 8) & 0xff,
        keepAliveSec & 0xff,
    ]);
    return buildMqttPacket(0x10, [vh, encStr(clientId)]);
}

function buildSubscribePacket(packetId, topic) {
    const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
    return buildMqttPacket(0x82, [pid, encStr(topic), new Uint8Array([0])]);
}

function buildPublishPacket(topic, payloadText) {
    const payload = new TextEncoder().encode(String(payloadText || ''));
    return buildMqttPacket(0x30, [encStr(topic), payload]);
}

function decodeMqttPackets(buf) {
    const packets = [];
    let off = 0;
    while (off + 2 <= buf.length) {
        const head = buf[off];
        const type = (head >> 4) & 0x0f;
        const qos = (head >> 1) & 0x03;
        let mult = 1;
        let rem = 0;
        let pos = off + 1;
        let complete = false;
        while (pos < buf.length && mult <= 2097152) {
            const b = buf[pos++];
            rem += (b & 0x7f) * mult;
            mult *= 128;
            if ((b & 0x80) === 0) {
                complete = true;
                break;
            }
        }
        if (!complete || pos + rem > buf.length) break;
        const body = buf.subarray(pos, pos + rem);
        off = pos + rem;

        if (type === 2 && body.length >= 2) {
            packets.push({ type: 'CONNACK', code: body[1] });
        } else if (type === 3 && body.length >= 2) {
            const tLen = (body[0] << 8) | body[1];
            let pStart = 2 + tLen;
            if (qos > 0) pStart += 2;
            const topic = new TextDecoder().decode(body.subarray(2, 2 + tLen));
            const payload = new TextDecoder().decode(body.subarray(pStart));
            packets.push({ type: 'PUBLISH', topic, payload });
        } else if (type === 9) {
            packets.push({ type: 'SUBACK' });
        } else if (type === 13) {
            packets.push({ type: 'PINGRESP' });
        }
    }
    return { packets, rest: buf.subarray(off) };
}

/**
 * Create an E2E-encrypted bidirectional MQTT-over-WSS bridge peer.
 * role: 'hub' (subscribes m2h, publishes h2m) | 'mobile' (subscribes h2m, publishes m2h).
 */
export function createMqttBridgePeer({
    role = 'hub',
    pairingCode = '',
    brokers = DEFAULT_BRIDGE_MQTT_BROKERS,
    WebSocketCtor = globalThis.WebSocket,
    cryptoImpl = null,
    chunkSize = BRIDGE_MQTT_CHUNK_SIZE,
    onOpen = null,
    onMessage = null,
    onClose = null,
    onError = null,
    onStateChange = null,
    autoReconnect = true,
    connectTimeoutMs = 9_000,
    paceMs = BRIDGE_MQTT_PACE_MS,
} = {}) {
    const cleanRole = role === 'mobile' ? 'mobile' : 'hub';
    let state = 'idle'; // 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed' | 'error'
    let ws = null;
    let topics = null;
    let aesKey = null;
    let inTopic = '';
    let outTopic = '';
    let activeBroker = '';
    let brokerIdx = 0;
    let manualClose = false;
    let reconnectAttempt = 0;
    let reconnectTimer = null;
    let pingTimer = null;
    let connectTimer = null;
    let rxBuffer = new Uint8Array(0);
    let sendChain = Promise.resolve();
    let connectGen = 0;
    const chunkMap = new Map(); // cid -> { total, parts, received, ts }
    const BACKOFF_MS = [1500, 3000, 6000, 12000];

    function setState(next, detail = '') {
        if (state === next && !detail) return;
        state = next;
        try {
            onStateChange?.({ state: next, broker: activeBroker, role: cleanRole, detail });
        } catch { /* ignore */ }
    }

    function clearTimers() {
        if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
        if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    }

    function pruneStaleChunks(now = Date.now()) {
        for (const [cid, entry] of chunkMap.entries()) {
            if (now - entry.ts > BRIDGE_MQTT_CHUNK_TTL_MS) {
                chunkMap.delete(cid);
            }
        }
    }

    async function handlePublishPayload(rawPayload) {
        if (!aesKey || !rawPayload) return;
        let parsed;
        try {
            parsed = JSON.parse(rawPayload);
        } catch {
            return;
        }
        if (!parsed || typeof parsed !== 'object') return;

        let encryptedStr = rawPayload;
        if (parsed.cid && typeof parsed.i === 'number' && typeof parsed.n === 'number' && typeof parsed.d === 'string') {
            pruneStaleChunks();
            const total = Math.max(1, Math.min(2000, Math.floor(parsed.n)));
            const idx = Math.floor(parsed.i);
            if (idx < 0 || idx >= total) return;
            let entry = chunkMap.get(parsed.cid);
            if (!entry) {
                entry = { total, parts: new Array(total), received: 0, ts: Date.now() };
                chunkMap.set(parsed.cid, entry);
            }
            if (entry.parts[idx] === undefined) {
                entry.parts[idx] = parsed.d;
                entry.received += 1;
            }
            entry.ts = Date.now();
            if (entry.received < entry.total) return;
            chunkMap.delete(parsed.cid);
            encryptedStr = entry.parts.join('');
        }

        try {
            const msg = await decryptBridgeFrame(encryptedStr, aesKey, cryptoImpl);
            if (msg && typeof msg === 'object') {
                onMessage?.(msg);
            }
        } catch (err) {
            onError?.(new Error(`Bridge decrypt failed: ${err?.message || err}`));
        }
    }

    function scheduleReconnect() {
        if (manualClose || !autoReconnect) return;
        if (reconnectTimer) return;
        const delay = BACKOFF_MS[Math.min(reconnectAttempt, BACKOFF_MS.length - 1)];
        reconnectAttempt += 1;
        brokerIdx = (brokerIdx + 1) % Math.max(1, brokers.length);
        setState('reconnecting', `Retrying in ${Math.round(delay / 1000)}s`);
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (!manualClose) openConnection();
        }, delay);
    }

    function cleanupSocket(sendDisconnect = false) {
        if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
        if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
        rxBuffer = new Uint8Array(0);
        if (ws) {
            const cur = ws;
            ws = null;
            try {
                if (sendDisconnect && cur.readyState === 1) {
                    cur.send(buildMqttPacket(0xE0));
                }
            } catch { /* ignore */ }
            try { cur.close(); } catch { /* ignore */ }
        }
    }

    async function openConnection() {
        const myGen = ++connectGen;
        if (manualClose) return;
        if (typeof WebSocketCtor !== 'function') {
            setState('error', 'WebSocket unavailable');
            onError?.(new Error('WebSocket unavailable for MQTT bridge transport.'));
            return;
        }
        setState(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

        try {
            if (!topics) {
                topics = await resolveBridgeMqttTopics(pairingCode, cryptoImpl);
                inTopic = cleanRole === 'hub' ? topics.mobileToHub : topics.hubToMobile;
                outTopic = cleanRole === 'hub' ? topics.hubToMobile : topics.mobileToHub;
            }
            if (!aesKey) {
                aesKey = await deriveBridgeAesKey(pairingCode, cryptoImpl);
            }
        } catch (err) {
            if (myGen !== connectGen) return;
            setState('error', String(err?.message || err));
            onError?.(err);
            return;
        }

        if (myGen !== connectGen || manualClose) return;
        const brokerList = Array.isArray(brokers) && brokers.length > 0 ? brokers : DEFAULT_BRIDGE_MQTT_BROKERS;
        const url = brokerList[brokerIdx % brokerList.length];
        activeBroker = url;
        cleanupSocket(false);

        let subacked = false;
        let sock;
        try {
            sock = new WebSocketCtor(url, 'mqtt');
            sock.binaryType = 'arraybuffer';
        } catch (err) {
            onError?.(new Error(`MQTT connect error (${url}): ${err?.message || err}`));
            scheduleReconnect();
            return;
        }
        ws = sock;

        connectTimer = setTimeout(() => {
            if (ws === sock && !subacked) {
                onError?.(new Error(`MQTT relay timeout (${url})`));
                cleanupSocket(false);
                scheduleReconnect();
            }
        }, connectTimeoutMs);

        sock.onopen = () => {
            if (ws !== sock || manualClose) return;
            const clientId = `mb_${cleanRole}_${Math.random().toString(36).slice(2, 10)}`;
            try {
                sock.send(buildConnectPacket(clientId, BRIDGE_MQTT_KEEPALIVE_SEC));
            } catch (err) {
                onError?.(err);
            }
        };

        sock.onmessage = (ev) => {
            if (ws !== sock || manualClose) return;
            const raw = ev?.data;
            let bytes;
            if (raw instanceof Uint8Array) bytes = raw;
            else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
            else if (raw?.buffer) bytes = new Uint8Array(raw.buffer);
            else return;

            rxBuffer = rxBuffer.length > 0 ? catBytes([rxBuffer, bytes]) : bytes;
            const dec = decodeMqttPackets(rxBuffer);
            rxBuffer = dec.rest;

            for (const pkt of dec.packets) {
                if (pkt.type === 'CONNACK') {
                    if (pkt.code !== 0) {
                        onError?.(new Error(`MQTT broker rejected connection (code ${pkt.code})`));
                        cleanupSocket(false);
                        scheduleReconnect();
                        return;
                    }
                    try {
                        sock.send(buildSubscribePacket(1, inTopic));
                    } catch (err) {
                        onError?.(err);
                    }
                } else if (pkt.type === 'SUBACK') {
                    if (!subacked) {
                        subacked = true;
                        reconnectAttempt = 0;
                        if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
                        pingTimer = setInterval(() => {
                            if (ws === sock && sock.readyState === 1) {
                                try { sock.send(buildMqttPacket(0xC0)); } catch { /* ignore */ }
                            }
                        }, BRIDGE_MQTT_PING_MS);
                        setState('connected', url);
                        onOpen?.({ broker: url, topics });
                    }
                } else if (pkt.type === 'PUBLISH') {
                    handlePublishPayload(pkt.payload).catch(() => {});
                }
            }
        };

        sock.onerror = () => {
            if (ws !== sock) return;
            onError?.(new Error(`MQTT relay socket error (${url})`));
        };

        sock.onclose = () => {
            if (ws !== sock) return;
            const wasConnected = subacked;
            cleanupSocket(false);
            if (manualClose) {
                setState('closed');
                onClose?.({ manual: true, wasConnected });
            } else {
                onClose?.({ manual: false, wasConnected });
                scheduleReconnect();
            }
        };
    }

    function connect() {
        manualClose = false;
        if (state === 'connected' || state === 'connecting') return;
        openConnection();
    }

    function disconnect() {
        manualClose = true;
        connectGen += 1;
        clearTimers();
        chunkMap.clear();
        cleanupSocket(true);
        setState('closed');
    }

    function sendJson(obj) {
        if (state !== 'connected' || !ws || ws.readyState !== 1 || !aesKey || !outTopic) {
            return Promise.resolve(false);
        }
        const sock = ws;
        const job = async () => {
            if (state !== 'connected' || ws !== sock || sock.readyState !== 1) return false;
            const encrypted = await encryptBridgeFrame(obj, aesKey, cryptoImpl);
            const frames = splitEncryptedPayload(encrypted, chunkSize);
            const shouldPace = frames.length > BRIDGE_MQTT_PACE_THRESHOLD && paceMs > 0;
            for (let i = 0; i < frames.length; i += 1) {
                if (state !== 'connected' || ws !== sock || sock.readyState !== 1) return false;
                sock.send(buildPublishPacket(outTopic, frames[i]));
                if (shouldPace && i < frames.length - 1) {
                    await new Promise((r) => setTimeout(r, paceMs));
                }
            }
            return true;
        };
        sendChain = sendChain.then(job, job).catch((err) => {
            onError?.(err);
            return false;
        });
        return sendChain;
    }

    return {
        connect,
        disconnect,
        sendJson,
        isConnected: () => state === 'connected' && Boolean(ws && ws.readyState === 1),
        getState: () => state,
        getTopics: () => topics,
        getActiveBroker: () => activeBroker,
    };
}
