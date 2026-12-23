/**
 * ✨ MIKA'S CLOUD SYNC PANEL ✨
 *
 * WHY: one shared UI, both platforms — the panel lives inside DATA_MANAGEMENT
 * (App.jsx) and renders identically on the Layla WebView and gachaswipe.com.
 * All the doctrine lives in the pure modules (oauth/googleOAuth.js,
 * store/googleDriveStore.js, syncSession.js); this file is only WIRING:
 * device-local state in app_meta, the device-code ceremony, and SYNC NOW.
 *
 * UX law (Master's ruling): never silent — every phase change lands in the
 * status line, conflicts are COUNTED out loud, and errors show the real
 * message (honest-errors doctrine).
 *
 * Receives `execSql(query, params)` and `t(key, fallback)` as props so the
 * host app owns the bridge and the translation layer.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { startDeviceCode, pollForToken, loadFreshAccessToken, refreshAccessToken } from '../utils/sync/oauth/googleOAuth.js';
import { GOOGLE_OAUTH, assertGoogleConfigured, isGoogleConfigured, resolveGoogleConfig } from '../utils/sync/oauth/googleOAuthConfig.js';
import { createGoogleDriveStore } from '../utils/sync/store/googleDriveStore.js';
import { runSyncSession, readAppMeta, writeAppMeta, getOrCreateDeviceId, APP_META_KEYS } from '../utils/sync/syncSession.js';
import { deriveSyncKey, SYNC_MIN_PASSPHRASE, SYNC_PASSPHRASE_META_KEY } from '../utils/sync/syncKeys.js';

const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";
const CYAN_BTN = {
    flex: 1, padding: '10px', borderRadius: '4px', fontFamily: MONO, fontSize: '10px',
    fontWeight: 'bold', letterSpacing: '0.05em', transition: 'all 0.2s',
    borderColor: 'rgba(0, 229, 255, 0.4)', color: '#00E5FF', background: 'rgba(0, 229, 255, 0.08)',
};

async function readTokens(execSql) {
    const raw = await readAppMeta(execSql, APP_META_KEYS.GOOGLE_TOKENS);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed.accessToken === 'string' ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * Effective Google client ID. Supports the DEV-project hot-swap so Master can
 * run the live gate against a Personal-mode project before the PROD project's
 * streamlined verification lands:
 *   globalThis.__GS_DRIVE_CLIENT_ID__ = '<id>.apps.googleusercontent.com'
 */
function resolveClientId() {
    const override = typeof globalThis !== 'undefined' ? globalThis.__GS_DRIVE_CLIENT_ID__ : '';
    return resolveGoogleConfig(GOOGLE_OAUTH, { clientIdOverride: override }).clientId;
}

