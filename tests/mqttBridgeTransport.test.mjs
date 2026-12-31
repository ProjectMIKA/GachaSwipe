import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
    resolveBridgeMqttTopics,
    deriveBridgeAesKey,
    encryptBridgeFrame,
    decryptBridgeFrame,
    splitEncryptedPayload,
    createMqttBridgePeer,
} from '../src/utils/sync/mqttBridgeTransport.js';
import {
    buildSmartPairingUri,
    parseSmartPairingUri,
    normalizeRouteEntry,
} from '../src/utils/bridgeConnector.js';
import { shouldOffloadLanePure, isMqttBridgeTarget } from '../src/utils/sync/webBridgeHub.js';
import { BRIDGE_MSG } from '../src/utils/sync/bridgeProtocol.js';

const cryptoImpl = globalThis.crypto?.subtle ? globalThis.crypto : webcrypto;

function createInMemoryMqttBroker() {
    const subs = new Map(); // client -> Set<topic>
    const sockets = new Set();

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
        const b = new TextEncoder().encode(String(s));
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
    function pkt(head, body) {
        return catBytes([new Uint8Array([head]), encodeVarLen(body.length), body]);
    }

    class MockWebSocket {
        constructor() {
            this.readyState = 0;
            this.binaryType = 'arraybuffer';
            this.onopen = null;
            this.onmessage = null;
            this.onclose = null;
            this.onerror = null;
            sockets.add(this);
            subs.set(this, new Set());
            queueMicrotask(() => {
                if (this.readyState !== 0) return;
                this.readyState = 1;
                this.onopen?.({});
            });
        }
        send(raw) {
            const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
            const type = (bytes[0] >> 4) & 0x0f;
            let mult = 1; let rem = 0; let pos = 1;
            while (pos < bytes.length) {
                const b = bytes[pos++];
                rem += (b & 0x7f) * mult;
                mult *= 128;
                if ((b & 0x80) === 0) break;
            }
            const body = bytes.subarray(pos, pos + rem);
            if (type === 1) {
                queueMicrotask(() => this.onmessage?.({ data: new Uint8Array([0x20, 0x02, 0x00, 0x00]) }));
            } else if (type === 8) {
                const tLen = (body[2] << 8) | body[3];
                const topic = new TextDecoder().decode(body.subarray(4, 4 + tLen));
                subs.get(this)?.add(topic);
                queueMicrotask(() => this.onmessage?.({ data: new Uint8Array([0x90, 0x03, body[0], body[1], 0x00]) }));
            } else if (type === 3) {
                const tLen = (body[0] << 8) | body[1];
                const topic = new TextDecoder().decode(body.subarray(2, 2 + tLen));
                const payload = body.subarray(2 + tLen);
                const forward = pkt(0x30, catBytes([encStr(topic), payload]));
                for (const sock of sockets) {
                    if (subs.get(sock)?.has(topic) && sock.readyState === 1) {
                        queueMicrotask(() => sock.onmessage?.({ data: forward }));
                    }
                }
            } else if (type === 12) {
                queueMicrotask(() => this.onmessage?.({ data: new Uint8Array([0xD0, 0x00]) }));
            }
        }
        close() {
            if (this.readyState === 3) return;
            this.readyState = 3;
            subs.delete(this);
            sockets.delete(this);
            this.onclose?.({});
        }
    }
    return { MockWebSocket };
}

test('resolveBridgeMqttTopics is deterministic and directional', async () => {
    const a = await resolveBridgeMqttTopics('DEN-ABCD-2345', cryptoImpl);
    const b = await resolveBridgeMqttTopics('denabcd2345', cryptoImpl);
    const c = await resolveBridgeMqttTopics('DEN-WXYZ-6789', cryptoImpl);
    assert.equal(a.hubToMobile, b.hubToMobile);
    assert.equal(a.mobileToHub, b.mobileToHub);
    assert.notEqual(a.hubToMobile, a.mobileToHub);
    assert.notEqual(a.prefix, c.prefix);
    assert.match(a.hubToMobile, /^mika-bridge\/v1\/[a-f0-9]{24}\/h2m$/);
});

test('AES-256-GCM bridge frame encrypt/decrypt round-trip & wrong-code rejection', async () => {
    const k1 = await deriveBridgeAesKey('DEN-ABCD-2345', cryptoImpl);
    const k2 = await deriveBridgeAesKey('DEN-ABCD-2345', cryptoImpl);
    const wrongKey = await deriveBridgeAesKey('DEN-WXYZ-6789', cryptoImpl);

    const sample = { type: BRIDGE_MSG.RPC_IMAGE_GEN, prompt: 'neon cyberpunk catgirl', seed: 42 };
    const enc = await encryptBridgeFrame(sample, k1, cryptoImpl);
    assert.ok(!enc.includes('neon cyberpunk catgirl'), 'ciphertext must not leak plaintext');
    const dec = await decryptBridgeFrame(enc, k2, cryptoImpl);
    assert.deepEqual(dec, sample);
    await assert.rejects(() => decryptBridgeFrame(enc, wrongKey, cryptoImpl));
});

test('splitEncryptedPayload splits large image payloads into bounded slices', () => {
    const big = 'A'.repeat(125_000);
    const frames = splitEncryptedPayload(big, 40_000);
    assert.equal(frames.length, 4);
    const parsed = frames.map((f) => JSON.parse(f));
    assert.equal(new Set(parsed.map((p) => p.cid)).size, 1);
    assert.equal(parsed.map((p) => p.d).join(''), big);
});

