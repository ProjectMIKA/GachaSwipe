// ✨ GACHASWIPE SOUL BIRTH CEREMONY MODAL — Awaken an NPC Lore entry into a full Character Card ✨
// Flow: explain -> portrait (editable prompt + unlimited retakes) -> forging -> awakened.
import React, { useEffect, useRef, useState } from 'react';
import { buildNpcPortraitPrompt, SOUL_BIRTH_PHASES } from '../../utils/soulBirthEngine.js';

export default function SoulBirthModal({
    open,
    npcEntry,
    originWaifu,
    onGeneratePortrait,
    onPromoteNpc,
    onClose,
    onOpenCharacter,
}) {
    const [stage, setStage] = useState('explain');
    const [prompt, setPrompt] = useState('');
    const [negativePrompt, setNegativePrompt] = useState('lowres, bad anatomy, bad hands, text, watermark, blurry');
    const [portraitUrl, setPortraitUrl] = useState('');
    const [generatingPortrait, setGeneratingPortrait] = useState(false);
    const [portraitStatus, setPortraitStatus] = useState('');
    const [portraitError, setPortraitError] = useState('');
    const [retakeCount, setRetakeCount] = useState(0);
    const [forgePhase, setForgePhase] = useState('awakening');
    const [forgeStream, setForgeStream] = useState('');
    const [forgeError, setForgeError] = useState('');
    const [bornCharacter, setBornCharacter] = useState(null);
    const abortRef = useRef(null);

    useEffect(() => {
        if (!open || !npcEntry) return;
        setStage('explain');
        setPrompt(buildNpcPortraitPrompt(npcEntry));
        setNegativePrompt('lowres, bad anatomy, bad hands, text, watermark, blurry');
        setPortraitUrl('');
        setGeneratingPortrait(false);
        setPortraitStatus('');
        setPortraitError('');
        setRetakeCount(0);
        setForgePhase('awakening');
        setForgeStream('');
        setForgeError('');
        setBornCharacter(null);
    }, [open, npcEntry]);

    useEffect(() => () => {
        if (abortRef.current) {
            try { abortRef.current.abort(); } catch { /* ignore */ }
            abortRef.current = null;
        }
    }, []);

    if (!open || !npcEntry) return null;

    const handleCancel = () => {
        if (abortRef.current) {
            try { abortRef.current.abort(); } catch { /* ignore */ }
            abortRef.current = null;
        }
        onClose?.();
    };

    const handleGeneratePortrait = async () => {
        if (typeof onGeneratePortrait !== 'function') {
            setPortraitError('Image generator unavailable right now.');
            return;
        }
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setGeneratingPortrait(true);
        setPortraitError('');
        setPortraitStatus('Summoning portrait...');
        try {
            const url = await onGeneratePortrait({
                prompt,
                negativePrompt,
                signal: ctrl.signal,
                onProgress: (status) => setPortraitStatus(String(status || 'Rendering...')),
            });
            if (!ctrl.signal.aborted && url) {
                setPortraitUrl(url);
                setRetakeCount((c) => c + 1);
                setPortraitStatus('');
            }
        } catch (err) {
            if (!ctrl.signal.aborted) {
                setPortraitError(String(err?.message || err || 'Portrait failed.'));
                setPortraitStatus('');
            }
        } finally {
            if (abortRef.current === ctrl) abortRef.current = null;
            setGeneratingPortrait(false);
        }
    };

    const handleForgeSoul = async () => {
        if (typeof onPromoteNpc !== 'function') {
            setForgeError('Soul Birth handler unavailable.');
            return;
        }
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setStage('forging');
        setForgePhase('awakening');
        setForgeStream('');
        setForgeError('');
        try {
            const res = await onPromoteNpc({
                loreEntry: npcEntry,
                portraitDataUrl: portraitUrl,
                signal: ctrl.signal,
                onProgress: (p) => setForgePhase(String(p || 'forging')),
                onDelta: (d) => setForgeStream((prev) => (prev + String(d || '')).slice(-600)),
            });
            if (ctrl.signal.aborted) return;
            if (!res?.ok || !res.characterId) {
                setForgeError(res?.error || 'Could not forge soul.');
                return;
            }
            setBornCharacter(res);
            setForgePhase('born');
            setStage('awakened');
        } catch (err) {
            if (!ctrl.signal.aborted) setForgeError(String(err?.message || err || 'Soul forging failed.'));
        } finally {
            if (abortRef.current === ctrl) abortRef.current = null;
        }
    };

    const currentIdx = Math.max(0, SOUL_BIRTH_PHASES.findIndex((p) => p.id === forgePhase));
    const accent = originWaifu?.soulAccent || '#FFD54F';
    const primary = originWaifu?.soulColor || '#00E5FF';

    return (
        <div
            className="gs-sg-modal-backdrop"
            style={{ zIndex: 10020 }}
            onClick={handleCancel}
        >
            <div
                className="gs-sg-raised-window"
                style={{ '--node-color': accent, maxWidth: 540, width: '94vw' }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div>
                        <div style={{ fontSize: 9.5, letterSpacing: '0.16em', color: accent }}>SOUL BIRTH CEREMONY</div>
                        <div style={{ fontSize: 16, fontWeight: 900, color: '#fff' }}>{npcEntry.name}</div>
                    </div>
                    <button type="button" className="gs-sg-circle-btn close" onClick={handleCancel}>✕</button>
                </div>

                {stage === 'explain' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12, color: '#EBE3D6' }}>
                        <div style={{ lineHeight: 1.5 }}>
                            Awaken <strong>{npcEntry.name}</strong> from <strong>{originWaifu?.name || 'this character'}</strong>&apos;s
                            Lore into a standalone Character Card while keeping both souls bidirectionally linked.
                        </div>
                        <div className="gs-sg-card" style={{ display: 'grid', gap: 6, fontSize: 11.5 }}>
                            <div><strong style={{ color: accent }}>1. Portrait Studio First</strong> — Generate & retake until the face matches your vision.</div>
                            <div><strong style={{ color: primary }}>2. LLM Soul Forging</strong> — Builds full personality, greeting, & appearance lock.</div>
                            <div><strong style={{ color: '#FFD54F' }}>3. Bidirectional Link</strong> — Keeps canonical appearance & beat live inside 1-on-1 chats.</div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                            <button type="button" className="gs-sg-btn ghost" onClick={handleCancel}>CANCEL</button>
                            <button type="button" className="gs-sg-btn" style={{ borderColor: accent, color: accent }} onClick={() => setStage('portrait')}>
                                BEGIN PORTRAIT STUDIO →
                            </button>
                        </div>
                    </div>
                )}

                {stage === 'portrait' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                            <div
                                style={{
                                    width: 140,
                                    height: 180,
                                    borderRadius: 10,
                                    overflow: 'hidden',
                                    border: `1px solid ${portraitUrl ? accent : 'rgba(255,255,255,0.2)'}`,
                                    background: 'rgba(0,0,0,0.4)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    textAlign: 'center',
                                    fontSize: 11,
                                    padding: portraitUrl ? 0 : 8,
                                    color: 'rgba(235,227,214,0.7)',
                                }}
                            >
                                {portraitUrl ? (
                                    <img src={portraitUrl} alt={npcEntry.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                ) : (
                                    <span>{generatingPortrait ? (portraitStatus || 'Rendering...') : 'No portrait yet'}</span>
                                )}
                            </div>
                            <div style={{ flex: 1, minWidth: 200, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                <textarea className="gs-sg-textarea" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={generatingPortrait} />
                                <input className="gs-sg-input" value={negativePrompt} onChange={(e) => setNegativePrompt(e.target.value)} disabled={generatingPortrait} placeholder="Negative prompt..." />
                                <button type="button" className="gs-sg-btn" onClick={handleGeneratePortrait} disabled={generatingPortrait}>
                                    {generatingPortrait ? 'RENDERING...' : (retakeCount > 0 ? `RETAKE (#${retakeCount + 1})` : 'GENERATE PORTRAIT')}
                                </button>
                                {portraitError && <div style={{ fontSize: 11, color: '#ff6b6b' }}>{portraitError}</div>}
                            </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                            <button type="button" className="gs-sg-btn ghost" onClick={() => setStage('explain')} disabled={generatingPortrait}>← BACK</button>
                            <div style={{ display: 'flex', gap: 8 }}>
                                <button type="button" className="gs-sg-btn ghost" onClick={handleCancel}>CANCEL</button>
                                <button type="button" className="gs-sg-btn" style={{ borderColor: accent, color: accent }} onClick={handleForgeSoul} disabled={generatingPortrait}>
                                    {portraitUrl ? 'FORGE SOUL →' : 'SKIP & FORGE →'}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {stage === 'forging' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '8px 0' }}>
                        <div style={{ textAlign: 'center', fontSize: 12.5 }}>Forging <strong style={{ color: accent }}>{npcEntry.name}</strong>…</div>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap' }}>
                            {SOUL_BIRTH_PHASES.map((p, idx) => {
                                const done = idx < currentIdx || forgePhase === 'born';
                                const active = idx === currentIdx && !done;
                                return (
                                    <span
                                        key={p.id}
                                        style={{
                                            fontSize: 10,
                                            padding: '3px 8px',
                                            borderRadius: 99,
                                            border: `1px solid ${done ? primary : (active ? accent : 'rgba(255,255,255,0.2)')}`,
                                            color: done ? primary : (active ? accent : 'rgba(255,255,255,0.5)'),
                                        }}
                                    >
                                        {p.label}
                                    </span>
                                );
                            })}
                        </div>
                        {forgeStream && (
                            <pre style={{ maxHeight: 130, overflowY: 'auto', fontSize: 10.5, padding: 8, background: 'rgba(0,0,0,0.4)', borderRadius: 6, whiteSpace: 'pre-wrap', margin: 0 }}>
                                {forgeStream}
                            </pre>
                        )}
                        {forgeError && (
                            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', alignItems: 'center' }}>
                                <span style={{ color: '#ff6b6b', fontSize: 11.5 }}>{forgeError}</span>
                                <button type="button" className="gs-sg-btn" onClick={handleForgeSoul}>RETRY</button>
                            </div>
                        )}
                    </div>
                )}

                {stage === 'awakened' && bornCharacter && (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
                        {bornCharacter.avatarDataUrl && (
                            <img src={bornCharacter.avatarDataUrl} alt={bornCharacter.name} style={{ width: 108, height: 108, borderRadius: '50%', objectFit: 'cover', border: `2px solid ${accent}` }} />
                        )}
                        <div style={{ fontSize: 10, letterSpacing: '0.18em', color: accent }}>SOUL AWAKENED</div>
                        <div style={{ fontSize: 18, fontWeight: 900 }}>{bornCharacter.name}</div>
                        <div style={{ fontSize: 11, color: accent }}>Linked to {originWaifu?.name || 'Origin'}</div>
                        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                            <button type="button" className="gs-sg-btn ghost" onClick={handleCancel}>RETURN</button>
                            <button
                                type="button"
                                className="gs-sg-btn"
                                style={{ borderColor: primary, color: primary }}
                                onClick={() => { onOpenCharacter?.(bornCharacter.characterId); onClose?.(); }}
                            >
                                OPEN SOUL GEM →
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
