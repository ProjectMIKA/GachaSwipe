// ✨ GACHASWIPE SOUL GEM CONSTELLATION — Cyberpunk Facelift (Full Untruncated Memories) ✨
// Keeps GachaSwipe's existing Quick-Glance Profile & DatingProfileHUD 100% untouched!
// Uses zero-LLM deterministic extractSoulIdentityCards() + neon-cyan/hot-pink glass styling.
import React, { useMemo, useState } from 'react';
import { extractSoulIdentityCards } from '../../utils/soulIdentityAdapter.js';

const PILLARS = [
    { id: 'identity', label: 'IDENTITY', color: '#00E5FF', icon: '◈' },
    { id: 'heart', label: 'HEART', color: '#FF107A', icon: '♥' },
    { id: 'memories', label: 'MEMORIES', color: '#00FF41', icon: '◆' },
    { id: 'journal', label: 'JOURNAL', color: '#B533FF', icon: '✎' },
    { id: 'lore', label: 'LOREBOOK', color: '#FFB000', icon: '⌘' },
    { id: 'meow', label: 'M.E.O.W.', color: '#39FF14', icon: '⌖' },
    { id: 'bond', label: 'BOND / VIP', color: '#FF69B4', icon: '★' },
];

export default function SoulGemModal({
    waifu,
    chat = null,
    memories = [],
    journal = [],
    lorebook = [],
    syncScore = 0,
    sparkTokens = 0,
    onAddMemory,
    onDeleteMemory,
    onTogglePinMemory,
    onAddJournal,
    onDeleteJournal,
    onAddLore,
    onDeleteLore,
    onClose,
}) {
    const [activePillar, setActivePillar] = useState('identity');
    const [zoom, setZoom] = useState(1);
    const [memDraft, setMemDraft] = useState('');
    const [journalDraft, setJournalDraft] = useState('');
    const [loreKeyDraft, setLoreKeyDraft] = useState('');
    const [loreBodyDraft, setLoreBodyDraft] = useState('');

    const extracted = useMemo(() => extractSoulIdentityCards(waifu || {}), [waifu]);
    if (!waifu) return null;

    const fullMemories = Array.isArray(memories) ? memories : [];
    const fullJournal = Array.isArray(journal) ? journal : [];
    const fullLore = Array.isArray(lorebook) ? lorebook : [];
    const routine = waifu.meowRoutine || null;

    const pillarCounts = {
        identity: extracted.identityCards.length,
        heart: extracted.heartCards.length,
        memories: fullMemories.length,
        journal: fullJournal.length,
        lore: fullLore.length,
        meow: routine ? 6 : 0,
        bond: (Array.isArray(waifu.vipSets) ? waifu.vipSets.length : 0) + 1,
    };

    const activeMeta = PILLARS.find((p) => p.id === activePillar) || PILLARS[0];
    const mono = "ui-monospace, 'SF Mono', Menlo, monospace";

    return (
        <div
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 99980,
                background: 'radial-gradient(circle at 50% 35%, rgba(0,229,255,0.14), rgba(6,4,14,0.96) 65%)',
                backdropFilter: 'blur(14px)',
                display: 'flex',
                flexDirection: 'column',
                padding: 12,
                color: '#fff',
                fontFamily: mono,
                boxSizing: 'border-box',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    maxWidth: 920,
                    width: '100%',
                    height: '100%',
                    maxHeight: '92vh',
                    margin: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    borderRadius: 14,
                    border: `1px solid ${activeMeta.color}88`,
                    background: 'rgba(10, 7, 22, 0.94)',
                    boxShadow: `0 0 42px ${activeMeta.color}30, inset 0 0 24px rgba(0,229,255,0.06)`,
                    overflow: 'hidden',
                }}
            >
                {/* Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderBottom: `1px solid ${activeMeta.color}40`, gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 900, letterSpacing: '0.1em', color: activeMeta.color }}>
                            💎 SOUL_GEM // {String(extracted.name).toUpperCase()}
                        </div>
                        <div style={{ fontSize: 9.5, color: 'rgba(255,255,255,0.55)', marginTop: 2 }}>
                            &gt; CANONICAL_ID: {extracted.canonicalId} · ZERO-LLM EXTRACTION · FULL MEMORIES
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button type="button" onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.1).toFixed(2))))} style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', borderRadius: 5, padding: '4px 8px', cursor: 'pointer', fontFamily: mono, fontSize: 10 }}>-</button>
                        <button type="button" onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))} style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.2)', color: '#fff', borderRadius: 5, padding: '4px 8px', cursor: 'pointer', fontFamily: mono, fontSize: 10 }}>+</button>
                        <button type="button" onClick={onClose} style={{ background: 'rgba(255,16,122,0.16)', border: '1px solid #FF107A', color: '#FF107A', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', fontFamily: mono, fontWeight: 900, fontSize: 11 }}>✕ CLOSE</button>
                    </div>
                </div>

                {/* Constellation Orbit Ribbon */}
                <div style={{ padding: '12px 14px', borderBottom: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', gap: 8, overflowX: 'auto', flexShrink: 0, background: 'rgba(0,0,0,0.28)' }}>
                    {PILLARS.map((p) => {
                        const on = p.id === activePillar;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => setActivePillar(p.id)}
                                style={{
                                    flex: '0 0 auto',
                                    padding: '7px 11px',
                                    borderRadius: 999,
                                    cursor: 'pointer',
                                    fontFamily: mono,
                                    fontSize: 10,
                                    fontWeight: 800,
                                    letterSpacing: '0.06em',
                                    border: `1px solid ${on ? p.color : `${p.color}44`}`,
                                    background: on ? `${p.color}24` : 'rgba(0,0,0,0.4)',
                                    color: on ? p.color : 'rgba(255,255,255,0.68)',
                                    boxShadow: on ? `0 0 14px ${p.color}44` : 'none',
                                    transform: `scale(${on ? Math.min(1.06, zoom) : Math.min(1, zoom)})`,
                                    transition: 'all 0.16s ease',
                                }}
                            >
                                {p.icon} {p.label} [{pillarCounts[p.id] ?? 0}]
                            </button>
                        );
                    })}
                </div>

                {/* Scrollable Body — ZERO truncation of memories or cards! */}
                <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {activePillar === 'identity' && extracted.identityCards.map((card) => (
                        <div key={card.id} style={{ border: '1px solid rgba(0,229,255,0.35)', borderLeft: '3px solid #00E5FF', borderRadius: 8, padding: '10px 12px', background: 'rgba(0,229,255,0.05)' }}>
                            <div style={{ fontSize: 10, fontWeight: 900, color: '#00E5FF', marginBottom: 4 }}>&gt; {card.title}</div>
                            <div style={{ fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', color: 'rgba(255,255,255,0.92)' }}>{card.content}</div>
                        </div>
                    ))}

                    {activePillar === 'heart' && (extracted.heartCards.length === 0 ? (
                        <div style={{ opacity: 0.55, fontSize: 11.5, textAlign: 'center', padding: 20 }}>No Heart / Backstory cards extracted yet.</div>
                    ) : extracted.heartCards.map((card) => (
                        <div key={card.id} style={{ border: '1px solid rgba(255,16,122,0.35)', borderLeft: '3px solid #FF107A', borderRadius: 8, padding: '10px 12px', background: 'rgba(255,16,122,0.05)' }}>
                            <div style={{ fontSize: 10, fontWeight: 900, color: '#FF107A', marginBottom: 4 }}>&gt; {card.title}</div>
                            <div style={{ fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', color: 'rgba(255,255,255,0.92)' }}>{card.content}</div>
                        </div>
                    )))}

                    {activePillar === 'memories' && (
                        <>
                            {onAddMemory && (
                                <div style={{ display: 'flex', gap: 6 }}>
                                    <textarea
                                        rows={2}
                                        value={memDraft}
                                        onChange={(e) => setMemDraft(e.target.value)}
                                        placeholder="Add a full untruncated memory..."
                                        style={{ flex: 1, background: '#070512', color: '#fff', border: '1px solid rgba(0,255,65,0.4)', borderRadius: 6, padding: '7px 9px', fontFamily: mono, fontSize: 11 }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!memDraft.trim()) return;
                                            onAddMemory(memDraft.trim());
                                            setMemDraft('');
                                        }}
                                        style={{ background: 'rgba(0,255,65,0.16)', border: '1px solid #00FF41', color: '#00FF41', borderRadius: 6, padding: '6px 12px', cursor: 'pointer', fontFamily: mono, fontWeight: 900, fontSize: 10.5 }}
                                    >
                                        + ADD
                                    </button>
                                </div>
                            )}
                            {fullMemories.length === 0 ? (
                                <div style={{ opacity: 0.55, fontSize: 11.5, textAlign: 'center', padding: 20 }}>No memories recorded yet.</div>
                            ) : fullMemories.map((m, idx) => {
                                const text = typeof m === 'string' ? m : String(m?.fact || m?.text || '');
                                const id = m?.id || `mem_${idx}`;
                                return (
                                    <div key={id} style={{ border: '1px solid rgba(0,255,65,0.32)', borderLeft: `3px solid ${m?.pinned ? '#FFD700' : '#00FF41'}`, borderRadius: 8, padding: '10px 12px', background: 'rgba(0,255,65,0.04)' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, gap: 6 }}>
                                            <span style={{ fontSize: 9.5, color: m?.pinned ? '#FFD700' : '#00FF41', fontWeight: 800 }}>
                                                {m?.pinned ? '★ PINNED' : `MEMORY #${idx + 1}`}
                                            </span>
                                            <div style={{ display: 'flex', gap: 5 }}>
                                                {onTogglePinMemory && m?.id && (
                                                    <button type="button" onClick={() => onTogglePinMemory(m.id)} style={{ background: 'transparent', border: '1px solid rgba(255,215,0,0.45)', color: '#FFD700', borderRadius: 4, padding: '2px 6px', fontSize: 9, cursor: 'pointer', fontFamily: mono }}>PIN</button>
                                                )}
                                                {onDeleteMemory && m?.id && (
                                                    <button type="button" onClick={() => onDeleteMemory(m.id)} style={{ background: 'transparent', border: '1px solid rgba(255,51,85,0.45)', color: '#FF5577', borderRadius: 4, padding: '2px 6px', fontSize: 9, cursor: 'pointer', fontFamily: mono }}>DEL</button>
                                                )}
                                            </div>
                                        </div>
                                        <div style={{ fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', color: 'rgba(255,255,255,0.92)' }}>{text}</div>
                                    </div>
                                );
                            })}
                        </>
                    )}

                    {activePillar === 'journal' && (
                        <>
                            {onAddJournal && (
                                <div style={{ display: 'flex', gap: 6 }}>
                                    <textarea
                                        rows={2}
                                        value={journalDraft}
                                        onChange={(e) => setJournalDraft(e.target.value)}
                                        placeholder="Ink a permanent 1st-person Journal milestone..."
                                        style={{ flex: 1, background: '#070512', color: '#fff', border: '1px solid rgba(181,51,255,0.45)', borderRadius: 6, padding: '7px 9px', fontFamily: mono, fontSize: 11 }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!journalDraft.trim()) return;
                                            onAddJournal(journalDraft.trim());
                                            setJournalDraft('');
                                        }}
                                        style={{ background: 'rgba(181,51,255,0.18)', border: '1px solid #B533FF', color: '#D699FF', borderRadius: 6, padding: '6px 12px', cursor: 'pointer', fontFamily: mono, fontWeight: 900, fontSize: 10.5 }}
                                    >
                                        + INK
                                    </button>
                                </div>
                            )}
                            {fullJournal.length === 0 ? (
                                <div style={{ opacity: 0.55, fontSize: 11.5, textAlign: 'center', padding: 20 }}>No Journal entries inked yet.</div>
                            ) : fullJournal.map((j, idx) => (
                                <div key={j?.id || idx} style={{ border: '1px solid rgba(181,51,255,0.35)', borderLeft: '3px solid #B533FF', borderRadius: 8, padding: '10px 12px', background: 'rgba(181,51,255,0.06)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                        <span style={{ fontSize: 9.5, color: '#D699FF', fontWeight: 800 }}>{j?.title || `ENTRY #${idx + 1}`}</span>
                                        {onDeleteJournal && j?.id && (
                                            <button type="button" onClick={() => onDeleteJournal(j.id)} style={{ background: 'transparent', border: '1px solid rgba(255,51,85,0.45)', color: '#FF5577', borderRadius: 4, padding: '2px 6px', fontSize: 9, cursor: 'pointer', fontFamily: mono }}>DEL</button>
                                        )}
                                    </div>
                                    <div style={{ fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{String(j?.content || j?.text || '')}</div>
                                </div>
                            ))}
                        </>
                    )}

                    {activePillar === 'lore' && (
                        <>
                            {onAddLore && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                    <div style={{ display: 'flex', gap: 6 }}>
                                        <input value={loreKeyDraft} onChange={(e) => setLoreKeyDraft(e.target.value)} placeholder="keywords (comma-separated)..." style={{ flex: 1, background: '#070512', color: '#fff', border: '1px solid rgba(255,176,0,0.4)', borderRadius: 6, padding: '6px 9px', fontFamily: mono, fontSize: 11 }} />
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!loreBodyDraft.trim()) return;
                                                onAddLore({ keys: loreKeyDraft.split(',').map((s) => s.trim()).filter(Boolean), content: loreBodyDraft.trim() });
                                                setLoreKeyDraft('');
                                                setLoreBodyDraft('');
                                            }}
                                            style={{ background: 'rgba(255,176,0,0.16)', border: '1px solid #FFB000', color: '#FFB000', borderRadius: 6, padding: '6px 12px', cursor: 'pointer', fontFamily: mono, fontWeight: 900, fontSize: 10.5 }}
                                        >
                                            + LORE
                                        </button>
                                    </div>
                                    <textarea rows={2} value={loreBodyDraft} onChange={(e) => setLoreBodyDraft(e.target.value)} placeholder="Lorebook entry text..." style={{ background: '#070512', color: '#fff', border: '1px solid rgba(255,176,0,0.35)', borderRadius: 6, padding: '7px 9px', fontFamily: mono, fontSize: 11 }} />
                                </div>
                            )}
                            {fullLore.length === 0 ? (
                                <div style={{ opacity: 0.55, fontSize: 11.5, textAlign: 'center', padding: 20 }}>No Lorebook entries yet.</div>
                            ) : fullLore.map((l, idx) => (
                                <div key={l?.id || idx} style={{ border: '1px solid rgba(255,176,0,0.35)', borderLeft: '3px solid #FFB000', borderRadius: 8, padding: '10px 12px', background: 'rgba(255,176,0,0.05)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                        <span style={{ fontSize: 9.5, color: '#FFB000', fontWeight: 800 }}>KEYS: {(l?.keys || []).join(', ') || 'global'}</span>
                                        {onDeleteLore && l?.id && (
                                            <button type="button" onClick={() => onDeleteLore(l.id)} style={{ background: 'transparent', border: '1px solid rgba(255,51,85,0.45)', color: '#FF5577', borderRadius: 4, padding: '2px 6px', fontSize: 9, cursor: 'pointer', fontFamily: mono }}>DEL</button>
                                        )}
                                    </div>
                                    <div style={{ fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{String(l?.content || '')}</div>
                                </div>
                            ))}
                        </>
                    )}

                    {activePillar === 'meow' && (
                        <div style={{ border: '1px solid rgba(57,255,20,0.35)', borderLeft: '3px solid #39FF14', borderRadius: 8, padding: '10px 12px', background: 'rgba(57,255,20,0.05)', fontSize: 11, lineHeight: 1.6 }}>
                            <div style={{ color: '#39FF14', fontWeight: 900, marginBottom: 6 }}>&gt; M.E.O.W._SCHEDULE_SNAPSHOT</div>
                            <div><b>Occupation:</b> {routine?.occupational_status || routine?.occupation || 'Not compiled yet'}</div>
                            {waifu.liveLocation?.place && <div><b>Live Ping:</b> {waifu.liveLocation.place}</div>}
                            {routine?.weekday && (
                                <div style={{ marginTop: 8 }}>
                                    {Object.entries(routine.weekday).map(([k, v]) => (
                                        <div key={k} style={{ color: 'rgba(255,255,255,0.85)' }}>
                                            <span style={{ color: '#39FF14' }}>{k.toUpperCase()}:</span> {v || '—'}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {activePillar === 'bond' && (
                        <div style={{ border: '1px solid rgba(255,105,180,0.4)', borderLeft: '3px solid #FF69B4', borderRadius: 8, padding: '12px 14px', background: 'rgba(255,105,180,0.06)', fontSize: 11.5, lineHeight: 1.65 }}>
                            <div style={{ color: '#FF69B4', fontWeight: 900, marginBottom: 6 }}>&gt; GACHASWIPE_BOND_EXTENSION (PRESERVED ON SYNC)</div>
                            <div>Sync Score: <b>{Math.round(Number(syncScore ?? chat?.sync ?? 0))}%</b></div>
                            <div>Spark Balance: <b>{sparkTokens}</b></div>
                            <div>Messages Exchanged: <b>{Array.isArray(chat?.messages) ? chat.messages.length : 0}</b></div>
                            <div>VIP Sets Unlocked: <b>{Array.isArray(waifu.vipSets) ? waifu.vipSets.length : 0}</b></div>
                            <div style={{ fontSize: 9.5, opacity: 0.7, marginTop: 8 }}>
                                These gamification stats travel inside opaque <code>extensions.gachaswipe</code> during SoulSync v2 — safe across GachaSwipe, GachaSwipe-Web, GachaChat &amp; Den without leaking into hangout apps!
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