export function CloudSyncPanel({ execSql, t }) {
    const [tokens, setTokens] = useState(null);
    const [passphrase, setPassphrase] = useState('');
    const [passSaved, setPassSaved] = useState(false);
    const [phase, setPhase] = useState('loading'); // loading | idle | device_code | syncing
    const [deviceFlow, setDeviceFlow] = useState(null);
    const [status, setStatus] = useState('');
    const [lastSync, setLastSync] = useState(null);
    const abortRef = useRef(null);

    const configured = isGoogleConfigured({ ...GOOGLE_OAUTH, clientId: resolveClientId() });

    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const [loadedTokens, savedPass] = await Promise.all([
                    readTokens(execSql),
                    readAppMeta(execSql, SYNC_PASSPHRASE_META_KEY),
                ]);
                if (!alive) return;
                setTokens(loadedTokens);
                if (savedPass) {
                    setPassphrase(savedPass);
                    setPassSaved(true);
                }
            } catch {
                // A dead bridge already shouts elsewhere; the panel just stays sane.
            }
            if (alive) setPhase('idle');
        })();
        return () => {
            alive = false;
            if (abortRef.current) abortRef.current.aborted = true;
        };
    }, [execSql]);

    const saveTokens = useCallback(async (next) => {
        await writeAppMeta(execSql, APP_META_KEYS.GOOGLE_TOKENS, JSON.stringify(next));
        setTokens(next);
    }, [execSql]);

    const handleConnect = useCallback(async () => {
        try {
            assertGoogleConfigured(GOOGLE_OAUTH);
            setPhase('device_code');
            setStatus(t('cloud_sync_waiting', 'WAITING FOR GOOGLE APPROVAL...'));
            const flow = await startDeviceCode({ clientId: resolveClientId(), scope: GOOGLE_OAUTH.scope }, {});
            setDeviceFlow({ userCode: flow.userCode, verificationUrl: flow.verificationUrl });
            const controller = { aborted: false };
            abortRef.current = controller;
            const fresh = await pollForToken({
                clientId: resolveClientId(),
                deviceCode: flow.deviceCode,
                interval: flow.interval,
                expiresIn: flow.expiresIn,
                signal: controller,
            }, {});
            await saveTokens(fresh);
            setDeviceFlow(null);
            setPhase('idle');
            setStatus(t('cloud_sync_connected', '>< GOOGLE_DRIVE CONNECTED'));
        } catch (err) {
            setDeviceFlow(null);
            setPhase('idle');
            setStatus(String(err && err.message ? err.message : err));
        }
    }, [saveTokens, t]);

    const handleCancelConnect = useCallback(() => {
        if (abortRef.current) abortRef.current.aborted = true;
        setDeviceFlow(null);
        setPhase('idle');
        setStatus(t('cloud_sync_cancelled', 'CONNECTION CANCELLED.'));
    }, [t]);

    const handleSavePass = useCallback(async () => {
        const pass = String(passphrase || '');
        if (pass.length < SYNC_MIN_PASSPHRASE) {
            setStatus(t('cloud_sync_pass_short', `Passphrase must be at least ${SYNC_MIN_PASSPHRASE} characters.`));
            return;
        }
        await writeAppMeta(execSql, SYNC_PASSPHRASE_META_KEY, pass);
        setPassSaved(true);
        setStatus(t('cloud_sync_pass_saved', '>< SYNC_PASSPHRASE SAVED — use the same one on your other device.'));
    }, [execSql, passphrase, t]);

    const handleSync = useCallback(async () => {
        if (!tokens) {
            setStatus(t('cloud_sync_need_connect', 'Connect Google Drive first.'));
            return;
        }
        if (!passSaved) {
            setStatus(t('cloud_sync_need_pass', 'Set the sync passphrase first.'));
            return;
        }
        setPhase('syncing');
        try {
            const key = await deriveSyncKey({ passphrase }, {});
            const deviceId = await getOrCreateDeviceId(execSql, {});
            const tokenStore = { save: (fresh) => saveTokens(fresh) };
            const getAccessToken = async (forceRefresh) => {
                const current = await readTokens(execSql);
                if (forceRefresh) {
                    const fresh = await refreshAccessToken({ clientId: resolveClientId(), refreshToken: current && current.refreshToken }, {});
                    await saveTokens(fresh);
                    return fresh.accessToken;
                }
                return loadFreshAccessToken({ clientId: resolveClientId(), tokens: current || tokens, tokenStore }, {});
            };
            const store = createGoogleDriveStore({ getAccessToken }, {});
            const result = await runSyncSession({
                execSql,
                store,
                deviceId,
                key,
                onProgress: (p) => setStatus(`[SYNC] ${String(p).toUpperCase()}...`),
            }, {});
            setLastSync(result);
            setPhase('idle');
            const conflictNote = result.conflicts.length
                ? ` · ⚠️ ${result.conflicts.length} ${t('cloud_sync_conflicts', 'conflict(s) resolved — newest wins')}`
                : '';
            setStatus(`> SYNC_COMPLETE — ${result.fetched} ${t('cloud_sync_pulled', 'pulled')} · ${result.pushed} ${t('cloud_sync_pushed', 'pushed')}${conflictNote}`);
        } catch (err) {
            setPhase('idle');
            setStatus(String(err && err.message ? err.message : err));
        }
    }, [execSql, tokens, passphrase, passSaved, saveTokens, t]);

    const handleDisconnect = useCallback(async () => {
        await writeAppMeta(execSql, APP_META_KEYS.GOOGLE_TOKENS, '');
        setTokens(null);
        setStatus(t('cloud_sync_disconnected', '>< GOOGLE_DRIVE DISCONNECTED'));
    }, [execSql, t]);

    return (
        <div className="list-item" style={{ flexDirection: 'column', alignItems: 'flex-start', border: '1px solid rgba(181, 51, 255, 0.2)', background: 'rgba(181, 51, 255, 0.03)', marginBottom: '12px' }}>
            <div style={{ fontWeight: 'bold', marginBottom: '12px', color: '#B533FF', fontFamily: MONO, letterSpacing: '0.1em' }}>
                {t('cloud_sync', '> CLOUD_SYNC')}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '12px', fontFamily: MONO, lineHeight: 1.4 }}>
                {t('cloud_sync_desc', '// Sync the same save between this app and gachaswipe.com through YOUR OWN Google Drive. End-to-end encrypted — Google only ever sees ciphertext. On both devices: same Google account + same passphrase.')}
            </div>

            {!configured && (
                <div style={{ fontSize: '11px', color: '#FFD700', fontFamily: MONO, marginBottom: '10px', lineHeight: 1.4 }}>
                    {t('cloud_sync_unconfigured', '// Not configured yet: add the Google client ID in src/utils/sync/oauth/googleOAuthConfig.js.')}
                </div>
            )}

            <div style={{ display: 'flex', gap: '8px', width: '100%', marginBottom: '10px' }}>
                {!tokens ? (
                    <button
                        className="btn btn-outline"
                        onClick={handleConnect}
                        disabled={!configured || phase === 'device_code'}
                        style={{ ...CYAN_BTN, opacity: !configured || phase === 'device_code' ? 0.5 : 1 }}
                    >
                        {phase === 'device_code' ? '...' : t('cloud_sync_connect', '> CONNECT_GOOGLE_DRIVE')}
                    </button>
                ) : (
                    <button className="btn btn-outline" onClick={handleDisconnect} style={CYAN_BTN}>
                        {t('cloud_sync_disconnect', '> DISCONNECT')}
                    </button>
                )}
            </div>

            {deviceFlow && (
                <div style={{ width: '100%', marginBottom: '10px', padding: '10px', border: '1px dashed rgba(0, 229, 255, 0.4)', borderRadius: '4px', fontFamily: MONO, fontSize: '11px', color: '#00E5FF', lineHeight: 1.5 }}>
                    <div>{t('cloud_sync_code_intro', 'Open this link on any device and enter the code:')}</div>
                    <div style={{ margin: '6px 0', fontWeight: 'bold', fontSize: '16px', letterSpacing: '0.2em' }}>{deviceFlow.userCode}</div>
                    <a href={deviceFlow.verificationUrl} target="_blank" rel="noreferrer" style={{ color: '#00E5FF', textDecoration: 'underline' }}>{deviceFlow.verificationUrl}</a>
                    <div style={{ marginTop: '8px' }}>
                        <button className="btn btn-outline" onClick={handleCancelConnect} style={{ ...CYAN_BTN, padding: '6px 12px' }}>
                            {t('cloud_sync_cancel', '> CANCEL')}
                        </button>
                    </div>
                </div>
            )}

            <div style={{ display: 'flex', gap: '8px', width: '100%', marginBottom: '10px' }}>
                <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => { setPassphrase(e.target.value); setPassSaved(false); }}
                    placeholder={t('cloud_sync_pass_placeholder', 'sync passphrase (min 6 chars)')}
                    style={{ flex: 1, padding: '10px', background: 'rgba(0, 0, 0, 0.4)', border: '1px solid rgba(181, 51, 255, 0.35)', borderRadius: '4px', color: '#fff', fontFamily: MONO, fontSize: '11px' }}
                />
                <button className="btn btn-outline" onClick={handleSavePass} style={{ ...CYAN_BTN, flex: '0 0 auto', padding: '10px 14px' }}>
                    {passSaved ? t('cloud_sync_pass_saved_btn', 'SAVED') : t('cloud_sync_pass_save', '> SAVE')}
                </button>
            </div>

            <button
                className="btn btn-outline"
                onClick={handleSync}
                disabled={phase === 'syncing' || !tokens || !passSaved}
                style={{ width: '100%', padding: '12px', borderRadius: '4px', fontFamily: MONO, fontSize: '11px', fontWeight: 'bold', letterSpacing: '0.05em', borderColor: 'rgba(0, 229, 255, 0.4)', color: '#00E5FF', background: 'rgba(0, 229, 255, 0.08)', opacity: phase === 'syncing' || !tokens || !passSaved ? 0.5 : 1 }}
            >
                {phase === 'syncing' ? '...' : t('cloud_sync_sync_now', '⟳ SYNC NOW')}
            </button>

            {status && (
                <div style={{ marginTop: '8px', fontSize: '10px', color: 'var(--text-dim)', fontFamily: MONO, lineHeight: 1.5, wordBreak: 'break-word' }}>
                    {status}
                </div>
            )}
            {lastSync && (
                <div style={{ marginTop: '4px', fontSize: '10px', color: '#00E5FF', fontFamily: MONO }}>
                    {t('cloud_sync_last', '> LAST_SYNC')}: {new Date(lastSync.lastSyncedAt).toLocaleString()}
                </div>
            )}
        </div>
    );
}


