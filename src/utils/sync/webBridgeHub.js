// ✨ UNIFIED LIVE BRIDGE HUB & MOBILE CLIENT MANAGER ✨
// Shared across GachaSwipe (Layla Mobile) & GachaSwipe-Web (gachaswipe.com).
//
// Modes:
//   • HUB (GachaSwipe-Web / HTTPS browser):
//       Runs an E2E AES-256-GCM encrypted MQTT-over-WSS relay keyed by pairingCode
//       (`DEN-XXXX-XXXX`). Displays a scannable QR code so GachaSwipe or GachaChat
//       on mobile can connect for bidirectional Soul/Memory sync and mobile GPU /
//       LLM / OOB / TTS compute offload.
//   • MOBILE CLIENT (GachaSwipe on Layla):
//       Connects via MQTT-over-WSS (GachaSwipe.com QR) OR direct ws(s):// (VS Code
//       Den QR), exposes Layla's LLM/OOB/Image/TTS engines, and runs non-destructive
//       SoulSync v2 + MemoryRouter reconciliation with Layla LTM.

import { BRIDGE_MSG } from './bridgeProtocol.js';
import { createMqttBridgePeer } from './mqttBridgeTransport.js';
import {
    buildCanonicalSoulCharacterRecord,
    buildSoulSyncBundleV2,
    mergeSoulSyncBundlesV2,
    applySoulRecordToGachaSwipeWaifu,
} from './soulSyncV2.js';
import {
    normalizePairingCode,
    normalizeRouteEntry,
    upsertBridgeConnection,
} from '../bridgeConnector.js';
import { MemoryRouter } from '../MemoryRouter.js';

export const BRIDGE_STORAGE_KEY = 'gachaswipe_soul_bridge_v1';
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_LOGS = 60;

export function isWebBridgeHost() {
    try {
        if (typeof window === 'undefined') return false;
        if (window.__GACHASWIPE_WEB__) return true;
        const h = String(window.location?.hostname || '').toLowerCase();
        return h === 'gachaswipe.com' || h.endsWith('.gachaswipe.com') || h.endsWith('.vercel.app');
    } catch {
        return false;
    }
}

