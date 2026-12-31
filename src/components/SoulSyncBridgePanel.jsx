/**
 * ✨ MIKA'S SOULSYNC v2 & SMART BRIDGE PANEL ✨
 *
 * Shared UI mounted inside DATA_MANAGEMENT (App.jsx) on both GachaSwipe (Layla)
 * and GachaSwipe-Web. Provides:
 *   1. > SOULSYNC_V2 // 4-APP_SYNC (AES-256-GCM v2 over MQTT-WSS, non-destructive,
 *      FULL untruncated memories/journal/lorebook, opaque extensions.gachaswipe).
 *   2. > SMART_BRIDGE // COMPUTE_OFFLOAD (Smart Auto-Adjusting QR, Saved
 *      Multi-Connection Manager with Add/Edit/Delete/Reorder + Auto-Connect
 *      network failover, and bidirectional Smart Compute Offload toggle).
 *
 * Persists device-local settings under localStorage (`gachaswipe_soul_bridge_v1`)
 * so zero SQLite schema migrations are required on either platform.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import {
    generateSoulSyncCode,
    normalizeSoulSyncCode,
} from '../utils/sync/cloudSoulSync.js';
import {
    buildCanonicalSoulCharacterRecord,
    buildSoulSyncBundleV2,
    mergeSoulSyncBundlesV2,
    applySoulRecordToGachaSwipeWaifu,
    pushSoulBundleMqtt,
    pullSoulBundleMqtt,
} from '../utils/sync/soulSyncV2.js';
import {
    ROUTE_TYPES,
    normalizePairingCode,
    normalizeRouteEntry,
    rankRoutesForPlatform,
    buildSmartPairingUri,
    parseSmartPairingUri,
    upsertBridgeConnection,
    renameBridgeConnection,
    removeBridgeConnection,
    reorderBridgeRoute,
    resolveComputeRoute,
} from '../utils/bridgeConnector.js';
import { MemoryRouter } from '../utils/MemoryRouter.js';

const STORAGE_KEY = 'gachaswipe_soul_bridge_v1';
const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ROUTE_LABELS = {
    tailscale_wss: 'Tailscale HTTPS',
    custom_wss: 'Custom WSS',
    tailscale: 'Tailscale IP',
    lan: 'Home LAN',
    localhost: 'Localhost',
    mqtt_wss: 'MQTT-WSS',
};

const QR_MODES = [
    { id: 'auto', label: 'AUTO' },
    { id: 'tailscale_wss', label: 'TS HTTPS' },
    { id: 'tailscale', label: 'TS IP' },
    { id: 'lan', label: 'HOME LAN' },
    { id: 'localhost', label: 'LOCAL' },
];

const OFFLOAD_MODES = [
    { id: 'smart', label: 'SMART AUTO' },
    { id: 'offload', label: 'PREFER REMOTE' },
    { id: 'local', label: 'LOCAL ONLY' },
    { id: 'cloud', label: 'CLOUD' },
];

const OFFLOAD_LANES = [
    { id: 'llm', label: 'LLM' },
    { id: 'oob', label: 'OOB' },
    { id: 'image', label: 'IMAGE' },
    { id: 'tts', label: 'TTS' },
];

const CARD_STYLE = {
    flexDirection: 'column',
    alignItems: 'flex-start',
    border: '1px solid rgba(0, 229, 255, 0.25)',
    background: 'rgba(6, 10, 20, 0.55)',
    marginBottom: '12px',
    gap: '10px',
};

const INPUT_STYLE = {
    width: '100%',
    padding: '8px 10px',
    background: 'rgba(0, 0, 0, 0.45)',
    border: '1px solid rgba(0, 229, 255, 0.3)',
    borderRadius: '4px',
    color: '#EBE3D6',
    fontFamily: MONO,
    fontSize: '11px',
    boxSizing: 'border-box',
};

const BTN_BASE = {
    padding: '8px 10px',
    borderRadius: '4px',
    fontFamily: MONO,
    fontSize: '10px',
    fontWeight: 'bold',
    letterSpacing: '0.05em',
    cursor: 'pointer',
    border: '1px solid rgba(0, 229, 255, 0.45)',
    color: '#00E5FF',
    background: 'rgba(0, 229, 255, 0.08)',
};

const PINK_BTN = {
    ...BTN_BASE,
    borderColor: 'rgba(255, 42, 133, 0.5)',
    color: '#FF2A85',
    background: 'rgba(255, 42, 133, 0.08)',
};

const VIOLET_BTN = {
    ...BTN_BASE,
    borderColor: 'rgba(181, 51, 255, 0.5)',
    color: '#D580FF',
    background: 'rgba(181, 51, 255, 0.1)',
};

function generateHubPairingCode() {
    const bytes = new Uint8Array(8);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    let body = '';
    for (let i = 0; i < 8; i += 1) body += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
    return `DEN-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

function isWebPlatform() {
    try {
        if (typeof window === 'undefined') return false;
        const h = String(window.location?.hostname || '').toLowerCase();
        return h === 'gachaswipe.com' || h.endsWith('.gachaswipe.com') || h.endsWith('.vercel.app') || Boolean(window.__GACHASWIPE_WEB__);
    } catch {
        return false;
    }
}

function detectIsHttps() {
    try {
        return typeof window !== 'undefined' && window.location?.protocol === 'https:';
    } catch {
        return false;
    }
}

function createDefaultState() {
    const rand = Math.random().toString(36).slice(2, 8);
    return {
        syncCode: '',
        deviceId: `gs_${Date.now().toString(36)}_${rand}`,
        lastSyncAt: 0,
        qrNetworkMode: 'auto',
        computeOffload: {
            mode: 'smart',
            preferredPeerId: '',
            lanes: { llm: 'auto', oob: 'auto', image: 'auto', tts: 'auto' },
        },
        bridgeConnections: [],
        hubConfig: {
            hubId: `hub_${rand}`,
            hubName: isWebPlatform() ? 'GachaSwipe-Web' : 'GachaSwipe Mobile',
            pairingCode: generateHubPairingCode(),
            mqttChannel: '',
            routes: [
                normalizeRouteEntry({ type: 'localhost', host: '127.0.0.1', port: 8794, label: 'Localhost' }, 0),
            ],
        },
    };
}

function loadState() {
    const fallback = createDefaultState();
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        return {
            ...fallback,
            ...parsed,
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
                routes: Array.isArray(parsed.hubConfig?.routes) && parsed.hubConfig.routes.length > 0
                    ? parsed.hubConfig.routes
                    : fallback.hubConfig.routes,
            },
        };
    } catch {
        return fallback;
    }
}

function saveState(next) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Storage quota / restricted context — keep working in memory.
    }
}

function copyText(text) {
    try {
        if (navigator?.clipboard?.writeText) {
            return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
        }
    } catch {
        // Fallback below
    }
    try {
        const el = document.createElement('textarea');
        el.value = text;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        return Promise.resolve(true);
    } catch {
        return Promise.resolve(false);
    }
}

function routeToHealthUrl(route) {
    if (!route || route.type === 'mqtt_wss') return '';
    const raw = String(route.url || '').trim();
    if (raw) {
        if (/^wss:\/\//i.test(raw)) return `${raw.replace(/^wss:\/\//i, 'https://').replace(/\/+$/, '')}/health`;
        if (/^ws:\/\//i.test(raw)) return `${raw.replace(/^ws:\/\//i, 'http://').replace(/\/+$/, '')}/health`;
        if (/^https?:\/\//i.test(raw)) return `${raw.replace(/\/+$/, '')}/health`;
    }
    const host = String(route.host || '').trim();
    if (!host) return '';
    const port = Number(route.port) || (route.type === 'tailscale_wss' || route.type === 'custom_wss' ? 443 : 8794);
    const scheme = (route.type === 'tailscale_wss' || route.type === 'custom_wss') ? 'https' : 'http';
    const portPart = (scheme === 'https' && port === 443) || (scheme === 'http' && port === 80) ? '' : `:${port}`;
    return `${scheme}://${host}${portPart}/health`;
}

function buildQrMatrix(text) {
    const payload = String(text || '').trim();
    if (!payload) return null;
    try {
        const qr = qrcode(0, 'M');
        qr.addData(payload);
        qr.make();
        const size = qr.getModuleCount();
        const darkCells = [];
        for (let r = 0; r < size; r += 1) {
            for (let c = 0; c < size; c += 1) {
                if (qr.isDark(r, c)) darkCells.push([r, c]);
            }
        }
        return { size, darkCells };
    } catch {
        return null;
    }
}

function buildRecordsFromInbox(inbox = {}, appOrigin = 'gachaswipe') {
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

function mergeSoulBundleIntoInbox(prevInbox = {}, mergedBundle = {}) {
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

async function probeRouteHealth(route, timeoutMs = 2500) {
    const url = routeToHealthUrl(route);
    if (!url) return { ok: false, skipped: true, reason: 'relay_fallback', url: '' };
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    const started = Date.now();
    try {
        const res = await fetch(url, { method: 'GET', signal: ctrl ? ctrl.signal : undefined });
        const ms = Date.now() - started;
        if (res.ok) return { ok: true, ms, url, status: res.status };
        return { ok: false, ms, url, reason: `HTTP ${res.status}` };
    } catch (err) {
        return {
            ok: false,
            ms: Date.now() - started,
            url,
            reason: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err),
        };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export function SoulSyncBridgePanel({ inbox, setInbox, t }) {
    const [cfg, setCfg] = useState(() => loadState());
    const [syncBusy, setSyncBusy] = useState(false);
    const [syncStatus, setSyncStatus] = useState('');
    const [bridgeStatus, setBridgeStatus] = useState('');
    const [uriInput, setUriInput] = useState('');
    const [showQr, setShowQr] = useState(false);
    const [qrTargetId, setQrTargetId] = useState('__hub__');
    const [showAddForm, setShowAddForm] = useState(false);
    const [editingId, setEditingId] = useState('');
    const [renamingId, setRenamingId] = useState('');
    const [renameDraft, setRenameDraft] = useState('');
    const [connectingId, setConnectingId] = useState('');
    const [probeResults, setProbeResults] = useState({});
    const [draftConn, setDraftConn] = useState({
        name: '',
        host: '',
        port: '8794',
        pairingCode: '',
        routeType: 'lan',
    });
    const [draftRoute, setDraftRoute] = useState({ type: 'lan', host: '', port: '8794' });

    const tr = useCallback((k, fb) => (typeof t === 'function' ? t(k, fb) : fb), [t]);

    useEffect(() => {
        saveState(cfg);
    }, [cfg]);

    const patchCfg = useCallback((updater) => {
        setCfg((prev) => (typeof updater === 'function' ? updater(prev) : { ...prev, ...updater }));
    }, []);

    const charCount = useMemo(
        () => Object.values(inbox || {}).filter((c) => c && !c.isGroup && c.waifu).length,
        [inbox],
    );

    const activeQrSource = useMemo(() => {
        if (qrTargetId !== '__hub__') {
            const match = cfg.bridgeConnections.find((c) => c.id === qrTargetId);
            if (match) return match;
        }
        return cfg.hubConfig;
    }, [qrTargetId, cfg.bridgeConnections, cfg.hubConfig]);

    const smartQr = useMemo(() => {
        const code = normalizePairingCode(activeQrSource?.pairingCode || '') || cfg.hubConfig.pairingCode;
        const routes = Array.isArray(activeQrSource?.routes) ? activeQrSource.routes : [];
        if (routes.length === 0) return null;
        return buildSmartPairingUri({
            hubId: activeQrSource.id || activeQrSource.hubId || 'hub_local',
            hubName: activeQrSource.name || activeQrSource.hubName || 'GachaSwipe',
            code,
            routes,
            mqttChannel: activeQrSource.mqttChannel || '',
            overrideMode: cfg.qrNetworkMode || 'auto',
            forHttpsClient: detectIsHttps(),
        });
    }, [activeQrSource, cfg.hubConfig.pairingCode, cfg.qrNetworkMode]);

    const qrMatrix = useMemo(() => (showQr && smartQr?.uri ? buildQrMatrix(smartQr.uri) : null), [showQr, smartQr]);

    const offloadPeers = useMemo(
        () => cfg.bridgeConnections
            .filter((c) => c.enabled !== false)
            .map((c) => ({
                deviceId: c.id,
                deviceName: c.name,
                hardwareTier: /pc|desktop|den|gpu/i.test(c.name) ? 'desktop-gpu' : 'mobile-lite',
                expose: { llm: true, oob: true, image: true, tts: true },
                llmEngines: ['remote'],
                imageModels: ['remote'],
                ttsVoices: ['remote'],
            })),
        [cfg.bridgeConnections],
    );

    const laneResolutions = useMemo(() => {
        const localTier = isWebPlatform() ? 'mobile-lite' : 'mobile-lite';
        const out = {};
        for (const lane of OFFLOAD_LANES) {
            out[lane.id] = resolveComputeRoute({
                offloadConfig: cfg.computeOffload,
                peers: offloadPeers,
                localHardwareTier: localTier,
                lane: lane.id,
                perchanceReady: false,
            });
        }
        return out;
    }, [cfg.computeOffload, offloadPeers]);

    // ── SoulSync v2 handlers ─────────────────────────────────────────────────
    const handleGenerateSoulCode = useCallback(() => {
        const code = generateSoulSyncCode();
        patchCfg({ syncCode: code });
        setSyncStatus(`> GENERATED ${code} — paste the same code on your other 3 apps.`);
    }, [patchCfg]);

    const handlePushSouls = useCallback(async () => {
        const code = normalizeSoulSyncCode(cfg.syncCode, { allowPassphrase: true });
        if (!code) {
            setSyncStatus('! Enter or generate a valid SOUL-XXXX-XXXX code first.');
            return;
        }
        setSyncBusy(true);
        setSyncStatus('> ENCRYPTING & PUSHING FULL SOULS (NO TRUNCATION)...');
        try {
            const appOrigin = isWebPlatform() ? 'gachaswipe-web' : 'gachaswipe';
            // Hydrate ALL characters from MemoryRouter (Layla LTM + SQLite fallback_ltm) before pushing
            const hydratedInbox = { ...(inbox || {}) };
            for (const [chatId, chat] of Object.entries(hydratedInbox)) {
                if (!chat || chat.isGroup || !chat.waifu) continue;
                try {
                    const waifuId = chat.waifu.id || chatId;
                    const synced = await MemoryRouter.syncMemoriesForCharacter(waifuId, chat.memories || [], {
                        pushLocalToLayla: true,
                        waifuName: chat.waifu.name || '',
                        sessionId: chatId,
                    });
                    hydratedInbox[chatId] = { ...chat, memories: synced };
                } catch { /* keep existing memories */ }
            }
            if (typeof setInbox === 'function') setInbox(hydratedInbox);
            const characters = buildRecordsFromInbox(hydratedInbox, appOrigin);
            const bundle = buildSoulSyncBundleV2({
                characters,
                deviceId: cfg.deviceId,
                appOrigin,
                includeThreads: false,
            });
            const res = await pushSoulBundleMqtt({ bundle, syncCode: code });
            patchCfg({ lastSyncAt: Date.now() });
            setSyncStatus(`> PUSH_OK — ${characters.length} soul(s) · ${res.bytes} bytes encrypted (AES-256-GCM v2).`);
        } catch (err) {
            setSyncStatus(`! PUSH_FAILED: ${String(err?.message || err)}`);
        } finally {
            setSyncBusy(false);
        }
    }, [cfg.syncCode, cfg.deviceId, inbox, setInbox, patchCfg]);

    const handlePullSouls = useCallback(async () => {
        const code = normalizeSoulSyncCode(cfg.syncCode, { allowPassphrase: true });
        if (!code) {
            setSyncStatus('! Enter or generate a valid SOUL-XXXX-XXXX code first.');
            return;
        }
        setSyncBusy(true);
        setSyncStatus('> PULLING RETAINED SOULSYNC v2 BUNDLE...');
        try {
            const res = await pullSoulBundleMqtt({ syncCode: code });
            if (!res?.bundle) {
                setSyncStatus('> PULL_EMPTY — nothing retained on that code yet. Push from another app first.');
                return;
            }
            const appOrigin = isWebPlatform() ? 'gachaswipe-web' : 'gachaswipe';
            const localBundle = buildSoulSyncBundleV2({
                characters: buildRecordsFromInbox(inbox, appOrigin),
                deviceId: cfg.deviceId,
                appOrigin,
                includeThreads: false,
            });
            const merged = mergeSoulSyncBundlesV2(localBundle, res.bundle);
            const { nextInbox, updatedCount, addedCount } = mergeSoulBundleIntoInbox(inbox, merged);
            // Reconcile pulled memories into SQLite fallback_ltm AND up into Layla LTM (dedup-safe)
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
                } catch { /* keep merged memories in state */ }
            }
            if (typeof setInbox === 'function') setInbox(nextInbox);
            patchCfg({ lastSyncAt: Date.now() });
            setSyncStatus(`> PULL_OK — ${updatedCount} merged · ${addedCount} added (full memories synced to LTM).`);
        } catch (err) {
            setSyncStatus(`! PULL_FAILED: ${String(err?.message || err)}`);
        } finally {
            setSyncBusy(false);
        }
    }, [cfg.syncCode, cfg.deviceId, inbox, setInbox, patchCfg]);

    // ── Bridge Multi-Connection Manager handlers (auto-save on link) ────────
    const handleAutoConnectOne = useCallback(async (conn) => {
        if (!conn) return false;
        setConnectingId(conn.id);
        const ranked = rankRoutesForPlatform(conn.routes || [], { isSecureHttps: detectIsHttps() });
        const tried = [];
        let winner = null;
        for (const r of ranked) {
            const res = await probeRouteHealth(r, 2500);
            tried.push(`${ROUTE_LABELS[r.type] || r.type}: ${res.ok ? `OK ${res.ms}ms` : (res.skipped ? 'relay' : res.reason)}`);
            if (res.ok) {
                winner = { route: r, ms: res.ms };
                break;
            }
        }
        setProbeResults((prev) => ({
            ...prev,
            [conn.id]: { ok: Boolean(winner), label: winner ? `${ROUTE_LABELS[winner.route.type] || winner.route.type} · ${winner.ms}ms` : 'offline', tried },
        }));
        if (winner) {
            patchCfg((prev) => ({
                ...prev,
                bridgeConnections: upsertBridgeConnection(prev.bridgeConnections, {
                    ...conn,
                    lastGoodRouteId: winner.route.id,
                    lastConnectedAt: Date.now(),
                    preserveExistingName: true,
                }),
            }));
            setBridgeStatus(`> CONNECTED & SAVED "${conn.name}" via ${ROUTE_LABELS[winner.route.type] || winner.route.type} (${winner.ms}ms).`);
        } else {
            setBridgeStatus(`! "${conn.name}" unreachable — tried: ${tried.join(' · ')}`);
        }
        setConnectingId('');
        return Boolean(winner);
    }, [patchCfg]);

    const handleImportUri = useCallback(async () => {
        const parsed = parseSmartPairingUri(uriInput);
        if (!parsed) {
            setBridgeStatus('! Invalid pairing URI. Expected gachachat://pair?..., den://pair?..., ws://..., or JSON.');
            return;
        }
        const savedConn = { ...parsed, lastConnectedAt: Date.now(), preserveExistingName: true };
        patchCfg((prev) => ({
            ...prev,
            bridgeConnections: upsertBridgeConnection(prev.bridgeConnections, savedConn),
        }));
        setUriInput('');
        setQrTargetId(parsed.id);
        setBridgeStatus(`> AUTO-SAVED "${parsed.name}" (${parsed.routes.length} route(s)) — probing...`);
        await handleAutoConnectOne(savedConn);
    }, [uriInput, patchCfg, handleAutoConnectOne]);

    const handleQuickConnect = useCallback(async () => {
        const host = String(draftConn.host || '').trim();
        if (!host) {
            setBridgeStatus('! Enter a host or URL (e.g. 192.168.1.42 or my-pc.ts.net).');
            return;
        }
        const port = Math.max(1, Math.min(65535, Number(draftConn.port) || 8794));
        const code = normalizePairingCode(draftConn.pairingCode) || generateHubPairingCode();
        const route = normalizeRouteEntry({ type: draftConn.routeType, host, port }, 0);
        const entry = {
            id: `hub_${Date.now().toString(36)}`,
            name: String(draftConn.name || host).trim().slice(0, 48),
            pairingCode: code,
            routes: [route],
            enabled: true,
        };
        const ok = await handleAutoConnectOne(entry);
        if (ok) {
            setDraftConn({ name: '', host: '', port: '8794', pairingCode: '', routeType: 'lan' });
            setShowAddForm(false);
            setQrTargetId(entry.id);
        }
    }, [draftConn, handleAutoConnectOne]);

    const handleDeleteConnection = useCallback((connId, connName) => {
        patchCfg((prev) => ({
            ...prev,
            bridgeConnections: removeBridgeConnection(prev.bridgeConnections, connId),
        }));
        if (qrTargetId === connId) setQrTargetId('__hub__');
        if (editingId === connId) setEditingId('');
        if (renamingId === connId) setRenamingId('');
        setBridgeStatus(`> DELETED "${connName}".`);
    }, [patchCfg, qrTargetId, editingId, renamingId]);

    const handleAutoConnectAll = useCallback(async () => {
        const list = cfg.bridgeConnections.filter((c) => c.enabled !== false);
        if (list.length === 0) {
            setBridgeStatus('! No saved bridge connections yet — import a Smart QR URI or add one.');
            return;
        }
        setBridgeStatus(`> AUTO-CONNECTING across ${list.length} saved connection(s)...`);
        for (const conn of list) {
            const ok = await handleAutoConnectOne(conn);
            if (ok) return;
        }
    }, [cfg.bridgeConnections, handleAutoConnectOne]);

    const handleUpdateConn = useCallback((connId, mutator) => {
        patchCfg((prev) => ({
            ...prev,
            bridgeConnections: prev.bridgeConnections.map((c) => (c.id === connId ? mutator(c) : c)),
        }));
    }, [patchCfg]);

    return (
        <div className="list-item" style={CARD_STYLE}>
            {/* ── SECTION A: SOULSYNC v2 ───────────────────────────────────── */}
            <div style={{ width: '100%' }}>
                <div style={{ fontWeight: 'bold', color: '#00E5FF', fontFamily: MONO, letterSpacing: '0.1em', fontSize: '12px', marginBottom: '4px' }}>
                    {tr('soulsync_v2_title', '> SOULSYNC_V2 // 4-APP_SYNC')}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--text-dim)', fontFamily: MONO, lineHeight: 1.4, marginBottom: '8px' }}>
                    {tr('soulsync_v2_desc', '// Non-destructive AES-256-GCM v2 sync across GachaSwipe, GachaSwipe-Web, GachaChat & MIKA’s Den. Full untruncated memories + opaque gamification extensions.')}
                </div>
                <div style={{ display: 'flex', gap: '6px', width: '100%', marginBottom: '6px' }}>
                    <input
                        type="text"
                        value={cfg.syncCode}
                        onChange={(e) => patchCfg({ syncCode: e.target.value })}
                        placeholder="SOUL-XXXX-XXXX"
                        style={{ ...INPUT_STYLE, flex: 1 }}
                    />
                    <button type="button" onClick={handleGenerateSoulCode} style={VIOLET_BTN}>GEN</button>
                    <button
                        type="button"
                        onClick={async () => {
                            if (!cfg.syncCode) return;
                            const ok = await copyText(cfg.syncCode);
                            setSyncStatus(ok ? `> COPIED ${cfg.syncCode}` : '! Copy failed.');
                        }}
                        style={BTN_BASE}
                    >
                        COPY
                    </button>
                </div>
                <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                    <button type="button" disabled={syncBusy} onClick={handlePushSouls} style={{ ...BTN_BASE, flex: 1, opacity: syncBusy ? 0.55 : 1 }}>
                        {syncBusy ? '...' : `PUSH SOULS (${charCount})`}
                    </button>
                    <button type="button" disabled={syncBusy} onClick={handlePullSouls} style={{ ...PINK_BTN, flex: 1, opacity: syncBusy ? 0.55 : 1 }}>
                        {syncBusy ? '...' : 'PULL & MERGE'}
                    </button>
                </div>
                {syncStatus && (
                    <div style={{ marginTop: '6px', fontSize: '10px', fontFamily: MONO, color: syncStatus.startsWith('!') ? '#FF6B9D' : '#00E5FF', lineHeight: 1.4, wordBreak: 'break-word' }}>
                        {syncStatus}
                    </div>
                )}
                {cfg.lastSyncAt > 0 && (
                    <div style={{ marginTop: '2px', fontSize: '9px', fontFamily: MONO, color: 'var(--text-dim)' }}>
                        Last SoulSync: {new Date(cfg.lastSyncAt).toLocaleString()}
                    </div>
                )}
            </div>

            <div style={{ width: '100%', height: '1px', background: 'rgba(0, 229, 255, 0.16)', margin: '2px 0' }} />

            {/* ── SECTION B: COMPUTE OFFLOAD TOGGLE ────────────────────────── */}
            <div style={{ width: '100%' }}>
                <div style={{ fontWeight: 'bold', color: '#FF2A85', fontFamily: MONO, letterSpacing: '0.1em', fontSize: '12px', marginBottom: '4px' }}>
                    {tr('compute_offload_title', '> COMPUTE_OFFLOAD // SMART_ROUTER')}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '8px' }}>
                    {OFFLOAD_MODES.map((m) => {
                        const active = cfg.computeOffload.mode === m.id;
                        return (
                            <button
                                key={m.id}
                                type="button"
                                onClick={() => patchCfg((prev) => ({ ...prev, computeOffload: { ...prev.computeOffload, mode: m.id } }))}
                                style={{
                                    ...BTN_BASE,
                                    padding: '5px 8px',
                                    fontSize: '9px',
                                    borderColor: active ? '#FF2A85' : 'rgba(255,255,255,0.18)',
                                    color: active ? '#FF2A85' : 'var(--text-dim)',
                                    background: active ? 'rgba(255, 42, 133, 0.16)' : 'rgba(0,0,0,0.3)',
                                }}
                            >
                                {m.label}
                            </button>
                        );
                    })}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '6px' }}>
                    {OFFLOAD_LANES.map((lane) => {
                        const res = laneResolutions[lane.id];
                        return (
                            <div key={lane.id} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                <span style={{ fontSize: '9px', fontFamily: MONO, color: '#00E5FF' }}>{lane.label}</span>
                                <select
                                    value={cfg.computeOffload.lanes[lane.id] || 'auto'}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        patchCfg((prev) => ({
                                            ...prev,
                                            computeOffload: {
                                                ...prev.computeOffload,
                                                lanes: { ...prev.computeOffload.lanes, [lane.id]: val },
                                            },
                                        }));
                                    }}
                                    style={{ ...INPUT_STYLE, padding: '4px 4px', fontSize: '9px' }}
                                >
                                    <option value="auto">auto</option>
                                    <option value="local">local</option>
                                    <option value="cloud">cloud</option>
                                    {cfg.bridgeConnections.map((c) => (
                                        <option key={c.id} value={c.id}>{c.name.slice(0, 12)}</option>
                                    ))}
                                </select>
                                <span style={{ fontSize: '8px', fontFamily: MONO, color: 'var(--text-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    → {res?.peerName || res?.target || 'local'}
                                </span>
                            </div>
                        );
                    })}
                </div>
            </div>

            <div style={{ width: '100%', height: '1px', background: 'rgba(255, 42, 133, 0.16)', margin: '2px 0' }} />

            {/* ── SECTION C: SMART QR & MULTI-CONNECTION MANAGER ───────────── */}
            <div style={{ width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginBottom: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 'bold', color: '#D580FF', fontFamily: MONO, letterSpacing: '0.08em', fontSize: '11px' }}>
                        {tr('smart_bridge_title', '> SMART_QR_&_CONNECTIONS')}
                    </span>
                    <div style={{ display: 'flex', gap: '4px' }}>
                        <button type="button" onClick={() => setShowQr((v) => !v)} style={{ ...VIOLET_BTN, padding: '5px 8px', fontSize: '9px' }}>
                            {showQr ? 'HIDE QR' : 'SHOW QR'}
                        </button>
                        <button type="button" onClick={handleAutoConnectAll} style={{ ...BTN_BASE, padding: '5px 8px', fontSize: '9px' }}>
                            AUTO-CONNECT
                        </button>
                    </div>
                </div>

                {showQr && (
                    <div style={{ padding: '10px', borderRadius: '6px', border: '1px dashed rgba(181, 51, 255, 0.45)', background: 'rgba(0,0,0,0.4)', marginBottom: '8px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '6px' }}>
                            {QR_MODES.map((m) => {
                                const active = cfg.qrNetworkMode === m.id;
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => patchCfg({ qrNetworkMode: m.id })}
                                        style={{
                                            ...BTN_BASE,
                                            padding: '4px 6px',
                                            fontSize: '9px',
                                            borderColor: active ? '#00E5FF' : 'rgba(255,255,255,0.16)',
                                            color: active ? '#00E5FF' : 'var(--text-dim)',
                                            background: active ? 'rgba(0,229,255,0.16)' : 'transparent',
                                        }}
                                    >
                                        {m.label}
                                    </button>
                                );
                            })}
                        </div>
                        <div style={{ marginBottom: '6px' }}>
                            <select value={qrTargetId} onChange={(e) => setQrTargetId(e.target.value)} style={{ ...INPUT_STYLE, fontSize: '10px', padding: '5px 8px' }}>
                                <option value="__hub__">This Device Hub ({cfg.hubConfig.hubName})</option>
                                {cfg.bridgeConnections.map((c) => (
                                    <option key={c.id} value={c.id}>Saved: {c.name}</option>
                                ))}
                            </select>
                        </div>
                        {qrMatrix ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                                <div style={{ background: '#FFFFFF', padding: '8px', borderRadius: '6px', lineHeight: 0 }}>
                                    <svg
                                        width="160"
                                        height="160"
                                        viewBox={`0 0 ${qrMatrix.size} ${qrMatrix.size}`}
                                        shapeRendering="crispEdges"
                                        role="img"
                                        aria-label="Smart Bridge Pairing QR"
                                    >
                                        <rect width={qrMatrix.size} height={qrMatrix.size} fill="#FFFFFF" />
                                        {qrMatrix.darkCells.map(([r, c]) => (
                                            <rect key={`${r}_${c}`} x={c} y={r} width="1" height="1" fill="#0A0B14" />
                                        ))}
                                    </svg>
                                </div>
                                <div style={{ fontSize: '9px', fontFamily: MONO, color: '#00E5FF', textAlign: 'center', wordBreak: 'break-all' }}>
                                    Primary: {ROUTE_LABELS[smartQr.primary.type] || smartQr.primary.type} ({smartQr.primary.host}:{smartQr.primary.port}) · {smartQr.routes.length} route(s) packed
                                </div>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        const ok = await copyText(smartQr.uri);
                                        setBridgeStatus(ok ? '> COPIED Smart Pairing URI.' : '! Copy failed.');
                                    }}
                                    style={{ ...BTN_BASE, padding: '5px 10px', fontSize: '9px' }}
                                >
                                    COPY PAIRING URI
                                </button>
                            </div>
                        ) : (
                            <div style={{ fontSize: '10px', fontFamily: MONO, color: 'var(--text-dim)' }}>
                                Add at least one route to generate a Smart QR.
                            </div>
                        )}
                    </div>
                )}

                {/* Import Smart URI */}
                <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                    <input
                        type="text"
                        value={uriInput}
                        onChange={(e) => setUriInput(e.target.value)}
                        placeholder="Paste gachachat://pair?... or den://pair?..."
                        style={{ ...INPUT_STYLE, flex: 1 }}
                    />
                    <button type="button" onClick={handleImportUri} style={VIOLET_BTN}>IMPORT</button>
                    <button type="button" onClick={() => setShowAddForm((v) => !v)} style={BTN_BASE}>
                        {showAddForm ? '×' : 'LINK'}
                    </button>
                </div>
                <div style={{ fontSize: '9px', fontFamily: MONO, color: 'var(--text-dim)', marginBottom: '6px' }}>
                    Connections auto-save whenever you link — rename or delete anytime.
                </div>

                {showAddForm && (
                    <div style={{ padding: '8px', borderRadius: '4px', border: '1px solid rgba(0,229,255,0.28)', background: 'rgba(0,0,0,0.35)', marginBottom: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <input
                            type="text"
                            placeholder="Label (optional, e.g. Gaming PC Den)"
                            value={draftConn.name}
                            onChange={(e) => setDraftConn((p) => ({ ...p, name: e.target.value }))}
                            style={INPUT_STYLE}
                        />
                        <div style={{ display: 'flex', gap: '6px' }}>
                            <input
                                type="text"
                                placeholder="Host or URL"
                                value={draftConn.host}
                                onChange={(e) => setDraftConn((p) => ({ ...p, host: e.target.value }))}
                                style={{ ...INPUT_STYLE, flex: 2 }}
                            />
                            <input
                                type="text"
                                placeholder="Port"
                                value={draftConn.port}
                                onChange={(e) => setDraftConn((p) => ({ ...p, port: e.target.value }))}
                                style={{ ...INPUT_STYLE, flex: 1 }}
                            />
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                            <select
                                value={draftConn.routeType}
                                onChange={(e) => setDraftConn((p) => ({ ...p, routeType: e.target.value }))}
                                style={{ ...INPUT_STYLE, flex: 1 }}
                            >
                                {ROUTE_TYPES.map((rt) => (
                                    <option key={rt} value={rt}>{ROUTE_LABELS[rt] || rt}</option>
                                ))}
                            </select>
                            <input
                                type="text"
                                placeholder="DEN-XXXX-XXXX (optional)"
                                value={draftConn.pairingCode}
                                onChange={(e) => setDraftConn((p) => ({ ...p, pairingCode: e.target.value }))}
                                style={{ ...INPUT_STYLE, flex: 1 }}
                            />
                        </div>
                        <button type="button" onClick={handleQuickConnect} style={BTN_BASE}>CONNECT &amp; AUTO-SAVE</button>
                    </div>
                )}

                {/* Saved Connections List */}
                {cfg.bridgeConnections.length === 0 ? (
                    <div style={{ fontSize: '10px', fontFamily: MONO, color: 'var(--text-dim)', padding: '6px 0' }}>
                        No saved connections yet. Paste a Smart QR URI or click LINK to connect — it saves automatically.
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {cfg.bridgeConnections.map((conn) => {
                            const isEditing = editingId === conn.id;
                            const isRenaming = renamingId === conn.id;
                            const probe = probeResults[conn.id];
                            return (
                                <div key={conn.id} style={{ padding: '8px', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(0,0,0,0.3)' }}>
                                    {isRenaming ? (
                                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                            <input
                                                type="text"
                                                value={renameDraft}
                                                onChange={(e) => setRenameDraft(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && renameDraft.trim()) {
                                                        patchCfg((prev) => ({
                                                            ...prev,
                                                            bridgeConnections: renameBridgeConnection(prev.bridgeConnections, conn.id, renameDraft),
                                                        }));
                                                        setRenamingId('');
                                                        setBridgeStatus(`> RENAMED to "${renameDraft.trim()}".`);
                                                    } else if (e.key === 'Escape') {
                                                        setRenamingId('');
                                                    }
                                                }}
                                                placeholder="Connection name"
                                                style={{ ...INPUT_STYLE, flex: 1, padding: '4px 6px', fontSize: '10px' }}
                                                autoFocus
                                            />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (!renameDraft.trim()) return;
                                                    patchCfg((prev) => ({
                                                        ...prev,
                                                        bridgeConnections: renameBridgeConnection(prev.bridgeConnections, conn.id, renameDraft),
                                                    }));
                                                    setRenamingId('');
                                                    setBridgeStatus(`> RENAMED to "${renameDraft.trim()}".`);
                                                }}
                                                style={{ ...BTN_BASE, padding: '4px 6px', fontSize: '9px' }}
                                            >
                                                SAVE
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setRenamingId('')}
                                                style={{ ...VIOLET_BTN, padding: '4px 6px', fontSize: '9px' }}
                                            >
                                                CANCEL
                                            </button>
                                        </div>
                                    ) : (
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                                            <div style={{ fontFamily: MONO, fontSize: '11px', color: '#EBE3D6', fontWeight: 'bold' }}>
                                                {conn.name}
                                                <span style={{ marginLeft: '6px', fontSize: '9px', color: probe?.ok ? '#00FF88' : 'var(--text-dim)' }}>
                                                    {probe ? `[${probe.label}]` : `${conn.routes?.length || 0} route(s)`}
                                                </span>
                                            </div>
                                            <div style={{ display: 'flex', gap: '4px' }}>
                                                <button
                                                    type="button"
                                                    disabled={connectingId === conn.id}
                                                    onClick={() => handleAutoConnectOne(conn)}
                                                    style={{ ...BTN_BASE, padding: '4px 6px', fontSize: '9px' }}
                                                >
                                                    {connectingId === conn.id ? '...' : 'CONNECT'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setRenamingId(conn.id);
                                                        setRenameDraft(conn.name || '');
                                                    }}
                                                    style={{ ...BTN_BASE, padding: '4px 6px', fontSize: '9px', borderColor: 'rgba(255,213,79,0.45)', color: '#FFD54F', background: 'rgba(255,213,79,0.08)' }}
                                                >
                                                    RENAME
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setEditingId(isEditing ? '' : conn.id)}
                                                    style={{ ...VIOLET_BTN, padding: '4px 6px', fontSize: '9px' }}
                                                >
                                                    {isEditing ? 'DONE' : 'ROUTES'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteConnection(conn.id, conn.name)}
                                                    style={{ ...PINK_BTN, padding: '4px 6px', fontSize: '9px' }}
                                                >
                                                    DEL
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {isEditing && (
                                        <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                            <div style={{ display: 'flex', gap: '6px' }}>
                                                <input
                                                    type="text"
                                                    value={conn.name}
                                                    onChange={(e) => handleUpdateConn(conn.id, (c) => ({ ...c, name: e.target.value }))}
                                                    placeholder="Name"
                                                    style={{ ...INPUT_STYLE, flex: 1 }}
                                                />
                                                <input
                                                    type="text"
                                                    value={conn.pairingCode || ''}
                                                    onChange={(e) => handleUpdateConn(conn.id, (c) => ({ ...c, pairingCode: e.target.value }))}
                                                    placeholder="DEN-XXXX-XXXX"
                                                    style={{ ...INPUT_STYLE, flex: 1 }}
                                                />
                                            </div>
                                            {(conn.routes || []).map((r, rIdx) => (
                                                <div key={r.id || rIdx} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontFamily: MONO, fontSize: '9px', color: 'var(--text-dim)' }}>
                                                    <span style={{ color: '#00E5FF', minWidth: '82px' }}>{ROUTE_LABELS[r.type] || r.type}</span>
                                                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.url || `${r.host}:${r.port}`}</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleUpdateConn(conn.id, (c) => reorderBridgeRoute(c, r.id, -1))}
                                                        style={{ ...BTN_BASE, padding: '2px 5px', fontSize: '9px' }}
                                                    >
                                                        ↑
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleUpdateConn(conn.id, (c) => reorderBridgeRoute(c, r.id, 1))}
                                                        style={{ ...BTN_BASE, padding: '2px 5px', fontSize: '9px' }}
                                                    >
                                                        ↓
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleUpdateConn(conn.id, (c) => ({ ...c, routes: (c.routes || []).filter((x) => x.id !== r.id) }))}
                                                        style={{ ...PINK_BTN, padding: '2px 5px', fontSize: '9px' }}
                                                    >
                                                        ×
                                                    </button>
                                                </div>
                                            ))}
                                            <div style={{ display: 'flex', gap: '4px' }}>
                                                <select
                                                    value={draftRoute.type}
                                                    onChange={(e) => setDraftRoute((p) => ({ ...p, type: e.target.value }))}
                                                    style={{ ...INPUT_STYLE, flex: 1, fontSize: '9px', padding: '4px' }}
                                                >
                                                    {ROUTE_TYPES.map((rt) => (
                                                        <option key={rt} value={rt}>{ROUTE_LABELS[rt] || rt}</option>
                                                    ))}
                                                </select>
                                                <input
                                                    type="text"
                                                    placeholder="Add host/URL"
                                                    value={draftRoute.host}
                                                    onChange={(e) => setDraftRoute((p) => ({ ...p, host: e.target.value }))}
                                                    style={{ ...INPUT_STYLE, flex: 2, fontSize: '9px', padding: '4px' }}
                                                />
                                                <input
                                                    type="text"
                                                    placeholder="Port"
                                                    value={draftRoute.port}
                                                    onChange={(e) => setDraftRoute((p) => ({ ...p, port: e.target.value }))}
                                                    style={{ ...INPUT_STYLE, width: '58px', flex: '0 0 auto', fontSize: '9px', padding: '4px' }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (!draftRoute.host.trim()) return;
                                                        const newRoute = normalizeRouteEntry({
                                                            type: draftRoute.type,
                                                            host: draftRoute.host.trim(),
                                                            port: Number(draftRoute.port) || 8794,
                                                        }, (conn.routes || []).length);
                                                        handleUpdateConn(conn.id, (c) => ({ ...c, routes: [...(c.routes || []), newRoute] }));
                                                        setDraftRoute({ type: 'lan', host: '', port: '8794' });
                                                    }}
                                                    style={{ ...BTN_BASE, padding: '4px 6px', fontSize: '9px' }}
                                                >
                                                    +
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}

                {bridgeStatus && (
                    <div style={{ marginTop: '6px', fontSize: '10px', fontFamily: MONO, color: bridgeStatus.startsWith('!') ? '#FF6B9D' : '#00E5FF', lineHeight: 1.4, wordBreak: 'break-word' }}>
                        {bridgeStatus}
                    </div>
                )}
            </div>
        </div>
    );
}
