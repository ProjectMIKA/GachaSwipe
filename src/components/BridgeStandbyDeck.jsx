/**
 * ✨ GACHASWIPE BRIDGE STANDBY DECK ✨
 * Full-screen glowing phone GPU / LLM / TTS relay monitor — parity with GachaChat!
 * Keep this open while offloading compute from VS Code Den or GachaSwipe.com.
 */
import React from 'react';

const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

export function BridgeStandbyDeck({
    snap = {},
    cfg = {},
    onConnect,
    onDisconnect,
    onSyncNow,
    onClose,
}) {
    const target = cfg.clientTarget || {};
    const connected = Boolean(snap.connected);
    const logs = Array.isArray(snap.logs) ? snap.logs : [];
    const hostLabel = String(
        snap.hostName ||
        target.hostName ||
        ((target.routeType === 'mqtt_wss' || String(target.host || '').trim().toLowerCase() === 'mqtt-bridge')
            ? 'GachaSwipe.com'
            : 'VS Code Den'),
    );
    const accent = connected ? '#00FF9D' : '#00E5FF';

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 100040,
                background: 'radial-gradient(circle at top, rgba(0, 229, 255, 0.12) 0%, #050308 58%)',
                display: 'flex',
                flexDirection: 'column',
                padding: '16px',
                gap: '12px',
                fontFamily: MONO,
                color: '#EBE3D6',
                boxSizing: 'border-box',
                overflow: 'hidden',
            }}
        >
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: accent, fontWeight: 800, fontSize: '13.5px', letterSpacing: '0.1em', textShadow: `0 0 12px ${accent}66` }}>
                    <span>⚡</span>
                    <span>&gt; BRIDGE_STANDBY_DECK</span>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    style={{
                        padding: '8px 12px',
                        borderRadius: '6px',
                        border: '1px solid rgba(0, 229, 255, 0.45)',
                        background: 'rgba(0, 229, 255, 0.1)',
                        color: '#00E5FF',
                        fontFamily: MONO,
                        fontSize: '10.5px',
                        fontWeight: 800,
                        letterSpacing: '0.06em',
                        cursor: 'pointer',
                    }}
                >
                    ← BACK
                </button>
            </div>

            {/* Live Link Status Card */}
            <div
                style={{
                    flexShrink: 0,
                    padding: '14px',
                    borderRadius: '10px',
                    border: `1px solid ${connected ? '#00FF9D' : 'rgba(255, 42, 133, 0.48)'}`,
                    background: 'rgba(6, 10, 20, 0.82)',
                    boxShadow: connected ? '0 0 24px rgba(0, 255, 157, 0.22)' : '0 0 16px rgba(255, 42, 133, 0.1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 800, color: connected ? '#00FF9D' : '#FF2A85', letterSpacing: '0.08em' }}>
                        {connected ? `● LINKED TO ${hostLabel.toUpperCase()}` : `○ WAITING FOR ${hostLabel.toUpperCase()}`}
                    </span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                            type="button"
                            disabled={!connected || snap.syncing}
                            onClick={onSyncNow}
                            style={{
                                padding: '7px 10px',
                                borderRadius: '5px',
                                border: '1px solid rgba(0, 229, 255, 0.45)',
                                background: 'rgba(0, 229, 255, 0.1)',
                                color: '#00E5FF',
                                fontFamily: MONO,
                                fontSize: '10px',
                                fontWeight: 800,
                                cursor: (!connected || snap.syncing) ? 'not-allowed' : 'pointer',
                                opacity: (!connected || snap.syncing) ? 0.45 : 1,
                            }}
                        >
                            {snap.syncing ? 'SYNCING...' : 'SYNC NOW'}
                        </button>
                        <button
                            type="button"
                            onClick={connected ? onDisconnect : onConnect}
                            style={{
                                padding: '7px 12px',
                                borderRadius: '5px',
                                border: `1px solid ${connected ? 'rgba(255, 42, 133, 0.55)' : 'rgba(0, 255, 157, 0.55)'}`,
                                background: connected ? 'rgba(255, 42, 133, 0.14)' : 'rgba(0, 255, 157, 0.14)',
                                color: connected ? '#FF2A85' : '#00FF9D',
                                fontFamily: MONO,
                                fontSize: '10px',
                                fontWeight: 800,
                                cursor: 'pointer',
                            }}
                        >
                            {connected ? 'DISCONNECT' : 'CONNECT'}
                        </button>
                    </div>
                </div>

                <div style={{ fontSize: '10.5px', color: 'rgba(235, 244, 250, 0.7)', lineHeight: 1.65 }}>
                    <div>HOST: {target.host || '(not configured)'}:{target.port || 8794}</div>
                    <div>CODE: {target.pairingCode || '(unset)'}</div>
                    <div>
                        GPU RELAY: <b style={{ color: cfg.exposeGpu !== false ? '#00FF9D' : '#FF6B9D' }}>{cfg.exposeGpu !== false ? 'ENABLED' : 'OFF'}</b>
                        {' · '}
                        LLM RELAY: <b style={{ color: cfg.exposeLlm !== false ? '#00FF9D' : '#FF6B9D' }}>{cfg.exposeLlm !== false ? 'ENABLED' : 'OFF'}</b>
                        {' · '}
                        TTS RELAY: <b style={{ color: cfg.exposeTts !== false ? '#00FF9D' : '#FF6B9D' }}>{cfg.exposeTts !== false ? 'ENABLED' : 'OFF'}</b>
                    </div>
                    {snap.lastSyncSummary && (
                        <div style={{ color: '#00E5FF', marginTop: '2px' }}>LAST SYNC: {snap.lastSyncSummary}</div>
                    )}
                </div>
            </div>

            {/* Scrollable Live Telemetry */}
            <div
                style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    padding: '12px',
                    borderRadius: '10px',
                    border: '1px solid rgba(0, 229, 255, 0.25)',
                    background: 'rgba(4, 8, 16, 0.85)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                }}
            >
                <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#00E5FF', letterSpacing: '0.1em', marginBottom: '6px' }}>
                    &gt; BRIDGE_TELEMETRY
                </div>
                {logs.length === 0 ? (
                    <div style={{ fontSize: '10.5px', color: 'rgba(235, 244, 250, 0.5)', lineHeight: 1.5 }}>
                        Idle — waiting for image gen, LLM, or sync requests from VS Code Den or GachaSwipe.com...
                    </div>
                ) : (
                    logs.slice(-50).reverse().map((entry, idx) => (
                        <div
                            key={idx}
                            style={{
                                fontSize: '10px',
                                padding: '5px 0',
                                borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
                                color: '#EBE3D6',
                                lineHeight: 1.4,
                            }}
                        >
                            <span style={{ color: '#00FF9D', marginRight: '6px' }}>[{entry.time || '--'}]</span>
                            {entry.text}
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}

export default BridgeStandbyDeck;
