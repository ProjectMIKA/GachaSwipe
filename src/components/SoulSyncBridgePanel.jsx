/**
 * ✨ MIKA'S LIVE BRIDGE HUB & SOULSYNC v2 PANEL ✨
 *
 * Mounted as a first-class top-level tab (`📡 BRIDGE`) in DesktopShell on
 * GachaSwipe-Web & GachaSwipe Desktop, AND inside Settings → `BRIDGE // SYNC`
 * on both mobile and desktop!
 *
 * Modes:
 *   • Web Hub (`isWeb === true`): Den-style built-in Bridge Server running over
 *     E2E AES-256-GCM encrypted MQTT-over-WSS. Displays an always-ready scannable
 *     Smart QR code, pairing code, live mobile capability badges, Compute Offload
 *     deck (LLM / OOB / Image GPU / TTS Voice → Phone vs Cloud), live telemetry
 *     log, Saved Connections, and SoulSync v2 off-link cloud snapshots.
 *   • Mobile Client (`isWeb === false`, Layla GachaSwipe): Prominent QR scanner
 *     button (scans GachaSwipe.com OR VS Code Den!), expose toggles (GPU / LLM /
 *     TTS), manual Host/Port/Code fallback, Saved Hub Connections, live telemetry
 *     log, and SoulSync v2 cloud sync.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import {
    generateSoulSyncCode,
    normalizeSoulSyncCode,
} from '../utils/sync/cloudSoulSync.js';
import {
    buildSoulSyncBundleV2,
    mergeSoulSyncBundlesV2,
    pushSoulBundleMqtt,
    pullSoulBundleMqtt,
} from '../utils/sync/soulSyncV2.js';
import {
    normalizePairingCode,
    normalizeRouteEntry,
    rankRoutesForPlatform,
    buildSmartPairingUri,
    parseSmartPairingUri,
    upsertBridgeConnection,
    renameBridgeConnection,
    removeBridgeConnection,
    reorderBridgeRoute,
} from '../utils/bridgeConnector.js';
import {
    webBridgeHub,
    isWebBridgeHost,
    isMqttBridgeTarget,
    buildRecordsFromInbox,
    mergeSoulBundleIntoInbox,
    shouldOffloadLanePure,
    generateBridgePairingCode,
} from '../utils/sync/webBridgeHub.js';
import { MemoryRouter } from '../utils/MemoryRouter.js';
import { QrScannerModal } from './QrScannerModal.jsx';
import { BridgeStandbyDeck } from './BridgeStandbyDeck.jsx';

const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

const ROUTE_LABELS = {
    tailscale_wss: 'Tailscale HTTPS',
    custom_wss: 'Custom WSS',
    tailscale: 'Tailscale IP',
    lan: 'Home LAN',
    localhost: 'Localhost',
    mqtt_wss: 'MQTT-WSS Relay',
};

const OFFLOAD_MODES = [
    { id: 'offload', label: 'OFFLOAD TO PHONE' },
    { id: 'smart', label: 'SMART AUTO' },
    { id: 'cloud', label: 'CLOUD ONLY' },
];

const OFFLOAD_LANES = [
    { id: 'llm', label: 'CHAT LLM' },
    { id: 'oob', label: 'OOB' },
    { id: 'image', label: 'IMAGE GPU' },
    { id: 'tts', label: 'TTS VOICE' },
];

const SECTION_TITLE_STYLE = {
    fontWeight: 'bold',
    fontFamily: MONO,
    letterSpacing: '0.1em',
    fontSize: '11px',
    marginBottom: '6px',
    color: '#00E5FF',
};

const CARD_STYLE = {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    border: '1px solid rgba(0, 229, 255, 0.28)',
    background: 'rgba(6, 10, 20, 0.72)',
    borderRadius: '8px',
    padding: '12px',
    gap: '10px',
    boxSizing: 'border-box',
    fontFamily: MONO,
};

const INPUT_STYLE = {
    width: '100%',
    padding: '8px 10px',
    background: 'rgba(0, 0, 0, 0.5)',
    border: '1px solid rgba(0, 229, 255, 0.32)',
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
    background: 'rgba(0, 229, 255, 0.1)',
};

const GREEN_BTN = {
    ...BTN_BASE,
    borderColor: 'rgba(0, 255, 157, 0.55)',
    color: '#00FF9D',
    background: 'rgba(0, 255, 157, 0.12)',
};

const PINK_BTN = {
    ...BTN_BASE,
    borderColor: 'rgba(255, 42, 133, 0.5)',
    color: '#FF2A85',
    background: 'rgba(255, 42, 133, 0.1)',
};

const VIOLET_BTN = {
    ...BTN_BASE,
    borderColor: 'rgba(181, 51, 255, 0.5)',
    color: '#D580FF',
    background: 'rgba(181, 51, 255, 0.12)',
};

function copyText(text) {
    try {
        if (navigator?.clipboard?.writeText) {
            return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
        }
    } catch { /* fallback below */ }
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

