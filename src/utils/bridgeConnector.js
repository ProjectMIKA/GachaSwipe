// ✨ SMART AUTO-ADJUSTING QR, MULTI-CONNECTION MANAGER & COMPUTE OFFLOAD ROUTER ✨
// Pure ESM — shared across GachaSwipe, GachaSwipe-Web, GachaChat, and VS Code Den.

export const PAIRING_CODE_RE = /^DEN-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export function isTailscaleIp(value = '') {
    const m = String(value || '').match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})/);
    if (!m) return false;
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 100 && b >= 64 && b <= 127;
}

export function normalizePairingCode(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const body = s.startsWith('DEN') && s.length === 11 ? s.slice(3) : s;
    if (body.length !== 8) return null;
    const fmt = `DEN-${body.slice(0, 4)}-${body.slice(4, 8)}`;
    return PAIRING_CODE_RE.test(fmt) ? fmt : null;
}

export const ROUTE_TYPES = Object.freeze([
    'tailscale_wss',
    'custom_wss',
    'localhost',
    'tailscale',
    'lan',
    'mqtt_wss',
]);

export const ROUTE_PRIORITY_DEFAULT = Object.freeze({
    localhost: 10,
    lan: 20,
    tailscale_wss: 15,
    custom_wss: 25,
    tailscale: 30,
    mqtt_wss: 50,
});

export function classifyRouteType(rawUrlOrHost = '') {
    const s = String(rawUrlOrHost || '').trim().toLowerCase();
    if (!s) return 'lan';
    if (s.startsWith('mqtt:') || s.includes('broker.emqx.io') || s.includes('broker.hivemq.com')) return 'mqtt_wss';
    if (s.startsWith('wss://')) {
        if (s.includes('.ts.net')) return 'tailscale_wss';
        return 'custom_wss';
    }
    if (s.includes('127.0.0.1') || s.includes('localhost')) return 'localhost';
    if (isTailscaleIp(s)) return 'tailscale';
    return 'lan';
}