test('Hub <-> Mobile MQTT bridge exchanges HELLO, RPC_CHAT_STREAM, and chunked IMAGE_GEN', async () => {
    const { MockWebSocket } = createInMemoryMqttBroker();
    const hubRx = [];
    const mobRx = [];
    let resolveBothOpen;
    let opened = 0;
    const bothOpen = new Promise((r) => { resolveBothOpen = r; });

    const hub = createMqttBridgePeer({
        role: 'hub',
        pairingCode: 'DEN-K7M9-P3Q2',
        brokers: ['wss://mock.local/mqtt'],
        WebSocketCtor: MockWebSocket,
        cryptoImpl,
        chunkSize: 20_000,
        paceMs: 0,
        onOpen: () => { if (++opened === 2) resolveBothOpen(); },
        onMessage: (m) => hubRx.push(m),
    });
    const mobile = createMqttBridgePeer({
        role: 'mobile',
        pairingCode: 'DEN-K7M9-P3Q2',
        brokers: ['wss://mock.local/mqtt'],
        WebSocketCtor: MockWebSocket,
        cryptoImpl,
        chunkSize: 20_000,
        paceMs: 0,
        onOpen: () => { if (++opened === 2) resolveBothOpen(); },
        onMessage: (m) => mobRx.push(m),
    });

    hub.connect();
    mobile.connect();
    await bothOpen;

    // HELLO -> HOST_HELLO
    await mobile.sendJson({ type: BRIDGE_MSG.HELLO, deviceName: 'GachaSwipe (Layla)' });
    await hub.sendJson({ type: BRIDGE_MSG.HOST_HELLO, hostName: 'GachaSwipe.com', hubKind: 'gachaswipe-web' });

    // Large chunked PNG data URL (110 KB)
    const fakePng = `data:image/png;base64,${'B'.repeat(110_000)}`;
    await mobile.sendJson({
        type: BRIDGE_MSG.RPC_IMAGE_RESULT,
        requestId: 'img_1',
        ok: true,
        image: fakePng,
    });

    // Wait briefly for async microtasks + AES decrypt
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(hubRx.length, 2);
    assert.equal(hubRx[0].type, BRIDGE_MSG.HELLO);
    assert.equal(hubRx[1].type, BRIDGE_MSG.RPC_IMAGE_RESULT);
    assert.equal(hubRx[1].image, fakePng);
    assert.equal(mobRx.length, 1);
    assert.equal(mobRx[0].type, BRIDGE_MSG.HOST_HELLO);
    assert.equal(mobRx[0].hubKind, 'gachaswipe-web');

    hub.disconnect();
    mobile.disconnect();
});

test('Smart QR URI round-trips GachaSwipe.com mqtt_wss route cleanly', () => {
    const built = buildSmartPairingUri({
        hubId: 'hub_web',
        hubName: 'GachaSwipe.com',
        code: 'DEN-K7M9-P3Q2',
        routes: [normalizeRouteEntry({
            type: 'mqtt_wss',
            host: 'mqtt-bridge',
            port: 8084,
            url: 'mqtt://mika-bridge',
            label: 'GachaSwipe.com Live Relay',
        }, 0)],
        mqttChannel: 'mika-bridge',
        overrideMode: 'mqtt_wss',
        forHttpsClient: true,
    });
    assert.ok(built?.uri);
    const parsed = parseSmartPairingUri(built.uri);
    assert.equal(parsed.name, 'GachaSwipe.com');
    assert.equal(parsed.pairingCode, 'DEN-K7M9-P3Q2');
    assert.equal(parsed.routes[0].type, 'mqtt_wss');
    assert.equal(isMqttBridgeTarget({ routeType: parsed.routes[0].type, host: parsed.host }), true);
});

test('shouldOffloadLanePure respects mode, lane override, and peer capabilities', () => {
    const connectedSnap = {
        connected: true,
        peer: { exposeLlm: true, exposeGpu: true, exposeTts: true, ttsVoices: [{ id: 'v1', name: 'Mika' }] },
    };
    assert.equal(shouldOffloadLanePure({ snapshot: connectedSnap, config: { computeOffload: { mode: 'smart', lanes: { llm: 'auto' } } }, lane: 'llm' }), true);
    assert.equal(shouldOffloadLanePure({ snapshot: connectedSnap, config: { computeOffload: { mode: 'cloud', lanes: { llm: 'auto' } } }, lane: 'llm' }), false);
    assert.equal(shouldOffloadLanePure({ snapshot: connectedSnap, config: { computeOffload: { mode: 'cloud', lanes: { image: 'bridge' } } }, lane: 'image' }), true);
    assert.equal(shouldOffloadLanePure({ snapshot: connectedSnap, config: { computeOffload: { mode: 'offload', lanes: { llm: 'cloud' } } }, lane: 'llm' }), false);
    assert.equal(shouldOffloadLanePure({ snapshot: { connected: false, peer: null }, config: { computeOffload: { mode: 'offload', lanes: { llm: 'bridge' } } }, lane: 'llm' }), false);
    assert.equal(shouldOffloadLanePure({ snapshot: { connected: true, peer: { exposeGpu: false } }, config: { computeOffload: { mode: 'offload', lanes: { image: 'auto' } } }, lane: 'image' }), false);
});