function buildQrSvgData(text) {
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

function ToggleRow({ label, desc, checked, onChange, accent = '#00E5FF' }) {
    return (
        <label
            style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                cursor: 'pointer',
                padding: '4px 0',
            }}
        >
            <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#EBE3D6' }}>{label}</div>
                {desc && <div style={{ fontSize: '9px', color: 'rgba(235,244,250,0.55)', lineHeight: 1.35, marginTop: '2px' }}>{desc}</div>}
            </div>
            <button
                type="button"
                role="switch"
                aria-checked={Boolean(checked)}
                onClick={() => onChange?.(!checked)}
                style={{
                    flexShrink: 0,
                    width: '38px',
                    height: '20px',
                    borderRadius: '10px',
                    border: `1px solid ${checked ? accent : 'rgba(255,255,255,0.2)'}`,
                    background: checked ? `${accent}33` : 'rgba(0,0,0,0.45)',
                    position: 'relative',
                    cursor: 'pointer',
                    padding: 0,
                }}
            >
                <span
                    style={{
                        position: 'absolute',
                        top: '2px',
                        left: checked ? '19px' : '2px',
                        width: '14px',
                        height: '14px',
                        borderRadius: '50%',
                        background: checked ? accent : 'rgba(255,255,255,0.45)',
                        boxShadow: checked ? `0 0 8px ${accent}` : 'none',
                        transition: 'left 0.16s ease',
                    }}
                />
            </button>
        </label>
    );
}