export function normalizeRouteEntry(raw = {}, idx = 0) {
    const type = ROUTE_TYPES.includes(raw.type) ? raw.type : classifyRouteType(raw.url || raw.host || '');
    const host = String(raw.host || '').trim();
    const port = Math.max(1, Math.min(65535, Math.floor(Number(raw.port) || (type === 'tailscale_wss' || type === 'custom_wss' ? 443 : 8794))));
    let url = String(raw.url || '').trim();
    if (!url && host) {
        if (/^wss?:\/\//i.test(host)) url = host;
        else if (type === 'tailscale_wss' || type === 'custom_wss') url = `wss://${host}${port === 443 ? '' : `:${port}`}`;
        else url = `ws://${host}:${port}`;
    }
    return {
        id: String(raw.id || `rt_${type}_${idx}`),
        type,
        label: String(raw.label || type.toUpperCase().replace('_', ' ')).slice(0, 32),
        host: host || (() => { try { return new URL(url).hostname; } catch { return ''; } })(),
        port,
        url,
        enabled: raw.enabled !== false,
        priority: Number.isFinite(Number(raw.priority)) ? Number(raw.priority) : (ROUTE_PRIORITY_DEFAULT[type] ?? 40),
        lastLatencyMs: Number.isFinite(Number(raw.lastLatencyMs)) ? Number(raw.lastLatencyMs) : 0,
        lastOkAt: Number.isFinite(Number(raw.lastOkAt)) ? Number(raw.lastOkAt) : 0,
    };
}

/**
 * Rank available hub routes intelligently for the caller's network/platform context.
 */
export function rankRoutesForPlatform(routes = [], {
    isSecureHttps = false,
    isLocalPc = false,
    lastGoodRouteId = '',
} = {}) {
    const enabled = (Array.isArray(routes) ? routes : [])
        .map((r, i) => normalizeRouteEntry(r, i))
        .filter((r) => r.enabled && (r.url || r.host));

    const compatible = enabled.filter((r) => {
        if (!isSecureHttps) return true;
        // On HTTPS pages (gachaswipe.com), browsers block ws:// to non-localhost LAN/Tailscale IPs.
        if (r.type === 'tailscale_wss' || r.type === 'custom_wss' || r.type === 'mqtt_wss') return true;
        if (r.type === 'localhost') return true;
        if (String(r.url).startsWith('wss://')) return true;
        return false;
    });

    return compatible.sort((a, b) => {
        if (lastGoodRouteId) {
            if (a.id === lastGoodRouteId && b.id !== lastGoodRouteId) return -1;
            if (b.id === lastGoodRouteId && a.id !== lastGoodRouteId) return 1;
        }
        const score = (r) => {
            if (isSecureHttps) {
                if (r.type === 'tailscale_wss') return 1;
                if (r.type === 'localhost') return 2;
                if (r.type === 'custom_wss') return 3;
                if (r.type === 'mqtt_wss') return 4;
                return 9;
            }
            if (isLocalPc) {
                if (r.type === 'localhost') return 1;
                if (r.type === 'lan') return 2;
                if (r.type === 'tailscale_wss') return 3;
                if (r.type === 'tailscale') return 4;
                if (r.type === 'custom_wss') return 5;
                return 6;
            }
            // Mobile: Tailscale WSS -> Tailscale IP -> Home LAN -> MQTT
            if (r.type === 'tailscale_wss') return 1;
            if (r.type === 'lan') return 2;
            if (r.type === 'tailscale') return 3;
            if (r.type === 'custom_wss') return 4;
            if (r.type === 'mqtt_wss') return 5;
            return 6;
        };
        return (score(a) - score(b)) || (a.priority - b.priority);
    });
}

/**
 * Smart Auto-Adjusting QR URI — embeds primary optimal route AND ALL alternate routes
 * so scanning ONCE gives the client full multi-network failover.
 */
export function buildSmartPairingUri({
    hubId = '',
    hubName = 'MIKA Hub',
    code = '',
    routes = [],
    mqttChannel = '',
    overrideMode = 'auto',
    forHttpsClient = false,
} = {}) {
    const token = normalizePairingCode(code);
    const normalized = (Array.isArray(routes) ? routes : []).map((r, i) => normalizeRouteEntry(r, i)).filter((r) => r.url || r.host);
    if (!token || normalized.length === 0) return null;

    let primary = normalized[0];
    if (overrideMode !== 'auto') {
        const picked = normalized.find((r) => r.type === overrideMode);
        if (picked) primary = picked;
    } else {
        const ranked = rankRoutesForPlatform(normalized, { isSecureHttps: forHttpsClient });
        if (ranked[0]) primary = ranked[0];
    }

    const u = new URL('gachachat://pair');
    if (hubId) u.searchParams.set('hubId', String(hubId).slice(0, 48));
    u.searchParams.set('host', primary.host);
    u.searchParams.set('port', String(primary.port));
    u.searchParams.set('code', token);
    u.searchParams.set('type', primary.type);
    if (hubName) u.searchParams.set('name', String(hubName).slice(0, 48));
    if (mqttChannel) u.searchParams.set('mqtt', String(mqttChannel).slice(0, 48));

    const altHosts = normalized.map((r) => r.host).filter((h) => h && h !== primary.host);
    if (altHosts.length > 0) u.searchParams.set('alt', [...new Set(altHosts)].join(','));

    const compactRoutes = normalized.map((r) => ({ t: r.type, u: r.url, p: r.priority }));
    u.searchParams.set('routes', JSON.stringify(compactRoutes));
    return { uri: u.toString(), primary, routes: normalized };
}

/**
 * Parse Smart QR URI (backwards-compatible with legacy gachachat://pair, den://pair, ws://, JSON).
 */
export function parseSmartPairingUri(raw = '') {
    const text = String(raw || '').trim();
    if (!text) return null;
    try {
        if (text.startsWith('{')) {
            const obj = JSON.parse(text);
            const code = normalizePairingCode(obj.code || obj.pairingCode || obj.token || '');
            if (!code) return null;
            const routes = Array.isArray(obj.routes) && obj.routes.length > 0
                ? obj.routes.map((r, i) => normalizeRouteEntry({ type: r.t || r.type, url: r.u || r.url, host: r.host, port: r.port, priority: r.p ?? r.priority }, i))
                : (obj.host ? [normalizeRouteEntry({ host: obj.host, port: obj.port }, 0)] : []);
            if (routes.length === 0) return null;
            return {
                id: String(obj.hubId || `hub_${routes[0].host.replace(/[^a-z0-9]/gi, '')}`),
                name: String(obj.name || obj.hubName || 'Paired Hub').trim(),
                pairingCode: code,
                mqttChannel: String(obj.mqtt || obj.mqttChannel || '').trim(),
                routes,
                host: routes[0].host,
                port: routes[0].port,
                enabled: true,
            };
        }
        const u = new URL(text);
        const proto = u.protocol.toLowerCase();
        if (proto === 'gachachat:' || proto === 'den:') {
            const code = normalizePairingCode(u.searchParams.get('code') || u.searchParams.get('token') || '');
            if (!code) return null;
            let routes = [];
            const routesRaw = u.searchParams.get('routes');
            if (routesRaw) {
                try {
                    const parsed = JSON.parse(routesRaw);
                    if (Array.isArray(parsed)) {
                        routes = parsed.map((r, i) => normalizeRouteEntry({ type: r.t || r.type, url: r.u || r.url, priority: r.p ?? r.priority }, i));
                    }
                } catch { /* fall through */ }
            }
            if (routes.length === 0) {
                const host = u.searchParams.get('host') || '';
                const port = Number(u.searchParams.get('port')) || 8794;
                const type = u.searchParams.get('type') || classifyRouteType(host);
                if (host) routes.push(normalizeRouteEntry({ host, port, type }, 0));
                const alt = u.searchParams.get('alt') || '';
                for (const h of alt.split(',').map((x) => x.trim()).filter(Boolean)) {
                    if (!routes.some((r) => r.host === h)) {
                        routes.push(normalizeRouteEntry({ host: h, port, type: classifyRouteType(h) }, routes.length));
                    }
                }
            }
            if (routes.length === 0) return null;
            const mqtt = u.searchParams.get('mqtt') || '';
            if (mqtt && !routes.some((r) => r.type === 'mqtt_wss')) {
                routes.push(normalizeRouteEntry({ type: 'mqtt_wss', label: 'MQTT-WSS Relay', host: mqtt, url: `mqtt://${mqtt}` }, routes.length));
            }
            return {
                id: u.searchParams.get('hubId') || `hub_${routes[0].host.replace(/[^a-z0-9]/gi, '')}`,
                name: String(u.searchParams.get('name') || 'Paired Hub').trim(),
                pairingCode: code,
                mqttChannel: mqtt,
                routes,
                host: routes[0].host,
                port: routes[0].port,
                enabled: true,
            };
        }
        if (proto === 'ws:' || proto === 'wss:') {
            const code = normalizePairingCode(u.searchParams.get('token') || u.searchParams.get('code') || '');
            if (!u.hostname || !code) return null;
            const route = normalizeRouteEntry({ url: `${u.protocol}//${u.host}${u.pathname}`, host: u.hostname, port: Number(u.port) || (proto === 'wss:' ? 443 : 80) }, 0);
            return {
                id: `hub_${u.hostname.replace(/[^a-z0-9]/gi, '')}`,
                name: u.hostname,
                pairingCode: code,
                mqttChannel: '',
                routes: [route],
                host: route.host,
                port: route.port,
                enabled: true,
            };
        }
    } catch {
        return null;
    }
    return null;
}

// ─── Saved Multi-Connection Manager (Add / Edit / Rename / Delete / Reorder) ──
export function upsertBridgeConnection(list = [], conn = {}) {
    const safeList = Array.isArray(list) ? list.slice() : [];
    const routes = (Array.isArray(conn.routes) ? conn.routes : [])
        .map((r, i) => normalizeRouteEntry(r, i))
        .filter((r) => r.url || r.host);
    const primaryRoute = routes[0] || null;
    const normCode = normalizePairingCode(conn.pairingCode || '') || String(conn.pairingCode || '').trim().toUpperCase();
    const primaryKey = primaryRoute
        ? `${String(primaryRoute.host || '').trim().toLowerCase()}:${Number(primaryRoute.port) || 0}`
        : '';

    let idx = conn.id ? safeList.findIndex((c) => c.id === conn.id) : -1;
    if (idx < 0 && primaryKey) {
        idx = safeList.findIndex((c) => (c.routes || []).some(
            (r) => `${String(r.host || '').trim().toLowerCase()}:${Number(r.port) || 0}` === primaryKey,
        ));
    }
    if (idx < 0 && normCode) {
        idx = safeList.findIndex((c) => {
            const cCode = normalizePairingCode(c.pairingCode || '') || String(c.pairingCode || '').trim().toUpperCase();
            return cCode && cCode === normCode;
        });
    }

    const existing = idx >= 0 ? safeList[idx] : null;
    const id = String(existing?.id || conn.id || `hub_${Date.now().toString(36)}`);
    const incomingName = String(conn.name || '').trim().slice(0, 48);
    const resolvedName = (conn.preserveExistingName && existing?.name)
        ? existing.name
        : (incomingName || existing?.name || 'Hub');

    const entry = {
        id,
        name: resolvedName,
        pairingCode: normCode || existing?.pairingCode || '',
        mqttChannel: String(conn.mqttChannel || existing?.mqttChannel || '').trim(),
        routes,
        lastGoodRouteId: String(conn.lastGoodRouteId || existing?.lastGoodRouteId || ''),
        lastConnectedAt: Number(conn.lastConnectedAt || existing?.lastConnectedAt || 0),
        enabled: conn.enabled !== undefined ? conn.enabled !== false : (existing?.enabled !== false),
        updatedAt: Date.now(),
    };
    if (idx >= 0) {
        // Merge routes by url/host so scanning a refreshed QR or auto-saving preserves custom edits
        const mergedRoutes = [...entry.routes];
        for (const oldR of existing.routes || []) {
            if (!mergedRoutes.some((r) => r.url === oldR.url && r.type === oldR.type)) {
                mergedRoutes.push(oldR);
            }
        }
        safeList[idx] = { ...existing, ...entry, routes: mergedRoutes };
    } else {
        safeList.push(entry);
    }
    return safeList;
}

export function renameBridgeConnection(list = [], connId = '', newName = '') {
    const cleaned = String(newName || '').trim().slice(0, 48);
    if (!connId || !cleaned) return Array.isArray(list) ? list.slice() : [];
    return (Array.isArray(list) ? list : []).map((c) => (
        c.id === connId ? { ...c, name: cleaned, updatedAt: Date.now() } : c
    ));
}

export function removeBridgeConnection(list = [], connId = '') {
    return (Array.isArray(list) ? list : []).filter((c) => c.id !== connId);
}

export function reorderBridgeRoute(connection, routeId, delta = -1) {
    if (!connection || !Array.isArray(connection.routes)) return connection;
    const routes = connection.routes.slice();
    const idx = routes.findIndex((r) => r.id === routeId);
    const nextIdx = idx + (delta < 0 ? -1 : 1);
    if (idx < 0 || nextIdx < 0 || nextIdx >= routes.length) return connection;
    const [item] = routes.splice(idx, 1);
    routes.splice(nextIdx, 0, item);
    return {
        ...connection,
        routes: routes.map((r, i) => ({ ...r, priority: (i + 1) * 10 })),
        updatedAt: Date.now(),
    };
}

/**
 * Smart Compute Offload Router with Split-Device KV-Cache Protection.
 * Determines where a given lane ('llm' | 'oob' | 'image' | 'tts') should execute.
 */
export function resolveComputeRoute({
    offloadConfig = {},
    peers = [],
    localHardwareTier = 'mobile-lite',
    lane = 'llm',
    perchanceReady = false,
} = {}) {
    const cfg = offloadConfig && typeof offloadConfig === 'object' ? offloadConfig : {};
    const mode = ['local', 'smart', 'offload', 'cloud'].includes(cfg.mode) ? cfg.mode : 'smart';
    const laneOverride = String(cfg.lanes?.[lane] || 'auto');

    if (laneOverride === 'local' || mode === 'local') {
        return { target: 'local', peerId: '', reason: 'forced_local' };
    }
    if (laneOverride === 'cloud' || mode === 'cloud') {
        return { target: (lane === 'image' && perchanceReady) ? 'perchance' : 'cloud', peerId: '', reason: 'forced_cloud' };
    }

    const capablePeers = (Array.isArray(peers) ? peers : []).filter((p) => {
        if (!p || !p.deviceId) return false;
        if (lane === 'llm') return p.expose?.llm !== false && (p.hardwareTier === 'desktop-gpu' || (p.llmEngines || []).length > 0);
        if (lane === 'image') return p.expose?.image !== false && ((p.imageModels || []).length > 0 || p.hardwareTier === 'desktop-gpu');
        if (lane === 'oob') return p.expose?.oob !== false;
        if (lane === 'tts') return p.expose?.tts !== false && (p.ttsVoices || []).length > 0;
        return false;
    });

    if (laneOverride !== 'auto') {
        const directPeer = capablePeers.find((p) => p.deviceId === laneOverride);
        if (directPeer) return { target: 'peer', peerId: directPeer.deviceId, peerName: directPeer.deviceName, reason: 'lane_override' };
    }

    if (mode === 'offload') {
        const pref = capablePeers.find((p) => p.deviceId === cfg.preferredPeerId) || capablePeers[0];
        if (pref) return { target: 'peer', peerId: pref.deviceId, peerName: pref.deviceName, reason: 'preferred_offload' };
        return { target: 'local', peerId: '', reason: 'offload_unavailable_fallback' };
    }

    // SMART AUTO — Split-Device KV-Cache Protection!
    const desktopPeer = capablePeers.find((p) => p.hardwareTier === 'desktop-gpu');
    const mobilePeer = capablePeers.find((p) => p.hardwareTier !== 'desktop-gpu');
    const localIsHeavy = localHardwareTier === 'desktop-gpu';

    if (lane === 'image') {
        // Keep diffusion off the primary LLM device to preserve KV cache!
        if (localIsHeavy && mobilePeer) {
            return { target: 'peer', peerId: mobilePeer.deviceId, peerName: mobilePeer.deviceName, reason: 'kv_split_secondary' };
        }
        if (perchanceReady) return { target: 'perchance', peerId: '', reason: 'kv_split_perchance' };
        if (!localIsHeavy && desktopPeer) {
            return { target: 'peer', peerId: desktopPeer.deviceId, peerName: desktopPeer.deviceName, reason: 'smart_offload_gpu' };
        }
        return { target: 'local', peerId: '', reason: 'smart_local_fallback' };
    }

    if (lane === 'llm' || lane === 'oob') {
        if (!localIsHeavy && desktopPeer) {
            return { target: 'peer', peerId: desktopPeer.deviceId, peerName: desktopPeer.deviceName, reason: 'smart_offload_pc_llm' };
        }
        return { target: 'local', peerId: '', reason: 'smart_local_primary' };
    }

    if (desktopPeer && !localIsHeavy) {
        return { target: 'peer', peerId: desktopPeer.deviceId, peerName: desktopPeer.deviceName, reason: 'smart_offload_tts' };
    }
    return { target: 'local', peerId: '', reason: 'smart_local_default' };
}
