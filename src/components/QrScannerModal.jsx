/**
 * ✨ GACHASWIPE QR SCANNER MODAL ✨
 * Scans Smart Bridge QR codes from GachaSwipe.com OR VS Code Den.
 * Supports: Live Camera (BarcodeDetector + jsQR fallback), Photo Upload, and Paste Link.
 */
import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { parseSmartPairingUri } from '../utils/bridgeConnector.js';

const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

function decodeImageData(imageData) {
    if (!imageData || !imageData.data || !imageData.width || !imageData.height) return '';
    try {
        const hit = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'attemptBoth',
        });
        return hit && typeof hit.data === 'string' ? hit.data.trim() : '';
    } catch {
        return '';
    }
}

export function QrScannerModal({ onPaired, onClose }) {
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const streamRef = useRef(null);
    const fileInputRef = useRef(null);
    const [camActive, setCamActive] = useState(false);
    const [camError, setCamError] = useState('');
    const [status, setStatus] = useState('Point camera at the QR code in GachaSwipe.com or VS Code Den.');
    const [pasteInput, setPasteInput] = useState('');

    const stopCamera = () => {
        if (streamRef.current) {
            for (const track of streamRef.current.getTracks()) {
                try { track.stop(); } catch { /* ignore */ }
            }
            streamRef.current = null;
        }
        setCamActive(false);
    };

    const handleRawDecoded = (rawText) => {
        const parsed = parseSmartPairingUri(rawText);
        if (!parsed) {
            setStatus('QR detected, but it is not a valid GachaSwipe.com / Den pairing code.');
            return false;
        }
        stopCamera();
        onPaired?.(parsed);
        return true;
    };

    useEffect(() => {
        let alive = true;
        let timer = null;

        async function start() {
            if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
                if (alive) setCamError('Live camera unavailable in this WebView — use Snap Photo or Paste Link below.');
                return;
            }
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { ideal: 'environment' } },
                    audio: false,
                });
                if (!alive) {
                    stream.getTracks().forEach((t) => t.stop());
                    return;
                }
                streamRef.current = stream;
                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                    await videoRef.current.play().catch(() => {});
                }
                setCamActive(true);

                const detector = (typeof window !== 'undefined' && 'BarcodeDetector' in window)
                    ? new window.BarcodeDetector({ formats: ['qr_code'] })
                    : null;

                timer = setInterval(async () => {
                    const video = videoRef.current;
                    const canvas = canvasRef.current;
                    if (!alive || !video || !canvas || video.readyState < 2) return;
                    const w = Math.min(640, video.videoWidth || 0);
                    const h = Math.min(640, video.videoHeight || 0);
                    if (!w || !h) return;
                    if (detector) {
                        try {
                            const hits = await detector.detect(video);
                            if (hits && hits[0]?.rawValue) {
                                handleRawDecoded(hits[0].rawValue);
                                return;
                            }
                        } catch { /* fallback to jsQR */ }
                    }
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d', { willReadFrequently: true });
                    if (!ctx) return;
                    ctx.drawImage(video, 0, 0, w, h);
                    const decoded = decodeImageData(ctx.getImageData(0, 0, w, h));
                    if (decoded) handleRawDecoded(decoded);
                }, 220);
            } catch {
                if (alive) {
                    setCamError('Camera permission denied or unavailable — use Snap Photo or Paste Link below.');
                }
            }
        }

        start();
        return () => {
            alive = false;
            if (timer) clearInterval(timer);
            stopCamera();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handlePhotoFile = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setStatus('Scanning photo...');
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
            try {
                const maxSide = 1024;
                const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const canvas = canvasRef.current || document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, w, h);
                const decoded = decodeImageData(ctx.getImageData(0, 0, w, h));
                if (!decoded) {
                    setStatus('No QR code detected in that image. Try brighter lighting or closer framing.');
                } else {
                    handleRawDecoded(decoded);
                }
            } finally {
                URL.revokeObjectURL(url);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            setStatus('Could not read that image.');
        };
        img.src = url;
        e.target.value = '';
    };

    const handleApplyPaste = () => {
        const val = pasteInput.trim();
        if (!val) return;
        if (!handleRawDecoded(val)) {
            setStatus('Invalid link. Paste a gachachat://pair?... link or ws://...?token=DEN-... URL.');
        }
    };

    return (
        <div
            onClick={() => { stopCamera(); onClose?.(); }}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 100050,
                background: 'rgba(2, 6, 12, 0.88)',
                backdropFilter: 'blur(8px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '14px',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    width: '100%',
                    maxWidth: '420px',
                    background: 'rgba(8, 12, 22, 0.98)',
                    border: '1px solid #00E5FF',
                    borderRadius: '10px',
                    boxShadow: '0 0 32px rgba(0, 229, 255, 0.28)',
                    overflow: 'hidden',
                    fontFamily: MONO,
                    color: '#EBE3D6',
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '12px 16px',
                        borderBottom: '1px solid rgba(0, 229, 255, 0.28)',
                        background: 'rgba(0, 229, 255, 0.06)',
                    }}
                >
                    <span style={{ color: '#00E5FF', fontWeight: 800, fontSize: '12.5px', letterSpacing: '0.08em' }}>
                        &gt; SCAN_BRIDGE_QR
                    </span>
                    <button
                        type="button"
                        onClick={() => { stopCamera(); onClose?.(); }}
                        style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '50%',
                            border: '1px solid rgba(255, 42, 133, 0.5)',
                            background: 'rgba(255, 42, 133, 0.12)',
                            color: '#FF2A85',
                            fontWeight: 'bold',
                            cursor: 'pointer',
                        }}
                    >
                        ✕
                    </button>
                </div>

                <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div
                        style={{
                            position: 'relative',
                            width: '100%',
                            aspectRatio: '1 / 1',
                            maxHeight: '260px',
                            borderRadius: '8px',
                            overflow: 'hidden',
                            border: '1px solid rgba(0, 229, 255, 0.4)',
                            background: '#03050a',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        <video
                            ref={videoRef}
                            playsInline
                            muted
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: camActive ? 'block' : 'none' }}
                        />
                        {camActive && (
                            <div
                                style={{
                                    position: 'absolute',
                                    width: '62%',
                                    height: '62%',
                                    border: '2px solid #00E5FF',
                                    borderRadius: '12px',
                                    boxShadow: '0 0 0 999px rgba(0,0,0,0.38), inset 0 0 20px rgba(0,229,255,0.35)',
                                    pointerEvents: 'none',
                                }}
                            />
                        )}
                        {!camActive && (
                            <div style={{ padding: '18px', textAlign: 'center', fontSize: '10.5px', color: 'rgba(235,244,250,0.65)', lineHeight: 1.5 }}>
                                {camError || 'Starting camera...'}
                            </div>
                        )}
                        <canvas ref={canvasRef} style={{ display: 'none' }} />
                    </div>

                    <div style={{ fontSize: '10px', color: '#00E5FF', textAlign: 'center', minHeight: '14px', lineHeight: 1.4 }}>
                        {status}
                    </div>

                    <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        style={{
                            width: '100%',
                            padding: '10px 12px',
                            borderRadius: '6px',
                            border: '1px solid rgba(0, 229, 255, 0.55)',
                            background: 'rgba(0, 229, 255, 0.12)',
                            color: '#00E5FF',
                            fontFamily: MONO,
                            fontSize: '11px',
                            fontWeight: 800,
                            letterSpacing: '0.06em',
                            cursor: 'pointer',
                        }}
                    >
                        📷 SNAP / UPLOAD QR PHOTO
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        style={{ display: 'none' }}
                        onChange={handlePhotoFile}
                    />

                    <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '10px' }}>
                        <div style={{ fontSize: '9.5px', color: 'rgba(235,244,250,0.6)', marginBottom: '5px', letterSpacing: '0.06em' }}>
                            OR PASTE PAIRING LINK
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                            <input
                                type="text"
                                placeholder="gachachat://pair?..."
                                value={pasteInput}
                                onChange={(e) => setPasteInput(e.target.value)}
                                style={{
                                    flex: 1,
                                    padding: '8px 10px',
                                    background: 'rgba(0,0,0,0.45)',
                                    border: '1px solid rgba(0,229,255,0.3)',
                                    borderRadius: '4px',
                                    color: '#EBE3D6',
                                    fontFamily: MONO,
                                    fontSize: '10.5px',
                                }}
                            />
                            <button
                                type="button"
                                onClick={handleApplyPaste}
                                style={{
                                    padding: '8px 12px',
                                    borderRadius: '4px',
                                    border: '1px solid rgba(255, 42, 133, 0.55)',
                                    background: 'rgba(255, 42, 133, 0.14)',
                                    color: '#FF2A85',
                                    fontFamily: MONO,
                                    fontSize: '10.5px',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                }}
                            >
                                APPLY
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default QrScannerModal;