export function generateBridgePairingCode() {
    const bytes = new Uint8Array(8);
    if (globalThis.crypto?.getRandomValues) {
        globalThis.crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    let body = '';
    for (let i = 0; i < 8; i += 1) body += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
    return `DEN-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

export function isMqttBridgeTarget(target = {}) {
    const rt = String(target.routeType || target.type || '').toLowerCase();
    const host = String(target.host || '').trim().toLowerCase();
    const url = String(target.url || '').trim().toLowerCase();
    return (
        rt === 'mqtt_wss' ||
        host === 'mqtt-bridge' ||
        host.startsWith('mqtt://') ||
        url.startsWith('mqtt://')
    );
}

function createDefaultConfig() {
    const rand = Math.random().toString(36).slice(2, 8);
    const web = isWebBridgeHost();
    return {
        syncCode: '',
        deviceId: `gs_${Date.now().toString(36)}_${rand}`,
        lastSyncAt: 0,
        qrNetworkMode: 'auto',
        bridgeEnabled: true,
        autoSync: true,
        autoConnect: true,
        exposeGpu: true,
        exposeLlm: true,
        exposeTts: true,
        selectedMobileLlm: '',
        selectedMobileImage: '',
        selectedMobileTts: '',
        clientTarget: {
            host: '',
            port: 8794,
            pairingCode: '',
            routeType: '',
            hostName: '',
        },
        computeOffload: {
            mode: 'smart', // 'smart' | 'offload' | 'cloud' | 'local'
            preferredPeerId: '',
            lanes: { llm: 'auto', oob: 'auto', image: 'auto', tts: 'auto' },
        },
        bridgeConnections: [],
        hubConfig: {
            hubId: `hub_${rand}`,
            hubName: web ? 'GachaSwipe.com' : 'GachaSwipe Mobile',
            pairingCode: generateBridgePairingCode(),
            mqttChannel: 'mika-bridge',
            routes: web
                ? [normalizeRouteEntry({
                    type: 'mqtt_wss',
                    host: 'mqtt-bridge',
                    port: 8084,
                    url: 'mqtt://mika-bridge',
                    label: 'GachaSwipe.com Live Relay',
                }, 0)]
                : [normalizeRouteEntry({
                    type: 'localhost',
                    host: '127.0.0.1',
                    port: 8794,
                    label: 'Localhost',
                }, 0)],
        },
    };
}

export function loadBridgeConfig() {
    const fallback = createDefaultConfig();
    try {
        if (typeof localStorage === 'undefined') return fallback;
        const raw = localStorage.getItem(BRIDGE_STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        const web = isWebBridgeHost();
        const rawRoutes = Array.isArray(parsed.hubConfig?.routes) && parsed.hubConfig.routes.length > 0
            ? parsed.hubConfig.routes
            : fallback.hubConfig.routes;
        const hasMqtt = rawRoutes.some((r) => r && r.type === 'mqtt_wss');
        const nextRoutes = web && !hasMqtt
            ? [
                normalizeRouteEntry({
                    type: 'mqtt_wss',
                    host: 'mqtt-bridge',
                    port: 8084,
                    url: 'mqtt://mika-bridge',
                    label: 'GachaSwipe.com Live Relay',
                }, 0),
                ...rawRoutes,
            ]
            : rawRoutes;

        return {
            ...fallback,
            ...parsed,
            clientTarget: { ...fallback.clientTarget, ...(parsed.clientTarget || {}) },
            computeOffload: {
                ...fallback.computeOffload,
                ...(parsed.computeOffload || {}),
                lanes: {
                    ...fallback.computeOffload.lanes,
                    ...(parsed.computeOffload?.lanes || {}),
                },
            },
            bridgeConnections: Array.isArray(parsed.bridgeConnections) ? parsed.bridgeConnections : [],
            hubConfig: {
                ...fallback.hubConfig,
                ...(parsed.hubConfig || {}),
                hubName: (web && (!parsed.hubConfig?.hubName || parsed.hubConfig.hubName === 'GachaSwipe-Web'))
                    ? 'GachaSwipe.com'
                    : (parsed.hubConfig?.hubName || fallback.hubConfig.hubName),
                pairingCode: normalizePairingCode(parsed.hubConfig?.pairingCode) || fallback.hubConfig.pairingCode,
                routes: nextRoutes,
            },
        };
    } catch {
        return fallback;
    }
}

export function saveBridgeConfig(cfg) {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(BRIDGE_STORAGE_KEY, JSON.stringify(cfg));
        }
    } catch {
        // Ignore storage quota errors
    }
}

// ─── Shared SoulBundle <-> Inbox Helpers ────────────────────────────────────
export function buildRecordsFromInbox(inbox = {}, appOrigin = 'gachaswipe') {
    const records = [];
    for (const [chatId, chat] of Object.entries(inbox || {})) {
        if (!chat || chat.isGroup || !chat.waifu) continue;
        const gachaswipeExt = {
            chatId,
            sync: chat.sync ?? 0,
            bond: chat.bond ?? chat.waifu?.bond,
            vipUnlocked: chat.vipUnlocked ?? chat.waifu?.vipUnlocked,
            paws: chat.paws ?? chat.waifu?.paws,
            heat: chat.heat ?? chat.waifu?.heat,
            sparks: chat.sparks ?? chat.waifu?.sparks,
            isSSR: chat.waifu?.isSSR,
            sparkCost: chat.waifu?.sparkCost,
            syncScore: chat.sync ?? chat.waifu?.syncScore,
            vipSets: chat.waifu?.vipSets,
            pawsStats: chat.waifu?.pawsStats,
            affection: chat.affection ?? chat.waifu?.affection,
            relationshipTier: chat.relationshipTier ?? chat.waifu?.relationshipTier,
            archetype: chat.waifu?.archetype,
        };
        const cleanExt = {};
        for (const [k, v] of Object.entries(gachaswipeExt)) {
            if (v !== undefined) cleanExt[k] = v;
        }
        records.push(buildCanonicalSoulCharacterRecord({
            character: { ...chat.waifu, id: chat.waifu.id || chatId },
            memories: Array.isArray(chat.memories) ? chat.memories : [],
            dimEchoes: Array.isArray(chat.dimEchoes) ? chat.dimEchoes : [],
            journal: Array.isArray(chat.journal) ? chat.journal : [],
            lorebook: Array.isArray(chat.lorebook) ? chat.lorebook : [],
            appOrigin,
            gachaswipeExt: cleanExt,
        }));
    }
    return records;
}

export function mergeSoulBundleIntoInbox(prevInbox = {}, mergedBundle = {}) {
    const next = { ...(prevInbox || {}) };
    const chars = mergedBundle?.characters || {};
    let updatedCount = 0;
    let addedCount = 0;

    for (const [canonicalId, record] of Object.entries(chars)) {
        if (!record || typeof record !== 'object') continue;
        const recName = String(record.identity?.name || '').trim().toLowerCase();
        const existingKey = Object.keys(next).find((k) => {
            const c = next[k];
            if (!c || c.isGroup || !c.waifu) return false;
            if (k === record.sourceId || k === canonicalId || c.waifu.id === record.sourceId) return true;
            if (record.extensions?.gachaswipe?.chatId && k === record.extensions.gachaswipe.chatId) return true;
            return recName && String(c.waifu.name || '').trim().toLowerCase() === recName;
        });

        const gsExt = record.extensions?.gachaswipe || {};
        if (existingKey) {
            const cur = next[existingKey];
            const mergedWaifu = applySoulRecordToGachaSwipeWaifu(cur.waifu || {}, record);
            next[existingKey] = {
                ...cur,
                waifu: mergedWaifu,
                memories: Array.isArray(record.memories) ? record.memories : (cur.memories || []),
                dimEchoes: Array.isArray(record.dimEchoes) ? record.dimEchoes : (cur.dimEchoes || []),
                journal: Array.isArray(record.journal) ? record.journal : (cur.journal || []),
                lorebook: Array.isArray(record.lorebook) ? record.lorebook : (cur.lorebook || []),
                ...(gsExt.sync !== undefined ? { sync: gsExt.sync } : {}),
                ...(gsExt.bond !== undefined ? { bond: gsExt.bond } : {}),
                ...(gsExt.vipUnlocked !== undefined ? { vipUnlocked: gsExt.vipUnlocked } : {}),
                ...(gsExt.paws !== undefined ? { paws: gsExt.paws } : {}),
                ...(gsExt.heat !== undefined ? { heat: gsExt.heat } : {}),
                ...(gsExt.sparks !== undefined ? { sparks: gsExt.sparks } : {}),
            };
            updatedCount += 1;
        } else {
            const targetId = String(gsExt.chatId || record.sourceId || canonicalId);
            const waifu = applySoulRecordToGachaSwipeWaifu({
                id: targetId,
                name: record.identity?.name || 'Synced Companion',
                imageUrl: record.identity?.avatarDataUrl || '',
            }, record);
            next[targetId] = {
                id: targetId,
                isGroup: false,
                waifu,
                messages: [],
                memories: Array.isArray(record.memories) ? record.memories : [],
                dimEchoes: Array.isArray(record.dimEchoes) ? record.dimEchoes : [],
                journal: Array.isArray(record.journal) ? record.journal : [],
                lorebook: Array.isArray(record.lorebook) ? record.lorebook : [],
                sync: gsExt.sync ?? 0,
                ...(gsExt.bond !== undefined ? { bond: gsExt.bond } : {}),
                ...(gsExt.vipUnlocked !== undefined ? { vipUnlocked: gsExt.vipUnlocked } : {}),
                ...(gsExt.paws !== undefined ? { paws: gsExt.paws } : {}),
                ...(gsExt.heat !== undefined ? { heat: gsExt.heat } : {}),
                ...(gsExt.sparks !== undefined ? { sparks: gsExt.sparks } : {}),
                lastMessage: '',
                timestamp: Date.now(),
            };
            addedCount += 1;
        }
    }
    return { nextInbox: next, updatedCount, addedCount };
}

function nowTimeLabel() {
    try {
        return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
        return '--';
    }
}

function normalizeModelNameList(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        const id = typeof item === 'string'
            ? item.trim()
            : String(item?.id || item?.engine || item?.name || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out.slice(0, 80);
}

function extractVoiceList(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        const id = typeof item === 'string'
            ? item.trim()
            : String(item?.id || item?.voiceURI || item?.name || '').trim();
        const name = typeof item === 'object' ? String(item?.name || id).trim() : id;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name });
    }
    return out.slice(0, 80);
}

function extractStreamText(chunk) {
    if (!chunk) return '';
    if (typeof chunk === 'string') return chunk;
    return String(
        chunk?.choices?.[0]?.delta?.content
        ?? chunk?.delta?.content
        ?? chunk?.text
        ?? chunk?.content
        ?? '',
    );
}

function arrayBufferToBase64(buf) {
    if (typeof Buffer !== 'undefined') return Buffer.from(buf).toString('base64');
    const bytes = new Uint8Array(buf);
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
        bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(bin);
}

export function shouldOffloadLanePure({ snapshot, config, lane }) {
    if (!snapshot?.connected || !snapshot?.peer) return false;
    const peer = snapshot.peer;
    if (lane === 'llm' || lane === 'oob') {
        if (peer.exposeLlm === false) return false;
    } else if (lane === 'image') {
        if (peer.exposeGpu === false) return false;
    } else if (lane === 'tts') {
        if (peer.exposeTts === false) return false;
        if (!Array.isArray(peer.ttsVoices) || peer.ttsVoices.length === 0) return false;
    }
    const offload = config?.computeOffload || {};
    const mode = String(offload.mode || 'smart').toLowerCase();
    const laneSetting = String(offload.lanes?.[lane] || 'auto').toLowerCase();
    if (laneSetting === 'bridge') return true;
    if (laneSetting === 'cloud' || laneSetting === 'local') return false;
    return mode === 'offload' || mode === 'smart';
}

function createWebBridgeHub() {
    let config = loadBridgeConfig();
    let appCtx = { getInbox: () => ({}), setInbox: null, onToast: null };
    const listeners = new Set();

    // Active transport handles
    let hubPeer = null;
    let clientMqtt = null;
    let clientWs = null;
    let clientKeepAlive = null;
    let clientReconnectTimer = null;
    let clientReconnectAttempt = 0;
    let clientManualClose = false;
    let keepAliveTimer = null;

    // Pending Hub -> Mobile RPCs
    const pendingChat = new Map();
    const pendingOob = new Map();
    const pendingImage = new Map();
    const pendingTts = new Map();

    // Mobile active abort tracking
    const mobileAbortMap = new Map();

    let state = {
        mode: isWebBridgeHost() ? 'hub' : 'mobile',
        transport: 'none', // 'mqtt_wss' | 'ws' | 'none'
        broker: '',
        listening: false,
        connected: false,
        syncing: false,
        lastSyncAt: config.lastSyncAt || 0,
        lastSyncSummary: '',
        lastSeenAt: 0,
        error: '',
        hostName: '',
        hubKind: '',
        peer: null, // { deviceId, deviceName, appOrigin, appVersion, llmEngines[], imageModels[], ttsVoices[], exposeLlm, exposeGpu, exposeTts, autoSync }
        logs: [],
    };

    function emit() {
        const snap = getSnapshot();
        for (const fn of listeners) {
            try { fn(snap); } catch { /* ignore */ }
        }
    }

    function addLog(text) {
        const entry = { time: nowTimeLabel(), text: String(text || '').slice(0, 220) };
        state = { ...state, logs: [...state.logs.slice(-(MAX_LOGS - 1)), entry] };
        emit();
    }

    function setState(patch) {
        state = { ...state, ...patch };
        emit();
    }

    function getSnapshot() {
        return {
            ...state,
            config,
            pairingCode: config.hubConfig?.pairingCode || '',
            hubName: config.hubConfig?.hubName || (isWebBridgeHost() ? 'GachaSwipe.com' : 'GachaSwipe Mobile'),
            offloadMode: config.computeOffload?.mode || 'smart',
        };
    }

    function subscribe(fn) {
        if (typeof fn !== 'function') return () => {};
        listeners.add(fn);
        return () => listeners.delete(fn);
    }

    function getConfig() {
        return config;
    }

    function updateConfig(mutator) {
        config = typeof mutator === 'function' ? mutator(config) : { ...config, ...mutator };
        saveBridgeConfig(config);
        emit();
        return config;
    }

    function bindAppContext(ctx = {}) {
        appCtx = { ...appCtx, ...ctx };
    }

    function failAllPending(reason = 'Mobile bridge disconnected') {
        const err = new Error(reason);
        for (const [id, job] of pendingChat.entries()) {
            pendingChat.delete(id);
            job.cleanup?.();
            job.reject(err);
        }
        for (const [id, job] of pendingOob.entries()) {
            pendingOob.delete(id);
            job.cleanup?.();
            job.reject(err);
        }
        for (const [id, job] of pendingImage.entries()) {
            pendingImage.delete(id);
            job.cleanup?.();
            job.reject(err);
        }
        for (const [id, job] of pendingTts.entries()) {
            pendingTts.delete(id);
            job.cleanup?.();
            job.reject(err);
        }
    }

    function sendHubJson(obj) {
        if (!hubPeer || !hubPeer.isConnected()) return Promise.resolve(false);
        return hubPeer.sendJson(obj);
    }

    function sendClientJson(obj) {
        if (clientMqtt && clientMqtt.isConnected()) return clientMqtt.sendJson(obj);
        if (clientWs && clientWs.readyState === 1) {
            try {
                clientWs.send(JSON.stringify(obj));
                return Promise.resolve(true);
            } catch {
                return Promise.resolve(false);
            }
        }
        return Promise.resolve(false);
    }

    function isAnyOpen() {
        if (hubPeer && hubPeer.isConnected()) return true;
        if (clientMqtt && clientMqtt.isConnected()) return true;
        if (clientWs && clientWs.readyState === 1) return true;
        return false;
    }

    function sendActiveJson(obj) {
        return state.mode === 'hub' ? sendHubJson(obj) : sendClientJson(obj);
    }

    // ─── SoulSync Bundle Build & Merge (both Hub and Mobile) ─────────────────
    async function buildHydratedSoulBundle() {
        const rawInbox = typeof appCtx.getInbox === 'function' ? (appCtx.getInbox() || {}) : {};
        const hydrated = { ...rawInbox };
        for (const [chatId, chat] of Object.entries(hydrated)) {
            if (!chat || chat.isGroup || !chat.waifu) continue;
            try {
                const waifuId = chat.waifu.id || chatId;
                const synced = await MemoryRouter.syncMemoriesForCharacter(waifuId, chat.memories || [], {
                    pushLocalToLayla: true,
                    waifuName: chat.waifu.name || '',
                    sessionId: chatId,
                });
                hydrated[chatId] = { ...chat, memories: synced };
            } catch { /* preserve existing */ }
        }
        const appOrigin = isWebBridgeHost() ? 'gachaswipe-web' : 'gachaswipe';
        return {
            bundle: buildSoulSyncBundleV2({
                characters: buildRecordsFromInbox(hydrated, appOrigin),
                deviceId: config.deviceId,
                appOrigin,
                includeThreads: false,
            }),
            hydratedInbox: hydrated,
        };
    }

    async function mergeIncomingSoulBundle(remoteBundle) {
        if (!remoteBundle?.characters) return { updatedCount: 0, addedCount: 0 };
        const appOrigin = isWebBridgeHost() ? 'gachaswipe-web' : 'gachaswipe';
        const curInbox = typeof appCtx.getInbox === 'function' ? (appCtx.getInbox() || {}) : {};
        const localBundle = buildSoulSyncBundleV2({
            characters: buildRecordsFromInbox(curInbox, appOrigin),
            deviceId: config.deviceId,
            appOrigin,
            includeThreads: false,
        });
        const merged = mergeSoulSyncBundlesV2(localBundle, remoteBundle);
        const { nextInbox, updatedCount, addedCount } = mergeSoulBundleIntoInbox(curInbox, merged);

        for (const [chatId, chat] of Object.entries(nextInbox)) {
            if (!chat || chat.isGroup || !chat.waifu) continue;
            try {
                const waifuId = chat.waifu.id || chatId;
                const reconciled = await MemoryRouter.syncMemoriesForCharacter(waifuId, chat.memories || [], {
                    pushLocalToLayla: true,
                    waifuName: chat.waifu.name || '',
                    sessionId: chatId,
                });
                nextInbox[chatId] = { ...chat, memories: reconciled };
            } catch { /* keep merged */ }
        }
        if (typeof appCtx.setInbox === 'function') {
            appCtx.setInbox(nextInbox);
        }
        const now = Date.now();
        config = { ...config, lastSyncAt: now };
        saveBridgeConfig(config);
        return { updatedCount, addedCount };
    }

    async function syncNow({ replyExpected = true } = {}) {
        if (!isAnyOpen()) {
            addLog('Cannot sync — bridge not connected.');
            return { ok: false, error: 'Bridge not connected' };
        }
        setState({ syncing: true });
        addLog('Starting bidirectional Soul & Memory sync...');
        try {
            const { bundle } = await buildHydratedSoulBundle();
            const count = Object.keys(bundle.characters || {}).length;
            await sendActiveJson({
                type: BRIDGE_MSG.SOUL_SYNC_BUNDLE,
                bundle,
                replyExpected,
                ts: Date.now(),
            });
            addLog(`Sent ${count} soul(s) over encrypted bridge.`);
            return { ok: true, count };
        } catch (err) {
            setState({ syncing: false });
            addLog(`Sync error: ${err?.message || err}`);
            return { ok: false, error: String(err?.message || err) };
        }
    }

    // ─── Hub Incoming Message Handler (GachaSwipe-Web) ──────────────────────
    function handleHubMessage(msg) {
        if (!msg || typeof msg !== 'object') return;
        setState({ lastSeenAt: Date.now() });

        switch (msg.type) {
            case BRIDGE_MSG.PING:
                sendHubJson({ type: BRIDGE_MSG.PONG, ts: Date.now() });
                return;
            case BRIDGE_MSG.PONG:
                return;
            case BRIDGE_MSG.HELLO: {
                const peer = {
                    deviceId: String(msg.deviceId || '').slice(0, 64),
                    deviceName: String(msg.deviceName || 'Mobile Companion').slice(0, 64),
                    appOrigin: String(msg.appOrigin || 'gachachat').slice(0, 32),
                    appVersion: String(msg.appVersion || '').slice(0, 32),
                    llmEngines: normalizeModelNameList(msg.llmEngines),
                    imageModels: normalizeModelNameList(msg.imageModels),
                    ttsVoices: extractVoiceList(msg.ttsVoices),
                    exposeLlm: msg.exposeLlm !== false,
                    exposeGpu: msg.exposeGpu !== false,
                    exposeTts: msg.exposeTts !== false,
                    autoSync: msg.autoSync !== false,
                };
                setState({ connected: true, peer, error: '' });
                addLog(`Linked with ${peer.deviceName} (${peer.llmEngines.length} LLM · ${peer.imageModels.length} Img · ${peer.ttsVoices.length} TTS).`);
                appCtx.onToast?.(`📡 Bridge linked: ${peer.deviceName}`);
                sendHubJson({
                    type: BRIDGE_MSG.HOST_HELLO,
                    hostName: config.hubConfig?.hubName || 'GachaSwipe.com',
                    hubKind: 'gachaswipe-web',
                    appVersion: '2.9.2',
                    autoSync: config.autoSync !== false,
                    ts: Date.now(),
                });
                if (config.autoSync !== false && peer.autoSync !== false) {
                    syncNow({ replyExpected: true }).catch(() => {});
                }
                return;
            }
            case BRIDGE_MSG.RPC_CHAT_DELTA: {
                const job = pendingChat.get(String(msg.requestId || ''));
                if (!job) return;
                const delta = String(msg.delta || '');
                if (!delta) return;
                job.fullText += delta;
                try { job.onDelta?.(delta); } catch { /* ignore */ }
                return;
            }
            case BRIDGE_MSG.RPC_CHAT_DONE: {
                const reqId = String(msg.requestId || '');
                const job = pendingChat.get(reqId);
                if (!job) return;
                pendingChat.delete(reqId);
                job.cleanup?.();
                const fullText = job.fullText || String(msg.rawText || '');
                job.resolve({ fullText, model: String(msg.model || job.engine || 'mobile-bridge') });
                return;
            }
            case BRIDGE_MSG.RPC_CHAT_ERROR: {
                const reqId = String(msg.requestId || '');
                const job = pendingChat.get(reqId);
                if (!job) return;
                pendingChat.delete(reqId);
                job.cleanup?.();
                job.reject(new Error(String(msg.error || 'Mobile LLM error')));
                return;
            }
            case BRIDGE_MSG.RPC_OOB_RESULT: {
                const reqId = String(msg.requestId || '');
                const job = pendingOob.get(reqId);
                if (!job) return;
                pendingOob.delete(reqId);
                job.cleanup?.();
                if (msg.ok) job.resolve({ text: String(msg.text || '') });
                else job.reject(new Error(String(msg.error || 'Mobile OOB error')));
                return;
            }
            case BRIDGE_MSG.RPC_IMAGE_PROGRESS: {
                const job = pendingImage.get(String(msg.requestId || ''));
                if (!job) return;
                try {
                    job.onProgress?.(
                        String(msg.status || 'Rendering on mobile...'),
                        Number(msg.step) || 0,
                        Number(msg.totalSteps) || 0,
                        msg.details || null,
                    );
                } catch { /* ignore */ }
                return;
            }
            case BRIDGE_MSG.RPC_IMAGE_RESULT: {
                const reqId = String(msg.requestId || '');
                const job = pendingImage.get(reqId);
                if (!job) return;
                pendingImage.delete(reqId);
                job.cleanup?.();
                if (msg.ok && msg.image) {
                    job.resolve({ image: String(msg.image), modelId: String(msg.modelId || '') });
                    addLog(`IMAGE_GEN received (${reqId}).`);
                } else {
                    job.reject(new Error(String(msg.error || 'Mobile image gen failed')));
                }
                return;
            }
            case BRIDGE_MSG.RPC_TTS_RESULT: {
                const reqId = String(msg.requestId || '');
                const job = pendingTts.get(reqId);
                if (!job) return;
                pendingTts.delete(reqId);
                job.cleanup?.();
                if (msg.ok && msg.audioBase64) {
                    job.resolve({ audioBase64: String(msg.audioBase64), mime: String(msg.mime || 'audio/wav') });
                } else {
                    job.reject(new Error(String(msg.error || 'Mobile TTS failed')));
                }
                return;
            }
            case BRIDGE_MSG.SOUL_SYNC_REQUEST: {
                syncNow({ replyExpected: false }).catch(() => {});
                return;
            }
            case BRIDGE_MSG.SOUL_SYNC_BUNDLE: {
                mergeIncomingSoulBundle(msg.bundle)
                    .then(async ({ updatedCount, addedCount }) => {
                        const summary = `${updatedCount} merged · ${addedCount} added`;
                        setState({ syncing: false, lastSyncAt: Date.now(), lastSyncSummary: summary });
                        addLog(`SoulSync merged: ${summary}`);
                        await sendHubJson({ type: BRIDGE_MSG.SOUL_SYNC_ACK, updatedCount, addedCount, ts: Date.now() });
                        if (msg.replyExpected) {
                            const { bundle } = await buildHydratedSoulBundle();
                            await sendHubJson({ type: BRIDGE_MSG.SOUL_SYNC_BUNDLE, bundle, replyExpected: false, ts: Date.now() });
                        }
                    })
                    .catch((err) => {
                        setState({ syncing: false });
                        addLog(`SoulSync merge error: ${err?.message || err}`);
                    });
                return;
            }
            case BRIDGE_MSG.SOUL_SYNC_ACK: {
                const summary = `${Number(msg.updatedCount) || 0} merged · ${Number(msg.addedCount) || 0} added`;
                setState({ syncing: false, lastSyncAt: Date.now(), lastSyncSummary: summary });
                addLog(`Peer acknowledged sync (${summary}).`);
                return;
            }
            default:
                return;
        }
    }

    // ─── Hub Controls (GachaSwipe-Web) ──────────────────────────────────────
    function startHub() {
        const code = normalizePairingCode(config.hubConfig?.pairingCode) || generateBridgePairingCode();
        if (config.hubConfig?.pairingCode !== code) {
            config = { ...config, hubConfig: { ...config.hubConfig, pairingCode: code } };
            saveBridgeConfig(config);
        }
        if (hubPeer) {
            hubPeer.connect();
            return;
        }
        setState({ mode: 'hub', transport: 'mqtt_wss', error: '' });
        addLog(`Starting GachaSwipe.com Bridge Hub (${code})...`);
        hubPeer = createMqttBridgePeer({
            role: 'hub',
            pairingCode: code,
            onOpen: ({ broker }) => {
                setState({ listening: true, broker, error: '' });
                addLog(`Relay listening (${broker.replace(/^wss:\/\//, '')}). Scan QR to link phone.`);
                if (!keepAliveTimer) {
                    keepAliveTimer = setInterval(() => {
                        if (state.connected) sendHubJson({ type: BRIDGE_MSG.PING, ts: Date.now() });
                    }, 22_000);
                }
            },
            onMessage: handleHubMessage,
            onClose: ({ manual }) => {
                if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
                const wasConnected = state.connected;
                setState({ listening: false, connected: false, peer: null, syncing: false });
                if (wasConnected) failAllPending('Mobile device disconnected');
                if (manual) addLog('Bridge Hub paused.');
                else addLog('Relay connection dropped — auto-reconnecting...');
            },
            onError: (err) => {
                setState({ error: String(err?.message || err) });
                addLog(`Bridge notice: ${err?.message || err}`);
            },
        });
        hubPeer.connect();
    }

    function stopHub() {
        if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
        if (hubPeer) {
            hubPeer.disconnect();
            hubPeer = null;
        }
        failAllPending('Bridge Hub stopped');
        setState({ listening: false, connected: false, peer: null, syncing: false, transport: 'none' });
    }

    function disconnectPeer() {
        if (state.mode === 'hub') {
            failAllPending('Disconnected peer');
            setState({ connected: false, peer: null, syncing: false });
            addLog('Peer disconnected. Rotating relay or waiting for reconnect.');
        } else {
            disconnectClient();
        }
    }

    function rotatePairingCode() {
        const nextCode = generateBridgePairingCode();
        config = {
            ...config,
            hubConfig: { ...config.hubConfig, pairingCode: nextCode },
        };
        saveBridgeConfig(config);
        addLog(`Rotated pairing code → ${nextCode}`);
        if (state.mode === 'hub') {
            stopHub();
            if (config.bridgeEnabled !== false) startHub();
        } else {
            emit();
        }
        return nextCode;
    }

    // ─── Hub -> Mobile RPC Callers ──────────────────────────────────────────
    function makeReqId(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    }

    function requestChatStream({ messages = [], engine = '', temperature = 0.85, maxTokens = 1500, signal = null, onDelta = null, timeoutMs = 120_000 } = {}) {
        if (!state.connected || !hubPeer?.isConnected()) {
            return Promise.reject(new Error('Mobile bridge not connected'));
        }
        const requestId = makeReqId('llm');
        return new Promise((resolve, reject) => {
            if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
            let timer = setTimeout(() => {
                if (!pendingChat.has(requestId)) return;
                pendingChat.delete(requestId);
                cleanup();
                reject(new Error('Mobile LLM timed out'));
            }, timeoutMs);
            const onAbort = () => {
                if (!pendingChat.has(requestId)) return;
                pendingChat.delete(requestId);
                cleanup();
                sendHubJson({ type: BRIDGE_MSG.RPC_ABORT, requestId });
                reject(new DOMException('Aborted', 'AbortError'));
            };
            const cleanup = () => {
                if (timer) { clearTimeout(timer); timer = null; }
                signal?.removeEventListener?.('abort', onAbort);
            };
            signal?.addEventListener?.('abort', onAbort, { once: true });
            pendingChat.set(requestId, { fullText: '', engine, onDelta, resolve, reject, cleanup });
            const cleanEngine = engine && !engine.startsWith('bridge:') ? engine : (config.selectedMobileLlm || '');
            sendHubJson({
                type: BRIDGE_MSG.RPC_CHAT_STREAM,
                requestId,
                messages,
                engine: cleanEngine,
                sampler: { temperature, maxTokens },
            }).then((sent) => {
                if (!sent && pendingChat.has(requestId)) {
                    pendingChat.delete(requestId);
                    cleanup();
                    reject(new Error('Failed to send LLM RPC over bridge'));
                }
            });
            addLog(`LLM RPC → ${state.peer?.deviceName || 'Phone'}${cleanEngine ? ` (${cleanEngine})` : ''}`);
        });
    }

    function requestOobAsk({ message = '', messages = null, imageBase64 = '', temperature = 0.4, maxTokens = 1200, signal = null, timeoutMs = 90_000 } = {}) {
        if (!state.connected || !hubPeer?.isConnected()) {
            return Promise.reject(new Error('Mobile bridge not connected'));
        }
        const requestId = makeReqId('oob');
        return new Promise((resolve, reject) => {
            if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
            let timer = setTimeout(() => {
                if (!pendingOob.has(requestId)) return;
                pendingOob.delete(requestId);
                cleanup();
                reject(new Error('Mobile OOB timed out'));
            }, timeoutMs);
            const onAbort = () => {
                if (!pendingOob.has(requestId)) return;
                pendingOob.delete(requestId);
                cleanup();
                sendHubJson({ type: BRIDGE_MSG.RPC_ABORT, requestId });
                reject(new DOMException('Aborted', 'AbortError'));
            };
            const cleanup = () => {
                if (timer) { clearTimeout(timer); timer = null; }
                signal?.removeEventListener?.('abort', onAbort);
            };
            signal?.addEventListener?.('abort', onAbort, { once: true });
            pendingOob.set(requestId, { resolve, reject, cleanup });
            sendHubJson({
                type: BRIDGE_MSG.RPC_OOB_ASK,
                requestId,
                message,
                messages,
                imageBase64: imageBase64 || undefined,
                temperature,
                maxTokens,
            }).then((sent) => {
                if (!sent && pendingOob.has(requestId)) {
                    pendingOob.delete(requestId);
                    cleanup();
                    reject(new Error('Failed to send OOB RPC over bridge'));
                }
            });
            addLog(`OOB RPC → ${state.peer?.deviceName || 'Phone'}`);
        });
    }

    function requestImageGen({ prompt = '', negativePrompt = '', modelId = '', aspectRatio = '9:16', onProgress = null, signal = null, timeoutMs = 240_000 } = {}) {
        if (!state.connected || !hubPeer?.isConnected()) {
            return Promise.reject(new Error('Mobile bridge not connected'));
        }
        const requestId = makeReqId('img');
        return new Promise((resolve, reject) => {
            if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
            let timer = setTimeout(() => {
                if (!pendingImage.has(requestId)) return;
                pendingImage.delete(requestId);
                cleanup();
                reject(new Error('Mobile image generation timed out'));
            }, timeoutMs);
            const onAbort = () => {
                if (!pendingImage.has(requestId)) return;
                pendingImage.delete(requestId);
                cleanup();
                sendHubJson({ type: BRIDGE_MSG.RPC_ABORT, requestId });
                reject(new DOMException('Aborted', 'AbortError'));
            };
            const cleanup = () => {
                if (timer) { clearTimeout(timer); timer = null; }
                signal?.removeEventListener?.('abort', onAbort);
            };
            signal?.addEventListener?.('abort', onAbort, { once: true });
            pendingImage.set(requestId, { onProgress, resolve, reject, cleanup });
            const cleanModel = modelId && !modelId.startsWith('bridge:') ? modelId : (config.selectedMobileImage || 'auto');
            sendHubJson({
                type: BRIDGE_MSG.RPC_IMAGE_GEN,
                requestId,
                prompt,
                negativePrompt,
                modelId: cleanModel,
                aspectRatio,
            }).then((sent) => {
                if (!sent && pendingImage.has(requestId)) {
                    pendingImage.delete(requestId);
                    cleanup();
                    reject(new Error('Failed to send IMAGE_GEN RPC over bridge'));
                }
            });
            addLog(`IMAGE_GEN RPC → ${state.peer?.deviceName || 'Phone'}: ${String(prompt).slice(0, 40)}...`);
        });
    }

    function requestTtsGen({ voiceId = '', text = '', signal = null, timeoutMs = 60_000 } = {}) {
        if (!state.connected || !hubPeer?.isConnected()) {
            return Promise.reject(new Error('Mobile bridge not connected'));
        }
        const requestId = makeReqId('tts');
        return new Promise((resolve, reject) => {
            if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
            let timer = setTimeout(() => {
                if (!pendingTts.has(requestId)) return;
                pendingTts.delete(requestId);
                cleanup();
                reject(new Error('Mobile TTS timed out'));
            }, timeoutMs);
            const onAbort = () => {
                if (!pendingTts.has(requestId)) return;
                pendingTts.delete(requestId);
                cleanup();
                reject(new DOMException('Aborted', 'AbortError'));
            };
            const cleanup = () => {
                if (timer) { clearTimeout(timer); timer = null; }
                signal?.removeEventListener?.('abort', onAbort);
            };
            signal?.addEventListener?.('abort', onAbort, { once: true });
            pendingTts.set(requestId, { resolve, reject, cleanup });
            sendHubJson({
                type: BRIDGE_MSG.RPC_TTS_GEN,
                requestId,
                voiceId: voiceId || config.selectedMobileTts || '',
                text,
            }).then((sent) => {
                if (!sent && pendingTts.has(requestId)) {
                    pendingTts.delete(requestId);
                    cleanup();
                    reject(new Error('Failed to send TTS RPC over bridge'));
                }
            });
            addLog(`TTS RPC → ${state.peer?.deviceName || 'Phone'}`);
        });
    }

    // ─── Mobile Client Mode (GachaSwipe on Layla) ───────────────────────────
    async function gatherLaylaCapabilities() {
        const layla = typeof window !== 'undefined' ? window.layla : null;
        let llmEngines = [];
        let imageModels = [];
        let ttsVoices = [];
        if (layla?.chat?.getInferenceEngines) {
            try { llmEngines = normalizeModelNameList(await layla.chat.getInferenceEngines()); } catch { /* ignore */ }
        }
        if (layla?.images?.getImageGenerationModels) {
            try { imageModels = normalizeModelNameList(await layla.images.getImageGenerationModels()); } catch { /* ignore */ }
        }
        if (layla?.tts?.getVoices) {
            try { ttsVoices = extractVoiceList(await layla.tts.getVoices()); } catch { /* ignore */ }
        }
        return { llmEngines, imageModels, ttsVoices };
    }

    async function sendClientHello() {
        const caps = await gatherLaylaCapabilities();
        await sendClientJson({
            type: BRIDGE_MSG.HELLO,
            deviceId: config.deviceId,
            deviceName: 'GachaSwipe (Layla)',
            appOrigin: 'gachaswipe',
            appVersion: '2.9.2',
            scope: 'all',
            autoSync: config.autoSync !== false,
            exposeLlm: config.exposeLlm !== false,
            exposeGpu: config.exposeGpu !== false,
            exposeTts: config.exposeTts !== false,
            ...caps,
        });
    }

    async function handleClientMessage(msg) {
        if (!msg || typeof msg !== 'object') return;
        const layla = typeof window !== 'undefined' ? window.layla : null;
        setState({ lastSeenAt: Date.now() });

        switch (msg.type) {
            case BRIDGE_MSG.PING:
                sendClientJson({ type: BRIDGE_MSG.PONG, ts: Date.now() });
                return;
            case BRIDGE_MSG.PONG:
                return;
            case BRIDGE_MSG.HOST_HELLO: {
                const hostName = String(msg.hostName || 'Bridge Hub');
                const hubKind = String(msg.hubKind || 'vscode-den');
                setState({ connected: true, hostName, hubKind, error: '' });
                addLog(`Linked with ${hostName}.`);
                appCtx.onToast?.(`📡 Linked with ${hostName}`);
                if (config.clientTarget?.host) {
                    const target = config.clientTarget;
                    const nextConns = upsertBridgeConnection(config.bridgeConnections || [], {
                        name: hostName,
                        pairingCode: target.pairingCode,
                        routes: [normalizeRouteEntry({
                            type: target.routeType || (isMqttBridgeTarget(target) ? 'mqtt_wss' : 'lan'),
                            host: target.host,
                            port: target.port || 8794,
                        }, 0)],
                        lastConnectedAt: Date.now(),
                        preserveExistingName: true,
                    });
                    config = { ...config, bridgeConnections: nextConns };
                    saveBridgeConfig(config);
                }
                if (config.autoSync !== false && msg.autoSync !== false) {
                    syncNow({ replyExpected: true }).catch(() => {});
                }
                return;
            }
            case BRIDGE_MSG.SYNC_MANIFEST: {
                if (config.autoSync !== false && !state.syncing) {
                    syncNow({ replyExpected: false }).catch(() => {});
                }
                return;
            }
            case BRIDGE_MSG.RPC_ABORT: {
                const ctrl = mobileAbortMap.get(String(msg.requestId || ''));
                if (ctrl) {
                    mobileAbortMap.delete(String(msg.requestId || ''));
                    try { ctrl.abort(); } catch { /* ignore */ }
                }
                return;
            }
            case BRIDGE_MSG.RPC_CHAT_STREAM: {
                if (config.exposeLlm === false || !layla?.chat?.completions) {
                    await sendClientJson({ type: BRIDGE_MSG.RPC_CHAT_ERROR, requestId: msg.requestId, error: 'Phone LLM relay disabled' });
                    return;
                }
                const requestId = String(msg.requestId || '');
                const ctrl = new AbortController();
                mobileAbortMap.set(requestId, ctrl);
                addLog(`LLM RPC from ${state.hostName || 'Hub'}`);
                try {
                    const reqEngine = String(msg.engine || '').trim();
                    if (reqEngine && reqEngine !== 'Default (Auto)' && layla.chat.setInferenceEngine) {
                        try { await layla.chat.setInferenceEngine(reqEngine); } catch { /* keep active */ }
                    }
                    let rawText = '';
                    if (typeof layla.chat.completions.stream === 'function') {
                        const stream = await layla.chat.completions.stream({
                            messages: msg.messages || [],
                            model: reqEngine || undefined,
                            temperature: msg.sampler?.temperature ?? 0.85,
                            max_tokens: msg.sampler?.maxTokens || 1500,
                            signal: ctrl.signal,
                        });
                        if (stream && typeof stream[Symbol.asyncIterator] === 'function') {
                            for await (const part of stream) {
                                if (ctrl.signal.aborted) break;
                                const delta = extractStreamText(part);
                                if (delta) {
                                    rawText += delta;
                                    await sendClientJson({ type: BRIDGE_MSG.RPC_CHAT_DELTA, requestId, delta });
                                }
                            }
                        } else {
                            rawText = extractStreamText(stream);
                            if (rawText) await sendClientJson({ type: BRIDGE_MSG.RPC_CHAT_DELTA, requestId, delta: rawText });
                        }
                    } else {
                        const res = await layla.chat.completions.create({
                            messages: msg.messages || [],
                            model: reqEngine || undefined,
                            temperature: msg.sampler?.temperature ?? 0.85,
                            max_tokens: msg.sampler?.maxTokens || 1500,
                            signal: ctrl.signal,
                        });
                        rawText = res?.choices?.[0]?.message?.content || '';
                        if (rawText) await sendClientJson({ type: BRIDGE_MSG.RPC_CHAT_DELTA, requestId, delta: rawText });
                    }
                    await sendClientJson({
                        type: BRIDGE_MSG.RPC_CHAT_DONE,
                        requestId,
                        rawText,
                        model: reqEngine || 'layla-mobile',
                    });
                } catch (err) {
                    await sendClientJson({
                        type: BRIDGE_MSG.RPC_CHAT_ERROR,
                        requestId,
                        error: String(err?.message || err),
                    });
                } finally {
                    mobileAbortMap.delete(requestId);
                }
                return;
            }
            case BRIDGE_MSG.RPC_OOB_ASK: {
                if (config.exposeLlm === false || !layla) {
                    await sendClientJson({ type: BRIDGE_MSG.RPC_OOB_RESULT, requestId: msg.requestId, ok: false, error: 'Phone LLM relay disabled' });
                    return;
                }
                const requestId = String(msg.requestId || '');
                const ctrl = new AbortController();
                mobileAbortMap.set(requestId, ctrl);
                addLog(`OOB RPC from ${state.hostName || 'Hub'}`);
                try {
                    let text = '';
                    if (typeof layla.contextual?.sendOutOfBandMessage === 'function' && msg.message) {
                        text = await layla.contextual.sendOutOfBandMessage(msg.message, {
                            imageBase64: msg.imageBase64 || undefined,
                            signal: ctrl.signal,
                        });
                    } else if (typeof layla.chat?.completions?.create === 'function') {
                        const msgs = Array.isArray(msg.messages) && msg.messages.length > 0
                            ? msg.messages
                            : [{ role: 'user', content: String(msg.message || '') }];
                        const res = await layla.chat.completions.create({
                            messages: msgs,
                            temperature: msg.temperature ?? 0.4,
                            max_tokens: msg.maxTokens || 1200,
                            signal: ctrl.signal,
                        });
                        text = res?.choices?.[0]?.message?.content || '';
                    }
                    await sendClientJson({ type: BRIDGE_MSG.RPC_OOB_RESULT, requestId, ok: true, text: String(text || '') });
                } catch (err) {
                    await sendClientJson({ type: BRIDGE_MSG.RPC_OOB_RESULT, requestId, ok: false, error: String(err?.message || err) });
                } finally {
                    mobileAbortMap.delete(requestId);
                }
                return;
            }
            case BRIDGE_MSG.RPC_IMAGE_GEN: {
                if (config.exposeGpu === false || !layla?.images?.generateImage) {
                    await sendClientJson({ type: BRIDGE_MSG.RPC_IMAGE_RESULT, requestId: msg.requestId, ok: false, error: 'Phone GPU relay disabled' });
                    return;
                }
                const requestId = String(msg.requestId || '');
                const ctrl = new AbortController();
                mobileAbortMap.set(requestId, ctrl);
                addLog(`IMAGE_GEN RPC: ${String(msg.prompt || '').slice(0, 40)}...`);
                try {
                    const modelOpt = msg.modelId && msg.modelId !== 'auto' ? msg.modelId : undefined;
                    const res = await layla.images.generateImage(
                        String(msg.prompt || ''),
                        (status, step, totalSteps) => {
                            sendClientJson({
                                type: BRIDGE_MSG.RPC_IMAGE_PROGRESS,
                                requestId,
                                status: String(status || 'Rendering...'),
                                step: Number(step) || 0,
                                totalSteps: Number(totalSteps) || 0,
                            });
                        },
                        { aspectRatio: msg.aspectRatio || '9:16', negativePrompt: msg.negativePrompt || '' },
                        modelOpt,
                        { signal: ctrl.signal },
                    );
                    const dataUrl = typeof res === 'string' ? res : (res?.image || res?.dataUrl || '');
                    if (!dataUrl) throw new Error('Layla image generation returned empty image');
                    await sendClientJson({
                        type: BRIDGE_MSG.RPC_IMAGE_RESULT,
                        requestId,
                        ok: true,
                        image: dataUrl,
                        modelId: modelOpt || '',
                    });
                    addLog(`IMAGE_GEN done (${requestId}).`);
                } catch (err) {
                    await sendClientJson({
                        type: BRIDGE_MSG.RPC_IMAGE_RESULT,
                        requestId,
                        ok: false,
                        error: String(err?.message || err),
                    });
                    addLog(`IMAGE_GEN error: ${err?.message || err}`);
                } finally {
                    mobileAbortMap.delete(requestId);
                }
                return;
            }
            case BRIDGE_MSG.RPC_TTS_GEN: {
                if (config.exposeTts === false || !layla?.tts?.generateVoiceToFile) {
                    await sendClientJson({ type: BRIDGE_MSG.RPC_TTS_RESULT, requestId: msg.requestId, ok: false, error: 'Phone TTS relay disabled' });
                    return;
                }
                const requestId = String(msg.requestId || '');
                addLog(`TTS RPC from ${state.hostName || 'Hub'}`);
                try {
                    const gen = await layla.tts.generateVoiceToFile(msg.voiceId || '', String(msg.text || ''));
                    if (!gen?.success || !gen?.filename) {
                        throw new Error(gen?.error || 'TTS generation failed');
                    }
                    let audioBase64 = '';
                    if (layla.utils?.readFile) {
                        const rf = await layla.utils.readFile(gen.filename);
                        audioBase64 = rf?.content_base64 || rf?.data || '';
                    }
                    if (!audioBase64 && typeof gen.audioBase64 === 'string') {
                        audioBase64 = gen.audioBase64;
                    }
                    if (!audioBase64 && typeof fetch === 'function' && gen.url) {
                        const r = await fetch(gen.url);
                        audioBase64 = arrayBufferToBase64(await r.arrayBuffer());
                    }
                    if (!audioBase64) throw new Error('Could not read synthesized TTS audio');
                    await sendClientJson({
                        type: BRIDGE_MSG.RPC_TTS_RESULT,
                        requestId,
                        ok: true,
                        audioBase64,
                        mime: gen.mime || 'audio/wav',
                    });
                } catch (err) {
                    await sendClientJson({
                        type: BRIDGE_MSG.RPC_TTS_RESULT,
                        requestId,
                        ok: false,
                        error: String(err?.message || err),
                    });
                }
                return;
            }
            case BRIDGE_MSG.SOUL_SYNC_REQUEST: {
                syncNow({ replyExpected: false }).catch(() => {});
                return;
            }
            case BRIDGE_MSG.SOUL_SYNC_BUNDLE: {
                mergeIncomingSoulBundle(msg.bundle)
                    .then(async ({ updatedCount, addedCount }) => {
                        const summary = `${updatedCount} merged · ${addedCount} added`;
                        setState({ syncing: false, lastSyncAt: Date.now(), lastSyncSummary: summary });
                        addLog(`SoulSync merged: ${summary}`);
                        await sendClientJson({ type: BRIDGE_MSG.SOUL_SYNC_ACK, updatedCount, addedCount, ts: Date.now() });
                        if (msg.replyExpected) {
                            const { bundle } = await buildHydratedSoulBundle();
                            await sendClientJson({ type: BRIDGE_MSG.SOUL_SYNC_BUNDLE, bundle, replyExpected: false, ts: Date.now() });
                        }
                    })
                    .catch((err) => {
                        setState({ syncing: false });
                        addLog(`SoulSync merge error: ${err?.message || err}`);
                    });
                return;
            }
            case BRIDGE_MSG.SOUL_SYNC_ACK: {
                const summary = `${Number(msg.updatedCount) || 0} merged · ${Number(msg.addedCount) || 0} added`;
                setState({ syncing: false, lastSyncAt: Date.now(), lastSyncSummary: summary });
                addLog(`Hub acknowledged sync (${summary}).`);
                return;
            }
            default:
                return;
        }
    }

    function disconnectClient() {
        clientManualClose = true;
        if (clientReconnectTimer) { clearTimeout(clientReconnectTimer); clientReconnectTimer = null; }
        if (clientKeepAlive) { clearInterval(clientKeepAlive); clientKeepAlive = null; }
        if (clientMqtt) {
            clientMqtt.disconnect();
            clientMqtt = null;
        }
        if (clientWs) {
            try { clientWs.close(); } catch { /* ignore */ }
            clientWs = null;
        }
        setState({ connected: false, listening: false, syncing: false, transport: 'none', hostName: '', hubKind: '' });
    }

    function connectClient(targetOverride = null, { silent = false } = {}) {
        const target = targetOverride
            ? {
                host: String(targetOverride.host || '').trim(),
                port: Number(targetOverride.port) || 8794,
                pairingCode: normalizePairingCode(targetOverride.pairingCode) || '',
                routeType: String(targetOverride.routeType || targetOverride.type || '').trim(),
                hostName: String(targetOverride.hostName || targetOverride.name || '').trim(),
            }
            : { ...config.clientTarget };

        if (!target.pairingCode) {
            if (!silent) addLog('Enter or scan a valid pairing code (DEN-XXXX-XXXX).');
            return false;
        }

        const useMqtt = isMqttBridgeTarget(target);
        if (!useMqtt && !target.host) {
            if (!silent) addLog('Enter a Host IP or scan a QR code first.');
            return false;
        }

        if (targetOverride) {
            config = { ...config, clientTarget: target };
            saveBridgeConfig(config);
        }

        disconnectClient();
        clientManualClose = false;

        if (useMqtt) {
            setState({
                mode: 'mobile',
                transport: 'mqtt_wss',
                hostName: target.hostName || 'GachaSwipe.com',
                hubKind: 'gachaswipe-web',
                error: '',
            });
            addLog(`Connecting to GachaSwipe.com relay (${target.pairingCode})...`);
            clientMqtt = createMqttBridgePeer({
                role: 'mobile',
                pairingCode: target.pairingCode,
                onOpen: ({ broker }) => {
                    setState({ broker, connected: true, error: '' });
                    sendClientHello().catch(() => {});
                    if (!clientKeepAlive) {
                        clientKeepAlive = setInterval(() => {
                            if (clientMqtt?.isConnected()) sendClientJson({ type: BRIDGE_MSG.PING, ts: Date.now() });
                        }, 22_000);
                    }
                },
                onMessage: handleClientMessage,
                onClose: ({ manual }) => {
                    if (clientKeepAlive) { clearInterval(clientKeepAlive); clientKeepAlive = null; }
                    setState({ connected: false, syncing: false });
                    if (!manual) addLog('Relay link dropped — reconnecting...');
                },
                onError: (err) => {
                    setState({ error: String(err?.message || err) });
                    if (!silent) addLog(`Bridge notice: ${err?.message || err}`);
                },
            });
            clientMqtt.connect();
            return true;
        }

        // Direct LAN / Tailscale WebSocket (VS Code Den)
        const rawHost = target.host;
        const base = /^wss?:\/\//i.test(rawHost) ? rawHost : `ws://${rawHost}${/:\d+(?:\/|$)/.test(rawHost) ? '' : `:${target.port || 8794}`}`;
        let wsUrl;
        try {
            const u = new URL(base);
            u.searchParams.set('token', target.pairingCode);
            wsUrl = u.toString();
        } catch {
            addLog('Invalid WebSocket host URL.');
            return false;
        }
        setState({ mode: 'mobile', transport: 'ws', hostName: target.hostName || rawHost, hubKind: 'vscode-den', error: '' });
        addLog(`Connecting to ${rawHost}:${target.port || 8794}...`);
        try {
            const ws = new WebSocket(wsUrl);
            clientWs = ws;
            ws.onopen = () => {
                if (clientWs !== ws) return;
                clientReconnectAttempt = 0;
                setState({ connected: true, error: '' });
                sendClientHello().catch(() => {});
                if (!clientKeepAlive) {
                    clientKeepAlive = setInterval(() => {
                        if (clientWs === ws && ws.readyState === 1) {
                            sendClientJson({ type: BRIDGE_MSG.PING, ts: Date.now() });
                        }
                    }, 25_000);
                }
            };
            ws.onmessage = (ev) => {
                if (clientWs !== ws) return;
                try {
                    const msg = JSON.parse(String(ev.data || ''));
                    handleClientMessage(msg);
                } catch { /* ignore */ }
            };
            ws.onerror = () => {
                if (clientWs === ws && !silent) addLog('WebSocket error — check IP, port & Wi-Fi.');
            };
            ws.onclose = () => {
                if (clientWs !== ws) return;
                clientWs = null;
                if (clientKeepAlive) { clearInterval(clientKeepAlive); clientKeepAlive = null; }
                setState({ connected: false, syncing: false });
                if (!clientManualClose && config.autoConnect !== false) {
                    const delay = Math.min(30_000, 2000 * Math.pow(1.8, clientReconnectAttempt++));
                    clientReconnectTimer = setTimeout(() => {
                        clientReconnectTimer = null;
                        if (!clientManualClose) connectClient(null, { silent: true });
                    }, delay);
                }
            };
            return true;
        } catch (err) {
            if (!silent) addLog(`Bridge WS error: ${err?.message || err}`);
            return false;
        }
    }

    function shouldOffloadLane(lane) {
        return shouldOffloadLanePure({ snapshot: state, config, lane });
    }

    return {
        getSnapshot,
        subscribe,
        getConfig,
        updateConfig,
        bindAppContext,
        addLog,
        startHub,
        stopHub,
        disconnectPeer,
        rotatePairingCode,
        connectClient,
        disconnectClient,
        syncNow,
        shouldOffloadLane,
        requestChatStream,
        requestOobAsk,
        requestImageGen,
        requestTtsGen,
        isConnected: () => Boolean(state.connected),
    };
}

export const webBridgeHub = createWebBridgeHub();