export function SoulSyncBridgePanel({ inbox, setInbox, t, isWeb = undefined, showToast = null, cloudSyncSlot = null }) {
    const webMode = isWeb !== undefined ? Boolean(isWeb) : isWebBridgeHost();
    const [snap, setSnap] = useState(() => webBridgeHub.getSnapshot());
    const [syncBusy, setSyncBusy] = useState(false);
    const [syncStatus, setSyncStatus] = useState('');
    const [bridgeNotice, setBridgeNotice] = useState('');
    const [showQrScanner, setShowQrScanner] = useState(false);
    const [showBridgeDeck, setShowBridgeDeck] = useState(false);
    const [showOffloadLanes, setShowOffloadLanes] = useState(webMode);
    const [showSavedConns, setShowSavedConns] = useState(!webMode);
    const [showLogs, setShowLogs] = useState(webMode);
    const [renamingId, setRenamingId] = useState('');
    const [renameDraft, setRenameDraft] = useState('');
    const [newConnName, setNewConnName] = useState('');
    const [newConnHost, setNewConnHost] = useState('');
    const [uriInput, setUriInput] = useState('');

    const tr = useCallback((k, fb) => (typeof t === 'function' ? t(k, fb) : fb), [t]);
    const notify = useCallback((msg) => {
        setBridgeNotice(msg);
        if (typeof showToast === 'function') showToast(msg.replace(/^[>!]\s*/, ''));
    }, [showToast]);

    useEffect(() => webBridgeHub.subscribe((next) => setSnap(next)), []);

    const cfg = snap.config || webBridgeHub.getConfig();
    const clientTarget = cfg.clientTarget || {};
    const offload = cfg.computeOffload || { mode: 'smart', lanes: { llm: 'auto', oob: 'auto', image: 'auto', tts: 'auto' } };
    const savedConns = Array.isArray(cfg.bridgeConnections) ? cfg.bridgeConnections : [];
    const peer = snap.peer || null;
    const logs = Array.isArray(snap.logs) ? snap.logs : [];

    const charCount = useMemo(
        () => Object.values(inbox || {}).filter((c) => c && !c.isGroup && c.waifu).length,
        [inbox],
    );

    // Build always-ready Smart Pairing URI for GachaSwipe.com Hub
    const smartQr = useMemo(() => {
        const code = normalizePairingCode(cfg.hubConfig?.pairingCode || '') || generateBridgePairingCode();
        const routes = Array.isArray(cfg.hubConfig?.routes) && cfg.hubConfig.routes.length > 0
            ? cfg.hubConfig.routes
            : [normalizeRouteEntry({
                type: 'mqtt_wss',
                host: 'mqtt-bridge',
                port: 8084,
                url: 'mqtt://mika-bridge',
                label: 'GachaSwipe.com Live Relay',
            }, 0)];
        return buildSmartPairingUri({
            hubId: cfg.hubConfig?.hubId || 'gachaswipe_web',
            hubName: cfg.hubConfig?.hubName || 'GachaSwipe.com',
            code,
            routes,
            mqttChannel: cfg.hubConfig?.mqttChannel || 'mika-bridge',
            overrideMode: webMode ? 'mqtt_wss' : 'auto',
            forHttpsClient: true,
        });
    }, [cfg.hubConfig, webMode]);

    const qrMatrix = useMemo(() => (webMode && smartQr?.uri ? buildQrSvgData(smartQr.uri) : null), [webMode, smartQr]);

    const patchCfg = useCallback((updater) => webBridgeHub.updateConfig(updater), []);

    // Auto-ensure Hub is running on Web if enabled
    const handleToggleHub = useCallback((enabled) => {
        patchCfg((prev) => ({ ...prev, bridgeEnabled: enabled }));
        if (enabled) webBridgeHub.startHub();
        else webBridgeHub.stopHub();
    }, [patchCfg]);

    // ── Mobile Pairing / Client Handlers ────────────────────────────────────
    const applyParsedTarget = useCallback((parsed, autoConnectNow = true) => {
        if (!parsed) {
            notify('! Invalid pairing link. Expected gachachat://pair?..., den://pair?..., ws://..., or JSON.');
            return;
        }
        const firstRoute = Array.isArray(parsed.routes) && parsed.routes[0] ? parsed.routes[0] : null;
        const routeType = firstRoute?.type || parsed.routeType || (parsed.mqttChannel ? 'mqtt_wss' : '');
        const target = {
            host: parsed.host || firstRoute?.host || (routeType === 'mqtt_wss' ? 'mqtt-bridge' : ''),
            port: Number(parsed.port || firstRoute?.port || (routeType === 'mqtt_wss' ? 8084 : 8794)),
            pairingCode: parsed.pairingCode || '',
            routeType,
            hostName: parsed.name || (routeType === 'mqtt_wss' ? 'GachaSwipe.com' : 'Bridge Hub'),
        };
        patchCfg((prev) => ({
            ...prev,
            clientTarget: target,
            bridgeConnections: upsertBridgeConnection(prev.bridgeConnections || [], {
                ...parsed,
                name: target.hostName,
                routes: Array.isArray(parsed.routes) && parsed.routes.length > 0
                    ? parsed.routes
                    : [normalizeRouteEntry({ type: routeType || 'lan', host: target.host, port: target.port }, 0)],
                lastConnectedAt: Date.now(),
            }),
        }));
        notify(`> Paired ${target.hostName} (${target.pairingCode})${autoConnectNow ? ' — connecting...' : ''}`);
        if (autoConnectNow) {
            webBridgeHub.connectClient(target, { silent: false });
        }
    }, [patchCfg, notify]);

    const handleImportUri = useCallback(() => {
        const parsed = parseSmartPairingUri(uriInput);
        if (!parsed) {
            notify('! Invalid pairing URI.');
            return;
        }
        setUriInput('');
        applyParsedTarget(parsed, true);
    }, [uriInput, applyParsedTarget, notify]);

    const handleQuickAddConnection = useCallback(() => {
        const host = newConnHost.trim();
        if (!host) return;
        const routeType = isMqttBridgeTarget({ host }) ? 'mqtt_wss' : 'lan';
        const code = clientTarget.pairingCode || generateBridgePairingCode();
        patchCfg((prev) => ({
            ...prev,
            bridgeConnections: upsertBridgeConnection(prev.bridgeConnections || [], {
                id: `hub_${Date.now().toString(36)}`,
                name: newConnName.trim() || host,
                pairingCode: code,
                routes: [normalizeRouteEntry({ type: routeType, host, port: routeType === 'mqtt_wss' ? 8084 : (clientTarget.port || 8794) }, 0)],
            }),
        }));
        setNewConnName('');
        setNewConnHost('');
        notify('> Saved hub connection.');
    }, [newConnHost, newConnName, clientTarget, patchCfg, notify]);

    // ── SoulSync v2 Off-Link Cloud Push / Pull ──────────────────────────────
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
            const appOrigin = webMode ? 'gachaswipe-web' : 'gachaswipe';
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
                } catch { /* keep existing */ }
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
    }, [cfg.syncCode, cfg.deviceId, webMode, inbox, setInbox, patchCfg]);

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
            const appOrigin = webMode ? 'gachaswipe-web' : 'gachaswipe';
            const localBundle = buildSoulSyncBundleV2({
                characters: buildRecordsFromInbox(inbox, appOrigin),
                deviceId: cfg.deviceId,
                appOrigin,
                includeThreads: false,
            });
            const merged = mergeSoulSyncBundlesV2(localBundle, res.bundle);
            const { nextInbox, updatedCount, addedCount } = mergeSoulBundleIntoInbox(inbox, merged);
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
            if (typeof setInbox === 'function') setInbox(nextInbox);
            patchCfg({ lastSyncAt: Date.now() });
            setSyncStatus(`> PULL_OK — ${updatedCount} merged · ${addedCount} added (full memories synced to LTM).`);
        } catch (err) {
            setSyncStatus(`! PULL_FAILED: ${String(err?.message || err)}`);
        } finally {
            setSyncBusy(false);
        }
    }, [cfg.syncCode, cfg.deviceId, webMode, inbox, setInbox, patchCfg]);

    const statusBadge = snap.connected
        ? {
            color: '#00FF9D',
            text: webMode
                ? `● LINKED TO ${String(peer?.deviceName || 'MOBILE').toUpperCase()}`
                : `● LINKED TO ${String(snap.hostName || 'BRIDGE HUB').toUpperCase()}`,
        }
        : (webMode && snap.listening
            ? { color: '#00E5FF', text: '● LISTENING ON ENCRYPTED RELAY' }
            : { color: 'rgba(235,244,250,0.55)', text: webMode ? '○ HUB STANDBY' : '○ NOT CONNECTED' });

    const pairingCode = cfg.hubConfig?.pairingCode || '';

    return (
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '12px', fontFamily: MONO, boxSizing: 'border-box' }}>
            {/* ── HERO CARD: WEB HUB (Den-Style) OR MOBILE CLIENT ─────────── */}
            <div
                style={{
                    ...CARD_STYLE,
                    borderColor: snap.connected ? '#00FF9D' : 'rgba(0, 229, 255, 0.35)',
                    boxShadow: snap.connected ? '0 0 22px rgba(0, 255, 157, 0.14)' : '0 0 18px rgba(0, 229, 255, 0.08)',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={SECTION_TITLE_STYLE}>
                        {webMode ? '> GACHASWIPE_WEB // BRIDGE_HUB' : '> GACHASWIPE_BRIDGE_CLIENT'}
                    </div>
                    <span
                        style={{
                            fontSize: '9.5px',
                            fontWeight: 800,
                            color: statusBadge.color,
                            padding: '3px 7px',
                            borderRadius: '4px',
                            border: `1px solid ${statusBadge.color}66`,
                            background: `${statusBadge.color}18`,
                            letterSpacing: '0.06em',
                        }}
                    >
                        {statusBadge.text}
                    </span>
                </div>

                {snap.error && (
                    <div style={{ fontSize: '9.5px', color: '#FF6B9D', background: 'rgba(255,42,133,0.08)', border: '1px solid rgba(255,42,133,0.35)', borderRadius: '4px', padding: '6px 8px' }}>
                        ! {snap.error}
                    </div>
                )}

                {webMode ? (
                    <>
                        {/* Capability summary when mobile is connected */}
                        {snap.connected && peer && (
                            <div
                                style={{
                                    fontSize: '9.5px',
                                    color: '#00FF9D',
                                    padding: '6px 8px',
                                    borderRadius: '4px',
                                    border: '1px solid rgba(0, 255, 157, 0.32)',
                                    background: 'rgba(0, 255, 157, 0.07)',
                                    lineHeight: 1.4,
                                }}
                            >
                                SYNCED FROM PHONE: <b>{peer.llmEngines.length}</b> LLM engine(s) · <b>{peer.imageModels.length}</b> image model(s) · <b>{peer.ttsVoices.length}</b> TTS voice(s)
                            </div>
                        )}

                        <ToggleRow
                            label="Enable Live Bridge Hub"
                            desc="Encrypted E2E AES-256-GCM relay so GachaSwipe or GachaChat on mobile can connect straight to GachaSwipe.com."
                            checked={cfg.bridgeEnabled !== false}
                            onChange={handleToggleHub}
                            accent="#00FF9D"
                        />
                        <ToggleRow
                            label="Full Auto-Sync on Connect"
                            desc="Automatically merges souls, memories, journals & lorebooks when your phone links. Zero overwrite."
                            checked={cfg.autoSync !== false}
                            onChange={(v) => patchCfg({ autoSync: v })}
                        />

                        {(snap.syncing || snap.lastSyncSummary) && (
                            <div style={{ fontSize: '9.5px', color: '#00E5FF', padding: '5px 8px', borderRadius: '4px', border: '1px solid rgba(0,229,255,0.28)', background: 'rgba(0,229,255,0.06)' }}>
                                {snap.syncing ? '● SYNCING WITH MOBILE...' : `LAST SYNC: ${snap.lastSyncSummary}`}
                            </div>
                        )}

                        {/* Always-ready Scannable QR Code (Den Style) */}
                        <div
                            style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                gap: '10px',
                                padding: '14px 10px',
                                borderRadius: '10px',
                                border: '1px solid rgba(0, 229, 255, 0.32)',
                                background: 'rgba(0, 229, 255, 0.04)',
                            }}
                        >
                            <div style={{ fontSize: '10px', fontWeight: 800, color: '#00E5FF', letterSpacing: '0.1em' }}>
                                &gt; SCAN_WITH_GACHASWIPE_OR_GACHACHAT
                            </div>
                            {qrMatrix ? (
                                <div style={{ background: '#FFFFFF', padding: '10px', borderRadius: '8px', boxShadow: '0 0 22px rgba(0, 229, 255, 0.28)', lineHeight: 0 }}>
                                    <svg
                                        width="176"
                                        height="176"
                                        viewBox={`0 0 ${qrMatrix.size} ${qrMatrix.size}`}
                                        shapeRendering="crispEdges"
                                        aria-label="GachaSwipe.com Bridge Pairing QR"
                                    >
                                        <rect width={qrMatrix.size} height={qrMatrix.size} fill="#FFFFFF" />
                                        {qrMatrix.darkCells.map(([r, c], i) => (
                                            <rect key={i} x={c} y={r} width="1" height="1" fill="#05080F" />
                                        ))}
                                    </svg>
                                </div>
                            ) : (
                                <div style={{ fontSize: '10px', color: '#FFB000', padding: '10px' }}>Generating QR...</div>
                            )}

                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#00FF9D', letterSpacing: '0.12em' }}>
                                CODE: {pairingCode}
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', width: '100%' }}>
                                <button
                                    type="button"
                                    style={{ ...BTN_BASE, fontSize: '9px', padding: '7px 4px' }}
                                    onClick={async () => {
                                        const ok = await copyText(pairingCode);
                                        notify(ok ? `> Copied code ${pairingCode}` : '! Copy failed.');
                                    }}
                                >
                                    COPY CODE
                                </button>
                                <button
                                    type="button"
                                    style={{ ...BTN_BASE, fontSize: '9px', padding: '7px 4px' }}
                                    onClick={async () => {
                                        if (!smartQr?.uri) return;
                                        const ok = await copyText(smartQr.uri);
                                        notify(ok ? '> Copied pairing link!' : '! Copy failed.');
                                    }}
                                >
                                    COPY LINK
                                </button>
                                <button
                                    type="button"
                                    style={{ ...VIOLET_BTN, fontSize: '9px', padding: '7px 4px' }}
                                    onClick={() => {
                                        const next = webBridgeHub.rotatePairingCode();
                                        notify(`> New pairing code: ${next}`);
                                    }}
                                >
                                    ROTATE
                                </button>
                            </div>

                            <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                                <button
                                    type="button"
                                    disabled={!snap.connected || snap.syncing}
                                    style={{ ...GREEN_BTN, flex: 1, opacity: (!snap.connected || snap.syncing) ? 0.45 : 1 }}
                                    onClick={() => webBridgeHub.syncNow({ replyExpected: true })}
                                >
                                    {snap.syncing ? 'SYNCING...' : '🔄 SYNC NOW'}
                                </button>
                                {snap.connected && (
                                    <button
                                        type="button"
                                        style={{ ...PINK_BTN, flex: 1 }}
                                        onClick={() => webBridgeHub.disconnectPeer()}
                                    >
                                        DISCONNECT
                                    </button>
                                )}
                            </div>

                            <div style={{ width: '100%', fontSize: '9.2px', color: 'rgba(235,244,250,0.68)', lineHeight: 1.5, padding: '8px', borderRadius: '6px', background: 'rgba(0,0,0,0.34)', border: '1px solid rgba(255,255,255,0.07)' }}>
                                <div style={{ color: '#00E5FF', fontWeight: 700, marginBottom: '3px' }}>QUICK CONNECT (WORKS OVER HTTPS / 5G / WI-FI):</div>
                                <div>1. Open <b>GachaSwipe</b> or <b>GachaChat</b> in Layla on your phone.</div>
                                <div>2. Go to <b>Settings → BRIDGE / SYNC &amp; BRIDGE</b> and tap <b>SCAN QR</b>.</div>
                                <div>3. Traffic is E2E AES-256-GCM encrypted using your pairing code.</div>
                            </div>
                        </div>
                    </>
                ) : (
                    <>
                        {/* MOBILE CLIENT (Layla GachaSwipe) */}
                        <button
                            type="button"
                            onClick={() => setShowQrScanner(true)}
                            style={{
                                ...GREEN_BTN,
                                width: '100%',
                                padding: '12px',
                                fontSize: '11.5px',
                                letterSpacing: '0.07em',
                                boxShadow: '0 0 14px rgba(0, 255, 157, 0.2)',
                            }}
                        >
                            📷 SCAN DEN / WEB QR CODE
                        </button>
                        <div style={{ fontSize: '9.5px', color: 'rgba(235,244,250,0.6)', textAlign: 'center', lineHeight: 1.4 }}>
                            Scan the QR in VS Code Den or GachaSwipe.com → SYNC &amp; BRIDGE to auto-fill Host, Port &amp; Pairing Code.
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <input
                                type="text"
                                placeholder="Host IP (192.168.x / 100.x) or mqtt-bridge"
                                value={clientTarget.host || ''}
                                onChange={(e) => patchCfg((prev) => ({
                                    ...prev,
                                    clientTarget: {
                                        ...prev.clientTarget,
                                        host: e.target.value,
                                        routeType: isMqttBridgeTarget({ host: e.target.value }) ? 'mqtt_wss' : (prev.clientTarget?.routeType === 'mqtt_wss' ? 'lan' : prev.clientTarget?.routeType),
                                    },
                                }))}
                                style={INPUT_STYLE}
                            />
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '6px' }}>
                                <input
                                    type="number"
                                    placeholder="Port"
                                    value={clientTarget.port || 8794}
                                    onChange={(e) => patchCfg((prev) => ({ ...prev, clientTarget: { ...prev.clientTarget, port: Number(e.target.value) || 8794 } }))}
                                    style={INPUT_STYLE}
                                />
                                <input
                                    type="text"
                                    placeholder="DEN-XXXX-XXXX"
                                    value={clientTarget.pairingCode || ''}
                                    onChange={(e) => patchCfg((prev) => ({ ...prev, clientTarget: { ...prev.clientTarget, pairingCode: e.target.value.toUpperCase() } }))}
                                    style={INPUT_STYLE}
                                />
                            </div>
                        </div>

                        <ToggleRow label="Expose Phone GPU (Image Gen)" checked={cfg.exposeGpu !== false} onChange={(v) => patchCfg({ exposeGpu: v })} />
                        <ToggleRow label="Expose Phone Local LLM" checked={cfg.exposeLlm !== false} onChange={(v) => patchCfg({ exposeLlm: v })} />
                        <ToggleRow label="Expose Phone TTS Voice" checked={cfg.exposeTts !== false} onChange={(v) => patchCfg({ exposeTts: v })} />
                        <ToggleRow
                            label="Auto-Connect & Reconnect"
                            desc="Reconnects automatically to your last paired GachaSwipe.com or Den hub."
                            checked={cfg.autoConnect !== false}
                            onChange={(v) => patchCfg({ autoConnect: v })}
                        />
                        <ToggleRow
                            label="Full Auto-Sync (Souls & Memories)"
                            desc="Additive merge with Layla LTM & SQLite — never overwrites or deletes."
                            checked={cfg.autoSync !== false}
                            onChange={(v) => patchCfg({ autoSync: v })}
                        />

                        {(snap.syncing || snap.lastSyncSummary) && (
                            <div style={{ fontSize: '9.5px', color: '#00E5FF', padding: '5px 8px', borderRadius: '4px', border: '1px solid rgba(0,229,255,0.28)', background: 'rgba(0,229,255,0.06)' }}>
                                {snap.syncing ? `● SYNCING WITH ${String(snap.hostName || 'HUB').toUpperCase()}...` : `LAST SYNC: ${snap.lastSyncSummary}`}
                            </div>
                        )}

                        <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                                type="button"
                                style={{ ...(snap.connected ? PINK_BTN : GREEN_BTN), flex: 1 }}
                                onClick={() => {
                                    if (snap.connected) webBridgeHub.disconnectClient();
                                    else webBridgeHub.connectClient(null, { silent: false });
                                }}
                            >
                                {snap.connected ? 'DISCONNECT' : '⚡ CONNECT'}
                            </button>
                            <button
                                type="button"
                                disabled={!snap.connected || snap.syncing}
                                style={{ ...BTN_BASE, opacity: (!snap.connected || snap.syncing) ? 0.45 : 1 }}
                                onClick={() => webBridgeHub.syncNow({ replyExpected: true })}
                            >
                                SYNC NOW
                            </button>
                            <button
                                type="button"
                                style={VIOLET_BTN}
                                onClick={() => setShowBridgeDeck(true)}
                            >
                                BRIDGE DECK
                            </button>
                        </div>
                    </>
                )}

                {bridgeNotice && (
                    <div style={{ fontSize: '9.5px', color: bridgeNotice.startsWith('!') ? '#FF6B9D' : '#00FF9D', lineHeight: 1.4, wordBreak: 'break-word' }}>
                        {bridgeNotice}
                    </div>
                )}
            </div>

            {/* ── COMPUTE OFFLOAD DECK (Both Web & Mobile, like GachaChat) ── */}
            <div style={{ ...CARD_STYLE, borderColor: 'rgba(255, 42, 133, 0.32)' }}>
                <div style={{ ...SECTION_TITLE_STYLE, color: '#FF2A85', marginBottom: 0 }}>
                    &gt; COMPUTE_OFFLOAD // SMART_ROUTER
                </div>
                <div style={{ fontSize: '9.5px', color: 'rgba(235,244,250,0.62)', lineHeight: 1.4 }}>
                    {webMode
                        ? <>Route chat LLM, OOB directors, image diffusion &amp; voice to your paired phone. <b>SMART AUTO</b> uses your phone when connected and falls back to your cloud API key if it drops.</>
                        : <>Choose where LLM, OOB Directors, Image Diffusion &amp; Voice run when linked to a hub. <b>SMART AUTO</b> balances load cleanly and falls back locally if disconnected.</>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '5px' }}>
                    {OFFLOAD_MODES.map((m) => {
                        const active = offload.mode === m.id;
                        return (
                            <button
                                key={m.id}
                                type="button"
                                onClick={() => patchCfg((prev) => ({ ...prev, computeOffload: { ...prev.computeOffload, mode: m.id } }))}
                                style={{
                                    ...BTN_BASE,
                                    padding: '7px 4px',
                                    fontSize: '9px',
                                    borderColor: active ? '#FF2A85' : 'rgba(255,255,255,0.18)',
                                    color: active ? '#FF2A85' : 'rgba(235,244,250,0.6)',
                                    background: active ? 'rgba(255, 42, 133, 0.18)' : 'rgba(0,0,0,0.3)',
                                }}
                            >
                                {webMode ? m.label : (m.id === 'offload' ? 'OFFLOAD' : (m.id === 'cloud' ? 'THIS DEV' : 'SMART'))}
                            </button>
                        );
                    })}
                </div>

                <button
                    type="button"
                    onClick={() => setShowOffloadLanes((v) => !v)}
                    style={{ ...BTN_BASE, fontSize: '9px', padding: '5px 8px', textAlign: 'left', borderColor: 'rgba(255, 42, 133, 0.28)', color: 'rgba(235,244,250,0.75)', background: 'rgba(0,0,0,0.28)' }}
                >
                    {showOffloadLanes ? '▼ HIDE PER-LANE OVERRIDES' : '▶ PER-LANE OVERRIDES (LLM / OOB / IMAGE / TTS)'}
                </button>

                {showOffloadLanes && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px' }}>
                        {OFFLOAD_LANES.map((lane) => {
                            const val = offload.lanes?.[lane.id] || 'auto';
                            const activeRemote = shouldOffloadLanePure({ snapshot: snap, config: cfg, lane: lane.id });
                            return (
                                <div key={lane.id} style={{ display: 'flex', flexDirection: 'column', gap: '3px', padding: '6px', borderRadius: '5px', background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.08)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9px' }}>
                                        <span style={{ color: '#00E5FF', fontWeight: 700 }}>{lane.label}</span>
                                        <span style={{ color: activeRemote ? '#00FF9D' : 'rgba(235,244,250,0.48)', fontWeight: 700 }}>
                                            {activeRemote ? (webMode ? '📱 PHONE' : '🖥 HUB') : (webMode ? '☁ CLOUD' : '📱 LOCAL')}
                                        </span>
                                    </div>
                                    <select
                                        value={val}
                                        onChange={(e) => {
                                            const nextVal = e.target.value;
                                            patchCfg((prev) => ({
                                                ...prev,
                                                computeOffload: {
                                                    ...prev.computeOffload,
                                                    lanes: { ...prev.computeOffload.lanes, [lane.id]: nextVal },
                                                },
                                            }));
                                        }}
                                        style={{ ...INPUT_STYLE, padding: '5px 6px', fontSize: '9.5px' }}
                                    >
                                        <option value="auto">Smart Auto</option>
                                        <option value="bridge">{webMode ? 'Prefer Phone' : 'Prefer Hub'}</option>
                                        <option value="cloud">{webMode ? 'Cloud / API' : 'This Device'}</option>
                                    </select>
                                </div>
                            );
                        })}
                    </div>
                )}

                {/* Preferred Phone Models (shown once paired device reports capabilities on Web Hub) */}
                {webMode && snap.connected && peer && (peer.llmEngines.length > 0 || peer.imageModels.length > 0 || peer.ttsVoices.length > 0) && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '8px' }}>
                        <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#00FF9D' }}>&gt; PREFERRED_PHONE_MODELS</div>
                        {peer.llmEngines.length > 0 && (
                            <label style={{ fontSize: '9px', color: 'rgba(235,244,250,0.65)' }}>
                                Phone LLM Engine
                                <select
                                    value={cfg.selectedMobileLlm || ''}
                                    onChange={(e) => patchCfg({ selectedMobileLlm: e.target.value })}
                                    style={{ ...INPUT_STYLE, marginTop: '3px', padding: '5px 6px', fontSize: '9.5px' }}
                                >
                                    <option value="">Active on Phone (Auto)</option>
                                    {peer.llmEngines.map((m) => (
                                        <option key={m} value={m}>{m}</option>
                                    ))}
                                </select>
                            </label>
                        )}
                        {peer.imageModels.length > 0 && (
                            <label style={{ fontSize: '9px', color: 'rgba(235,244,250,0.65)' }}>
                                Phone Image Model
                                <select
                                    value={cfg.selectedMobileImage || ''}
                                    onChange={(e) => patchCfg({ selectedMobileImage: e.target.value })}
                                    style={{ ...INPUT_STYLE, marginTop: '3px', padding: '5px 6px', fontSize: '9.5px' }}
                                >
                                    <option value="">Active on Phone (Auto)</option>
                                    {peer.imageModels.map((m) => (
                                        <option key={m} value={m}>{m}</option>
                                    ))}
                                </select>
                            </label>
                        )}
                        {peer.ttsVoices.length > 0 && (
                            <label style={{ fontSize: '9px', color: 'rgba(235,244,250,0.65)' }}>
                                Phone TTS Voice
                                <select
                                    value={cfg.selectedMobileTts || ''}
                                    onChange={(e) => patchCfg({ selectedMobileTts: e.target.value })}
                                    style={{ ...INPUT_STYLE, marginTop: '3px', padding: '5px 6px', fontSize: '9.5px' }}
                                >
                                    <option value="">Default Voice (Auto)</option>
                                    {peer.ttsVoices.map((v) => (
                                        <option key={v.id} value={v.id}>{v.name}</option>
                                    ))}
                                </select>
                            </label>
                        )}
                    </div>
                )}
            </div>

            {/* ── LIVE TELEMETRY LOG ───────────────────────────────────────── */}
            <div style={CARD_STYLE}>
                <button
                    type="button"
                    onClick={() => setShowLogs((v) => !v)}
                    style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#00E5FF', fontFamily: MONO, fontSize: '10.5px', fontWeight: 800, letterSpacing: '0.08em' }}
                >
                    <span>&gt; BRIDGE_TELEMETRY ({logs.length})</span>
                    <span>{showLogs ? '▼' : '▶'}</span>
                </button>
                {showLogs && (
                    <div style={{ maxHeight: '140px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px', background: 'rgba(0,0,0,0.4)', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.06)' }}>
                        {logs.length === 0 ? (
                            <div style={{ fontSize: '9.5px', color: 'rgba(235,244,250,0.5)' }}>
                                Idle — waiting for mobile pairing or sync activity...
                            </div>
                        ) : (
                            logs.slice(-25).reverse().map((entry, idx) => (
                                <div key={idx} style={{ fontSize: '9.2px', color: '#EBE3D6', lineHeight: 1.35, borderBottom: '1px solid rgba(255,255,255,0.04)', paddingBottom: '3px' }}>
                                    <span style={{ color: '#00FF9D', marginRight: '6px' }}>[{entry.time}]</span>
                                    {entry.text}
                                </div>
                            ))
                        )}
                    </div>
                )}
            </div>

            {/* ── SAVED CONNECTIONS (Multi-Hub Failover) ───────────────────── */}
            <div style={{ ...CARD_STYLE, borderColor: 'rgba(181, 51, 255, 0.28)' }}>
                <button
                    type="button"
                    onClick={() => setShowSavedConns((v) => !v)}
                    style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#D580FF', fontFamily: MONO, fontSize: '10.5px', fontWeight: 800, letterSpacing: '0.08em' }}
                >
                    <span>&gt; SAVED_CONNECTIONS ({savedConns.length})</span>
                    <span>{showSavedConns ? '▼' : '▶'}</span>
                </button>
                {showSavedConns && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ display: 'flex', gap: '6px' }}>
                            <input
                                type="text"
                                value={uriInput}
                                onChange={(e) => setUriInput(e.target.value)}
                                placeholder="Paste gachachat://pair?... link"
                                style={{ ...INPUT_STYLE, flex: 1, fontSize: '10px' }}
                            />
                            <button type="button" style={BTN_BASE} onClick={handleImportUri}>PAIR</button>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '5px' }}>
                            <input type="text" placeholder="Name" value={newConnName} onChange={(e) => setNewConnName(e.target.value)} style={{ ...INPUT_STYLE, fontSize: '10px' }} />
                            <input type="text" placeholder="IP or mqtt-bridge" value={newConnHost} onChange={(e) => setNewConnHost(e.target.value)} style={{ ...INPUT_STYLE, fontSize: '10px' }} />
                            <button type="button" style={VIOLET_BTN} onClick={handleQuickAddConnection}>+ ADD</button>
                        </div>
                        {savedConns.map((conn) => (
                            <div key={conn.id} style={{ padding: '8px', borderRadius: '6px', border: '1px solid rgba(181,51,255,0.25)', background: 'rgba(0,0,0,0.35)', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                {renamingId === conn.id ? (
                                    <div style={{ display: 'flex', gap: '4px' }}>
                                        <input
                                            type="text"
                                            value={renameDraft}
                                            onChange={(e) => setRenameDraft(e.target.value)}
                                            style={{ ...INPUT_STYLE, flex: 1, padding: '4px 6px', fontSize: '10px' }}
                                            autoFocus
                                        />
                                        <button
                                            type="button"
                                            style={{ ...GREEN_BTN, padding: '4px 7px', fontSize: '9px' }}
                                            onClick={() => {
                                                if (renameDraft.trim()) patchCfg((prev) => ({ ...prev, bridgeConnections: renameBridgeConnection(prev.bridgeConnections, conn.id, renameDraft) }));
                                                setRenamingId('');
                                            }}
                                        >
                                            SAVE
                                        </button>
                                        <button type="button" style={{ ...BTN_BASE, padding: '4px 7px', fontSize: '9px' }} onClick={() => setRenamingId('')}>CANCEL</button>
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#00E5FF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{conn.name}</span>
                                        <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                                            {!webMode && (
                                                <button
                                                    type="button"
                                                    style={{ ...GREEN_BTN, padding: '3px 6px', fontSize: '8.5px' }}
                                                    onClick={() => {
                                                        const ranked = rankRoutesForPlatform(conn.routes || [], { isSecureHttps: false });
                                                        const rt = ranked[0] || conn.routes?.[0];
                                                        if (rt) {
                                                            webBridgeHub.connectClient({
                                                                host: rt.host,
                                                                port: rt.port || 8794,
                                                                pairingCode: conn.pairingCode || '',
                                                                routeType: rt.type,
                                                                hostName: conn.name,
                                                            }, { silent: false });
                                                        }
                                                    }}
                                                >
                                                    USE
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                style={{ ...BTN_BASE, padding: '3px 6px', fontSize: '8.5px' }}
                                                onClick={() => { setRenamingId(conn.id); setRenameDraft(conn.name || ''); }}
                                            >
                                                RENAME
                                            </button>
                                            <button
                                                type="button"
                                                style={{ ...PINK_BTN, padding: '3px 6px', fontSize: '8.5px' }}
                                                onClick={() => patchCfg((prev) => ({ ...prev, bridgeConnections: removeBridgeConnection(prev.bridgeConnections, conn.id) }))}
                                            >
                                                DEL
                                            </button>
                                        </div>
                                    </div>
                                )}
                                {(conn.routes || []).map((r, rIdx) => (
                                    <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '9px', color: 'rgba(235,244,250,0.6)' }}>
                                        <span>[{ROUTE_LABELS[r.type] || r.type}] {r.host}:{r.port}</span>
                                        <div style={{ display: 'flex', gap: '3px' }}>
                                            {rIdx > 0 && (
                                                <button type="button" style={{ ...BTN_BASE, padding: '1px 5px', fontSize: '8px' }} onClick={() => patchCfg((prev) => ({ ...prev, bridgeConnections: prev.bridgeConnections.map((c) => (c.id === conn.id ? reorderBridgeRoute(c, r.id, -1) : c)) }))}>↑</button>
                                            )}
                                            {rIdx < conn.routes.length - 1 && (
                                                <button type="button" style={{ ...BTN_BASE, padding: '1px 5px', fontSize: '8px' }} onClick={() => patchCfg((prev) => ({ ...prev, bridgeConnections: prev.bridgeConnections.map((c) => (c.id === conn.id ? reorderBridgeRoute(c, r.id, 1) : c)) }))}>↓</button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* ── SOULSYNC v2 (Always Visible — Matches GachaChat!) ────────── */}
            <div style={CARD_STYLE}>
                <div style={{ ...SECTION_TITLE_STYLE, marginBottom: 0 }}>
                    {tr('soulsync_v2_title', '> OFF_WI-FI_SOUL_CLOUD_SYNC')}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ fontSize: '9.5px', color: 'rgba(235,244,250,0.6)', lineHeight: 1.4 }}>
                        {tr('soulsync_v2_desc', '// Syncs character soul data ONLY (never bloated chat media). E2E AES-256-GCM v2 encrypted across all 4 apps with full untruncated memories.')}
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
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
                    <div style={{ display: 'flex', gap: '6px' }}>
                        <button type="button" disabled={syncBusy} onClick={handlePushSouls} style={{ ...BTN_BASE, flex: 1, opacity: syncBusy ? 0.55 : 1 }}>
                            {syncBusy ? '...' : `PUSH SOULS (${charCount})`}
                        </button>
                        <button type="button" disabled={syncBusy} onClick={handlePullSouls} style={{ ...PINK_BTN, flex: 1, opacity: syncBusy ? 0.55 : 1 }}>
                            {syncBusy ? '...' : 'PULL & MERGE'}
                        </button>
                    </div>
                    {syncStatus && (
                        <div style={{ fontSize: '9.5px', color: syncStatus.startsWith('!') ? '#FF6B9D' : '#00E5FF', lineHeight: 1.4, wordBreak: 'break-word' }}>
                            {syncStatus}
                        </div>
                    )}
                    {cfg.lastSyncAt > 0 && (
                        <div style={{ fontSize: '9px', color: 'rgba(235,244,250,0.48)' }}>
                            Last SoulSync: {new Date(cfg.lastSyncAt).toLocaleString()}
                        </div>
                    )}
                </div>
            </div>

            {/* ── GOOGLE DRIVE FULL BACKUP SYNC (Slotted from App.jsx) ─────── */}
            {cloudSyncSlot && (
                <div style={{ width: '100%' }}>
                    {cloudSyncSlot}
                </div>
            )}

            {showBridgeDeck && (
                <BridgeStandbyDeck
                    snap={snap}
                    cfg={cfg}
                    onConnect={() => webBridgeHub.connectClient(null, { silent: false })}
                    onDisconnect={() => webBridgeHub.disconnectClient()}
                    onSyncNow={() => webBridgeHub.syncNow({ replyExpected: true })}
                    onClose={() => setShowBridgeDeck(false)}
                />
            )}

            {showQrScanner && (
                <QrScannerModal
                    onClose={() => setShowQrScanner(false)}
                    onPaired={(parsed) => {
                        setShowQrScanner(false);
                        applyParsedTarget(parsed, true);
                    }}
                />
            )}
        </div>
    );
}
