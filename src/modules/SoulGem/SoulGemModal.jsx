// ✨ GACHASWIPE SOUL GEM CONSTELLATION — Full Pan/Zoom + Sub-Node Shards ✨
// Zero-LLM deterministic extraction (extractSoulIdentityCards) + full untruncated memories.
// Ported from GachaChat/Den SoulGemView and restyled in GachaSwipe's neon-cyan/hot-pink aesthetic.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildGachaSwipeSoulGraph, GS_SOUL_GEM_PALETTES } from './soulGraphBuilder.js';
import SoulBirthModal from './SoulBirthModal.jsx';
import './soulGem.css';

const CX = 500;
const CY = 360;

const MOOD_PULSE_SECONDS = {
    CALM: '4.6s',
    WARM: '3.6s',
    COZY: '4.0s',
    PLAYFUL: '2.9s',
    MISCHIEVOUS: '2.5s',
    CURIOUS: '3.2s',
    FLUSTERED: '2.2s',
    HEATED: '1.5s',
    TENSE: '1.8s',
    SOFT: '4.2s',
    TIRED: '5.4s',
    FOCUSED: '3.0s',
};

function curvePath(x1, y1, x2, y2, bend = 0.14) {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const cx = mx - dy * bend;
    const cy = my + dx * bend;
    return `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
}

function StardustCanvas({ soulColor, soulAccent }) {
    const canvasRef = useRef(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;

        let raf = 0;
        let width = 0;
        let height = 0;
        const motes = Array.from({ length: 46 }, (_, i) => ({
            x: Math.random(),
            y: Math.random(),
            r: 0.8 + Math.random() * 2.1,
            speed: 0.00018 + Math.random() * 0.00038,
            drift: (Math.random() - 0.5) * 0.00014,
            phase: i * 0.8,
            accent: i % 3 === 0,
        }));

        let resizeRaf = 0;
        const resize = () => {
            const w = canvas.clientWidth || window.innerWidth;
            const h = canvas.clientHeight || window.innerHeight;
            if (w === width && h === height) return;
            width = w;
            height = h;
            canvas.width = w;
            canvas.height = h;
        };
        const onWindowResize = () => {
            if (resizeRaf) cancelAnimationFrame(resizeRaf);
            resizeRaf = requestAnimationFrame(resize);
        };
        resize();
        window.addEventListener('resize', onWindowResize);

        const draw = (t) => {
            if (typeof document !== 'undefined' && document.hidden) {
                raf = requestAnimationFrame(draw);
                return;
            }
            ctx.clearRect(0, 0, width, height);
            for (const m of motes) {
                if (!reduced) {
                    m.y -= m.speed;
                    m.x += m.drift + Math.sin(t * 0.0007 + m.phase) * 0.00008;
                    if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
                    if (m.x < -0.02) { m.x = 1.02; }
                    if (m.x > 1.02) { m.x = -0.02; }
                }
                const pulse = 0.32 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.0018 + m.phase));
                ctx.beginPath();
                ctx.arc(m.x * width, m.y * height, m.r, 0, Math.PI * 2);
                ctx.fillStyle = m.accent ? soulAccent : soulColor;
                ctx.globalAlpha = pulse * 0.52;
                ctx.fill();
            }
            ctx.globalAlpha = 1;
            if (!reduced) raf = requestAnimationFrame(draw);
        };
        raf = requestAnimationFrame(draw);

        return () => {
            if (raf) cancelAnimationFrame(raf);
            if (resizeRaf) cancelAnimationFrame(resizeRaf);
            window.removeEventListener('resize', onWindowResize);
        };
    }, [soulColor, soulAccent]);

    return <canvas ref={canvasRef} className="gs-sg-stardust-canvas" aria-hidden="true" />;
}

function SoulGemCore({ x, y, soulColor, soulAccent, name, mood, selected, onClick, onMouseEnter, onMouseLeave }) {
    const pulseDur = MOOD_PULSE_SECONDS[String(mood || 'WARM').toUpperCase()] || '4.0s';
    return (
        <g
            transform={`translate(${x}, ${y})`}
            className={`gs-sg-core-group ${selected ? 'selected' : ''}`}
            style={{ '--sg-pulse-dur': pulseDur }}
            onClick={onClick}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            role="button"
            tabIndex={0}
            aria-label={`${name} Soul Gem`}
        >
            <circle className="gs-sg-core-aura" cx="0" cy="0" r="94" fill="url(#gs-sg-aura-grad)" />
            <g className="gs-sg-rune-ring-outer">
                <circle cx="0" cy="0" r="80" fill="none" stroke={soulAccent} strokeOpacity="0.38" strokeWidth="1" strokeDasharray="6 10 2 10" />
                <circle cx="0" cy="-80" r="2.6" fill={soulAccent} />
                <circle cx="0" cy="80" r="2.6" fill={soulColor} />
                <circle cx="80" cy="0" r="2.2" fill={soulAccent} />
                <circle cx="-80" cy="0" r="2.2" fill={soulColor} />
            </g>
            <g className="gs-sg-rune-ring-inner">
                <circle cx="0" cy="0" r="65" fill="none" stroke={soulColor} strokeOpacity="0.44" strokeWidth="1" strokeDasharray="20 8" />
                <polygon points="0,-65 6,-57 -6,-57" fill={soulAccent} fillOpacity="0.78" />
                <polygon points="0,65 6,57 -6,57" fill={soulColor} fillOpacity="0.78" />
            </g>

            {/* Golden pedestal */}
            <path d="M -22 24 C -18 46 -7 54 0 66 C 7 54 18 46 22 24 Z" fill="url(#gs-sg-gold-grad)" stroke="#FFF2B8" strokeWidth="0.9" strokeOpacity="0.75" />
            <path d="M -10 52 L 0 69 L 10 52 L 0 56 Z" fill="#141021" stroke={soulAccent} strokeWidth="0.9" />

            {/* Faceted crystal gem */}
            <g className="gs-sg-gem-crystal">
                <path
                    d="M 0 -46 C 24 -44 35 -20 33 6 C 31 28 16 42 0 47 C -16 42 -31 28 -33 6 C -35 -20 -24 -44 0 -46 Z"
                    fill="url(#gs-sg-gem-fill)"
                    stroke={soulColor}
                    strokeWidth="1.6"
                />
                <g clipPath="url(#gs-sg-gem-clip)">
                    <polygon points="0,-46 -28,-12 0,-6" fill="#FFFFFF" fillOpacity="0.26" />
                    <polygon points="0,-46 28,-12 0,-6" fill={soulAccent} fillOpacity="0.22" />
                    <polygon points="-28,-12 0,-6 -24,24" fill="#000000" fillOpacity="0.18" />
                    <polygon points="28,-12 0,-6 24,24" fill="#FFFFFF" fillOpacity="0.14" />
                    <polygon points="0,-6 -24,24 0,47" fill="#000000" fillOpacity="0.28" />
                    <polygon points="0,-6 24,24 0,47" fill={soulColor} fillOpacity="0.24" />
                    <ellipse cx="0" cy="-2" rx="14" ry="20" fill="#FFFFFF" fillOpacity="0.34" />
                    <path d="M -16 -30 Q -6 -16 -14 8" fill="none" stroke="#FFFFFF" strokeOpacity="0.68" strokeWidth="2.4" strokeLinecap="round" />
                </g>
            </g>

            {/* Golden crown */}
            <path
                d="M -29 -12 C -37 -20 -31 -40 -14 -45 L -9 -58 L 0 -47 L 9 -58 L 14 -45 C 31 -40 37 -20 29 -12 C 25 -26 16 -38 0 -40 C -16 -38 -25 -26 -29 -12 Z"
                fill="url(#gs-sg-gold-grad)"
                stroke="#FFF5CC"
                strokeWidth="0.9"
                strokeOpacity="0.82"
            />
            <circle cx="0" cy="-47" r="3.4" fill="#FFFFFF" stroke={soulAccent} strokeWidth="1" />
            <circle cx="-30" cy="-12" r="2.6" fill={soulAccent} />
            <circle cx="30" cy="-12" r="2.6" fill={soulAccent} />

            <text y="99" textAnchor="middle" className="gs-sg-core-label" fill={soulAccent}>
                {String(name || 'SOUL').toUpperCase()}
            </text>
            <text y="114" textAnchor="middle" className="gs-sg-core-sub">
                {String(mood || 'WARM').toUpperCase()} SOUL GEM
            </text>
        </g>
    );
}

export default function SoulGemModal({
    waifu,
    chat = null,
    matchedChats = [],
    activeChatId = '',
    onSelectCharacter,
    onUpdateSoulPalette,
    memories = [],
    journal = [],
    lorebook = [],
    dimEchoes = [],
    castSparks = [],
    syncScore = 0,
    sparkTokens = 0,
    onAddMemory,
    onDeleteMemory,
    onTogglePinMemory,
    onAddJournal,
    onDeleteJournal,
    onUpdateHeartPage,
    onReflectHeartPage,
    onUpdateGrowthTraits,
    onUpdateBond,
    onPromoteDimEcho,
    onDismissDimEcho,
    onPromoteCastSpark,
    onDismissCastSpark,
    onArchiveEpisode,
    onGenerateNpcPortrait,
    onPromoteNpcToCharacter,
    onAddLore,
    onUpdateLore,
    onDeleteLore,
    onClose,
}) {
    const [hoveredId, setHoveredId] = useState('');
    const [echoId, setEchoId] = useState('');
    const [openedId, setOpenedId] = useState('');
    const [switcherOpen, setSwitcherOpen] = useState(false);
    const [switcherQuery, setSwitcherQuery] = useState('');
    const [paletteOpen, setPaletteOpen] = useState(false);
    const switcherRef = useRef(null);
    const switcherInputRef = useRef(null);
    const paletteRef = useRef(null);
    const stageRef = useRef(null);
    const [stageSize, setStageSize] = useState(() => ({
        w: typeof window !== 'undefined' ? (window.innerWidth || 1000) : 1000,
        h: typeof window !== 'undefined' ? (window.innerHeight || 720) : 720,
    }));
    const [cam, setCam] = useState({ tx: 0, ty: 0, scale: 1 });
    const camRef = useRef(cam);
    const initializedCamRef = useRef(false);
    const [isDragging, setIsDragging] = useState(false);
    const pointersRef = useRef(new Map());
    const gestureRef = useRef({ mode: 'none' });
    const suppressClickRef = useRef(false);

    const [memText, setMemText] = useState('');
    const [memKeys, setMemKeys] = useState('');
    const [loreName, setLoreName] = useState('');
    const [loreCategory, setLoreCategory] = useState('canon');
    const [loreKey, setLoreKey] = useState('');
    const [loreSecondaryKey, setLoreSecondaryKey] = useState('');
    const [loreCoreAppearance, setLoreCoreAppearance] = useState('');
    const [loreDefaultOutfit, setLoreDefaultOutfit] = useState('');
    const [loreVisualAnchors, setLoreVisualAnchors] = useState('');
    const [loreIndoor, setLoreIndoor] = useState(false);
    const [loreBody, setLoreBody] = useState('');
    const [loreTab, setLoreTab] = useState('all');
    const [sparksOpen, setSparksOpen] = useState(true);
    const [echoesOpen, setEchoesOpen] = useState(true);
    const [archivingEp, setArchivingEp] = useState(false);
    const [birthNpc, setBirthNpc] = useState(null);
    const [journalText, setJournalText] = useState('');
    const [journalFilter, setJournalFilter] = useState('');
    const [heartDraft, setHeartDraft] = useState('');
    const [reflectingHeart, setReflectingHeart] = useState(false);
    const [traitDraft, setTraitDraft] = useState('');
    const [bondDraft, setBondDraft] = useState({ dynamic: '', trustTone: '', nicknames: '', sharedRituals: '', currentBeat: '' });

    useEffect(() => {
        const list = Array.isArray(journal) ? journal : [];
        const heart = list.find((j) => /heart\s*page/i.test(String(j?.title || j?.id || '')));
        setHeartDraft(String(heart?.content ?? heart?.text ?? ''));
    }, [waifu?.id, journal]);

    useEffect(() => {
        const b = waifu?.bond && typeof waifu.bond === 'object' ? waifu.bond : {};
        setBondDraft({
            dynamic: String(b.dynamic || ''),
            trustTone: String(b.trustTone || ''),
            nicknames: String(b.nicknames || ''),
            sharedRituals: String(b.sharedRituals || ''),
            currentBeat: String(b.currentBeat || ''),
        });
    }, [waifu?.id, waifu?.bond]);

    useEffect(() => {
        camRef.current = cam;
    }, [cam]);

    const fitScale = useMemo(
        () => Math.min(1.05, Math.max(0.48, Math.min(stageSize.w / 760, stageSize.h / 740))),
        [stageSize.w, stageSize.h],
    );

    useEffect(() => {
        const el = stageRef.current;
        if (!el) return undefined;
        const measure = () => {
            const w = el.clientWidth || window.innerWidth || 1000;
            const h = el.clientHeight || window.innerHeight || 720;
            setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
        };
        measure();
        let ro = null;
        if (typeof globalThis.ResizeObserver !== 'undefined') {
            ro = new globalThis.ResizeObserver(measure);
            ro.observe(el);
        }
        window.addEventListener('resize', measure);
        return () => {
            if (ro) ro.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    useEffect(() => {
        if (!initializedCamRef.current && stageSize.w > 0 && stageSize.h > 0) {
            initializedCamRef.current = true;
            setCam({ tx: 0, ty: 0, scale: fitScale });
        }
    }, [stageSize.w, stageSize.h, fitScale]);

    const graph = useMemo(() => buildGachaSwipeSoulGraph({
        waifu: waifu || {},
        chat: chat || {},
        memories,
        journal,
        lorebook,
        dimEchoes,
        castSparks,
        allCharacters: matchedChats,
        syncScore,
        sparkTokens,
    }), [waifu, chat, memories, journal, lorebook, dimEchoes, castSparks, matchedChats, syncScore, sparkTokens]);

    const nodeMap = useMemo(() => {
        const map = new Map();
        map.set('soul_gem', {
            ...graph.center,
            kind: 'center',
            label: graph.name,
            title: `${graph.name} Soul Gem`,
            content: graph.center.heartPage || 'Core identity nexus.',
        });
        for (const p of graph.pillars || []) map.set(p.id, { ...p, kind: 'pillar', title: p.label, content: p.summary });
        for (const n of graph.nodes || []) map.set(n.id, n);
        return map;
    }, [graph]);

    const openedNode = openedId ? (nodeMap.get(openedId) || null) : null;
    const echoNode = echoId ? (nodeMap.get(echoId) || null) : null;
    const showBgEcho = Boolean(hoveredId && !openedId && echoNode);

    const connectedEdges = useMemo(() => {
        const activeId = hoveredId || openedId;
        const set = new Set();
        if (!activeId) return set;
        const node = nodeMap.get(activeId);
        for (const e of graph.edges || []) {
            if (e.from === activeId || e.to === activeId) set.add(e.id);
            if (node?.pillarId && e.from === 'soul_gem' && e.to === node.pillarId) set.add(e.id);
        }
        return set;
    }, [graph.edges, hoveredId, openedId, nodeMap]);

    const resonancePeers = useMemo(() => {
        if (!openedId || openedId === 'soul_gem') return [];
        const peers = [];
        for (const e of graph.edges || []) {
            if (e.kind !== 'resonance') continue;
            if (e.from === openedId && nodeMap.has(e.to)) peers.push({ node: nodeMap.get(e.to), keyword: e.keyword });
            else if (e.to === openedId && nodeMap.has(e.from)) peers.push({ node: nodeMap.get(e.from), keyword: e.keyword });
        }
        return peers;
    }, [graph.edges, openedId, nodeMap]);

    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') {
                if (paletteOpen) setPaletteOpen(false);
                else if (switcherOpen) setSwitcherOpen(false);
                else if (openedId) setOpenedId('');
                else onClose?.();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [openedId, onClose, switcherOpen, paletteOpen]);

    // Palette dropdown: outside-click close.
    useEffect(() => {
        if (!paletteOpen) return undefined;
        const onDocPointerDown = (e) => {
            if (paletteRef.current && !paletteRef.current.contains(e.target)) {
                setPaletteOpen(false);
            }
        };
        document.addEventListener('pointerdown', onDocPointerDown, true);
        return () => document.removeEventListener('pointerdown', onDocPointerDown, true);
    }, [paletteOpen]);

    // Character-switcher dropdown: outside-click close + autofocus the filter input.
    useEffect(() => {
        if (!switcherOpen) return undefined;
        const onDocPointerDown = (e) => {
            if (switcherRef.current && !switcherRef.current.contains(e.target)) {
                setSwitcherOpen(false);
            }
        };
        document.addEventListener('pointerdown', onDocPointerDown, true);
        const focusTimer = window.setTimeout(() => {
            try { switcherInputRef.current?.focus(); } catch { /* ignore */ }
        }, 30);
        return () => {
            document.removeEventListener('pointerdown', onDocPointerDown, true);
            window.clearTimeout(focusTimer);
        };
    }, [switcherOpen]);

    const focusNode = useCallback((nodeId) => {
        if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
        }
        setEchoId(nodeId);
        setOpenedId(nodeId);
    }, []);

    const clampScale = (s) => Math.max(0.32, Math.min(3.2, s));

    useEffect(() => {
        const el = stageRef.current;
        if (!el) return undefined;
        const onWheelNative = (e) => {
            if (openedId) return;
            e.preventDefault();
            const rect = el.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;
            const cx = rect.width / 2;
            const cy = rect.height / 2;
            const factor = e.deltaY > 0 ? 0.9 : 1.11;
            const cur = camRef.current;
            const nextScale = clampScale(cur.scale * factor);
            const worldX = (mx - cx - cur.tx) / cur.scale;
            const worldY = (my - cy - cur.ty) / cur.scale;
            setCam({
                tx: mx - cx - worldX * nextScale,
                ty: my - cy - worldY * nextScale,
                scale: nextScale,
            });
        };
        el.addEventListener('wheel', onWheelNative, { passive: false });
        return () => el.removeEventListener('wheel', onWheelNative);
    }, [openedId]);

    const enterPinchMode = useCallback(() => {
        const el = stageRef.current;
        if (!el) return;
        const pts = [...pointersRef.current.values()];
        if (pts.length < 2) return;
        const rect = el.getBoundingClientRect();
        const [p1, p2] = pts;
        const startDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const startMidX = ((p1.x + p2.x) / 2) - rect.left;
        const startMidY = ((p1.y + p2.y) / 2) - rect.top;
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        const cur = camRef.current;
        gestureRef.current = {
            mode: 'pinch',
            startDist: Math.max(8, startDist),
            startScale: cur.scale,
            cx,
            cy,
            worldX: (startMidX - cx - cur.tx) / cur.scale,
            worldY: (startMidY - cy - cur.ty) / cur.scale,
        };
        suppressClickRef.current = true;
        setIsDragging(true);
    }, []);

    const onPointerDown = useCallback((e) => {
        if (openedId) return;
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointersRef.current.size === 1) {
            suppressClickRef.current = false;
            const cur = camRef.current;
            gestureRef.current = {
                mode: 'pan',
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startTx: cur.tx,
                startTy: cur.ty,
                moved: false,
            };
        } else if (pointersRef.current.size >= 2) {
            enterPinchMode();
        }
    }, [openedId, enterPinchMode]);

    const onPointerMove = useCallback((e) => {
        if (!pointersRef.current.has(e.pointerId)) return;
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (pointersRef.current.size >= 2) {
            if (gestureRef.current.mode !== 'pinch') enterPinchMode();
            const g = gestureRef.current;
            const el = stageRef.current;
            if (!el || g.mode !== 'pinch') return;
            const [p1, p2] = [...pointersRef.current.values()];
            const rect = el.getBoundingClientRect();
            const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
            const midX = ((p1.x + p2.x) / 2) - rect.left;
            const midY = ((p1.y + p2.y) / 2) - rect.top;
            const nextScale = clampScale(g.startScale * (dist / g.startDist));
            setCam({
                tx: midX - g.cx - g.worldX * nextScale,
                ty: midY - g.cy - g.worldY * nextScale,
                scale: nextScale,
            });
            return;
        }

        const g = gestureRef.current;
        if (g.mode === 'pan' && g.pointerId === e.pointerId) {
            const dx = e.clientX - g.startX;
            const dy = e.clientY - g.startY;
            if (!g.moved && Math.hypot(dx, dy) >= 6) {
                g.moved = true;
                suppressClickRef.current = true;
                setIsDragging(true);
                try { stageRef.current?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
            }
            if (g.moved) {
                setCam((c) => ({ ...c, tx: g.startTx + dx, ty: g.startTy + dy }));
            }
        }
    }, [enterPinchMode]);

    const onPointerEnd = useCallback((e) => {
        if (pointersRef.current.has(e.pointerId)) {
            pointersRef.current.delete(e.pointerId);
        }
        try { stageRef.current?.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }
        if (pointersRef.current.size === 1) {
            const [[remId, remPt]] = [...pointersRef.current.entries()];
            const cur = camRef.current;
            gestureRef.current = {
                mode: 'pan',
                pointerId: remId,
                startX: remPt.x,
                startY: remPt.y,
                startTx: cur.tx,
                startTy: cur.ty,
                moved: true,
            };
        } else if (pointersRef.current.size === 0) {
            gestureRef.current = { mode: 'none' };
            setIsDragging(false);
        }
    }, []);

    const zoomBy = (factor) => setCam((c) => ({ ...c, scale: clampScale(c.scale * factor) }));
    const resetCam = () => setCam({ tx: 0, ty: 0, scale: fitScale });

    if (!waifu) return null;

    const activePillarId = openedNode?.kind === 'pillar' ? openedNode.id : (openedNode?.pillarId || '');
    const targetId = activeChatId || waifu.id;

    const handleAddMemory = () => {
        const text = memText.trim();
        if (!text) return;
        const keywords = memKeys.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        onAddMemory?.(text, keywords);
        setMemText('');
        setMemKeys('');
    };

    const handleAddLore = () => {
        const content = loreBody.trim();
        if (!content) return;
        const keys = loreKey.split(',').map((s) => s.trim()).filter(Boolean);
        const secondaryKeys = loreSecondaryKey.split(',').map((s) => s.trim()).filter(Boolean);
        onAddLore?.({
            category: loreCategory,
            name: loreName.trim() || keys[0] || 'Lore Entry',
            keys,
            secondaryKeys,
            content,
            enabled: true,
            ...(loreCategory === 'npc' ? {
                npcProfile: {
                    coreAppearance: loreCoreAppearance.trim(),
                    defaultOutfit: loreDefaultOutfit.trim(),
                    facts: [],
                    linkedCharacterId: '',
                },
            } : {}),
            ...(loreCategory === 'location' ? {
                locationProfile: {
                    indoor: loreIndoor,
                    visualAnchors: loreVisualAnchors.trim(),
                    atmosphere: '',
                },
            } : {}),
        });
        setLoreName('');
        setLoreKey('');
        setLoreSecondaryKey('');
        setLoreCoreAppearance('');
        setLoreDefaultOutfit('');
        setLoreVisualAnchors('');
        setLoreIndoor(false);
        setLoreBody('');
    };

    const handleAddJournal = () => {
        const content = journalText.trim();
        if (!content) return;
        onAddJournal?.(content);
        setJournalText('');
    };

    return (
        <div
            className="gs-sg-shell"
            style={{
                '--sg-color': graph.soulColor,
                '--sg-accent': graph.soulAccent,
            }}
        >
            <StardustCanvas soulColor={graph.soulColor} soulAccent={graph.soulAccent} />

            {/* Background hover echo */}
            {showBgEcho && (
                <div className="gs-sg-bg-echo" aria-hidden="true">
                    <div style={{ fontSize: 11, letterSpacing: '0.18em', color: echoNode.color || graph.soulColor, opacity: 0.78 }}>
                        {echoNode.kind === 'center' ? 'SOUL NEXUS' : String(echoNode.kind || echoNode.label).toUpperCase()}
                    </div>
                    <div style={{ fontSize: 'clamp(22px, 4vw, 44px)', fontWeight: 900, color: '#ffffff', opacity: 0.14, textAlign: 'center', maxWidth: '82vw', lineHeight: 1.15 }}>
                        {echoNode.title || echoNode.label}
                    </div>
                    {echoNode.content && (
                        <div style={{ fontSize: 12, color: '#e2f4ff', opacity: 0.18, maxWidth: 680, textAlign: 'center', lineHeight: 1.6, marginTop: 12, whiteSpace: 'pre-wrap' }}>
                            {String(echoNode.content)}
                        </div>
                    )}
                </div>
            )}

            {/* Unified translucent HUD header bar */}
            <header className="gs-sg-topbar">
                <div className="gs-sg-hud-left">
                    {onClose && (
                        <button
                            type="button"
                            className="gs-sg-back-btn"
                            onClick={onClose}
                            title="Back"
                            aria-label="Back"
                        >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="15 18 9 12 15 6" />
                            </svg>
                        </button>
                    )}
                    <div ref={switcherRef} className="gs-sg-switcher">
                    {(() => {
                        const chats = Array.isArray(matchedChats) ? matchedChats : [];
                        const activeChat = chats.find((m) => m.id === targetId) || chats[0] || null;
                        const activeName = activeChat?.waifu?.name || graph.name;
                        const q = switcherQuery.trim().toLowerCase();
                        const filteredChats = q
                            ? chats.filter((m) => String(m.waifu?.name || m.id).toLowerCase().includes(q))
                            : chats;
                        return (
                            <>
                                <button
                                    type="button"
                                    className="gs-sg-pill active"
                                    title={chats.length > 1 ? 'Switch character' : undefined}
                                    aria-expanded={chats.length > 1 ? switcherOpen : undefined}
                                    onClick={() => {
                                        if (chats.length <= 1) return;
                                        setPaletteOpen(false);
                                        setSwitcherOpen((open) => {
                                            if (!open) setSwitcherQuery('');
                                            return !open;
                                        });
                                    }}
                                >
                                    <span style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: graph.soulColor || '#00E5FF', boxShadow: `0 0 8px ${graph.soulColor || '#00E5FF'}` }} />
                                    <span className="gs-sg-pill-name">{activeName}</span>
                                    {chats.length > 1 && <span aria-hidden="true">{switcherOpen ? '▴' : '▾'}</span>}
                                </button>
                                {switcherOpen && chats.length > 1 && (
                                    <div className="gs-sg-switcher-panel" role="listbox" aria-label="Soul Gem characters">
                                        <input
                                            ref={switcherInputRef}
                                            className="gs-sg-switcher-input"
                                            type="text"
                                            value={switcherQuery}
                                            placeholder="FILTER CHARACTERS…"
                                            onChange={(e) => setSwitcherQuery(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' && filteredChats.length > 0) {
                                                    const pick = filteredChats[0];
                                                    setSwitcherOpen(false);
                                                    setSwitcherQuery('');
                                                    setOpenedId('');
                                                    onSelectCharacter?.(pick.id);
                                                }
                                            }}
                                        />
                                        <div className="gs-sg-switcher-list">
                                            {filteredChats.map((m) => (
                                                <button
                                                    key={m.id}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={m.id === targetId}
                                                    className={`gs-sg-switcher-row ${m.id === targetId ? 'active' : ''}`}
                                                    onClick={() => {
                                                        setSwitcherOpen(false);
                                                        setSwitcherQuery('');
                                                        setOpenedId('');
                                                        onSelectCharacter?.(m.id);
                                                    }}
                                                >
                                                    <span style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: m.waifu?.soulColor || '#00E5FF', boxShadow: `0 0 8px ${m.waifu?.soulColor || '#00E5FF'}` }} />
                                                    <span className="gs-sg-switcher-row-name">{m.waifu?.name || m.id}</span>
                                                    {m.id === targetId && <span aria-hidden="true">💎</span>}
                                                </button>
                                            ))}
                                            {filteredChats.length === 0 && (
                                                <div className="gs-sg-switcher-empty">NO MATCHES</div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </>
                        );
                    })()}
                    </div>
                </div>

                <div className="gs-sg-hud-right">
                    <span className="gs-sg-stats-full">
                        {graph.counts.memories} MEM · {graph.counts.journal} JRNL · {graph.counts.lore} LORE · {(graph.nodes || []).length} SHARDS
                    </span>
                    <span className="gs-sg-stats-compact">
                        {graph.counts.memories}M · {graph.counts.journal}J · {graph.counts.lore}L
                    </span>
                    {onUpdateSoulPalette && (
                        <>
                            <div className="gs-sg-palette-inline">
                                {GS_SOUL_GEM_PALETTES.map((pal) => (
                                    <button
                                        key={pal.id}
                                        type="button"
                                        title={pal.label}
                                        aria-label={pal.label}
                                        onClick={() => onUpdateSoulPalette(targetId, pal.color, pal.accent)}
                                        className={`gs-sg-swatch ${graph.soulColor === pal.color ? 'active' : ''}`}
                                        style={{
                                            background: pal.color,
                                            boxShadow: `0 0 8px ${pal.color}`,
                                        }}
                                    />
                                ))}
                            </div>
                            <div ref={paletteRef} className="gs-sg-palette-dropdown">
                                <button
                                    type="button"
                                    className="gs-sg-palette-trigger"
                                    title="Soul Gem Color"
                                    aria-label="Soul Gem Color"
                                    aria-expanded={paletteOpen}
                                    onClick={() => {
                                        setSwitcherOpen(false);
                                        setPaletteOpen((open) => !open);
                                    }}
                                >
                                    <span
                                        className="gs-sg-swatch-dot"
                                        style={{
                                            background: graph.soulColor || '#00E5FF',
                                            boxShadow: `0 0 8px ${graph.soulColor || '#00E5FF'}`,
                                        }}
                                    />
                                    <span aria-hidden="true" style={{ fontSize: 9 }}>{paletteOpen ? '▴' : '▾'}</span>
                                </button>
                                {paletteOpen && (
                                    <div className="gs-sg-palette-menu" role="menu" aria-label="Soul Gem palettes">
                                        {GS_SOUL_GEM_PALETTES.map((pal) => (
                                            <button
                                                key={pal.id}
                                                type="button"
                                                role="menuitemradio"
                                                aria-checked={graph.soulColor === pal.color}
                                                className={`gs-sg-palette-row ${graph.soulColor === pal.color ? 'active' : ''}`}
                                                onClick={() => {
                                                    onUpdateSoulPalette(targetId, pal.color, pal.accent);
                                                    setPaletteOpen(false);
                                                }}
                                            >
                                                <span
                                                    className="gs-sg-swatch-dot"
                                                    style={{ background: pal.color, boxShadow: `0 0 8px ${pal.color}` }}
                                                />
                                                <span>{pal.label}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </header>

            {/* Interactive Pan / Wheel-Zoom / Pinch-Zoom Constellation SVG */}
            <div
                ref={stageRef}
                className="gs-sg-stage"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd}
                onPointerCancel={onPointerEnd}
                style={{ cursor: isDragging ? 'grabbing' : 'grab' }}
            >
                <svg className="gs-sg-svg" viewBox={`0 0 ${stageSize.w} ${stageSize.h}`}>
                    <defs>
                        <radialGradient id="gs-sg-aura-grad" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stopColor={graph.soulColor} stopOpacity="0.48" />
                            <stop offset="52%" stopColor={graph.soulAccent} stopOpacity="0.16" />
                            <stop offset="100%" stopColor={graph.soulColor} stopOpacity="0" />
                        </radialGradient>
                        <linearGradient id="gs-sg-gem-fill" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.92" />
                            <stop offset="30%" stopColor={graph.soulColor} stopOpacity="0.95" />
                            <stop offset="100%" stopColor={graph.soulAccent} stopOpacity="0.72" />
                        </linearGradient>
                        <linearGradient id="gs-sg-gold-grad" x1="0%" y1="0%" x2="0%" y2="100%">
                            <stop offset="0%" stopColor="#FFF4C2" />
                            <stop offset="50%" stopColor="#E6B84C" />
                            <stop offset="100%" stopColor="#9C6E1F" />
                        </linearGradient>
                        <clipPath id="gs-sg-gem-clip">
                            <path d="M 0 -46 C 24 -44 35 -20 33 6 C 31 28 16 42 0 47 C -16 42 -31 28 -33 6 C -35 -20 -24 -44 0 -46 Z" />
                        </clipPath>
                    </defs>

                    <g transform={`translate(${stageSize.w / 2 + cam.tx} ${stageSize.h / 2 + cam.ty}) scale(${cam.scale}) translate(${-CX} ${-CY})`}>
                        {/* Faint orbital rings */}
                        <circle cx={CX} cy={CY} r="195" fill="none" stroke={graph.soulColor} strokeOpacity="0.14" strokeDasharray="4 10" />
                        <circle cx={CX} cy={CY} r="300" fill="none" stroke={graph.soulAccent} strokeOpacity="0.1" strokeDasharray="2 12" />

                        {/* Edges: pillar filaments, shard filaments, and resonance arcs */}
                        {(graph.edges || []).map((e) => {
                            const a = nodeMap.get(e.from);
                            const b = nodeMap.get(e.to);
                            if (!a || !b) return null;
                            const hot = connectedEdges.has(e.id);
                            if (e.kind === 'resonance') {
                                return (
                                    <path
                                        key={e.id}
                                        d={curvePath(a.x, a.y, b.x, b.y, 0.2)}
                                        fill="none"
                                        stroke={graph.soulAccent}
                                        strokeWidth={hot ? 1.8 : 0.9}
                                        strokeOpacity={hot ? 0.82 : 0.2}
                                        strokeDasharray="4 6"
                                    />
                                );
                            }
                            if (e.kind === 'shard') {
                                return (
                                    <path
                                        key={e.id}
                                        d={curvePath(a.x, a.y, b.x, b.y, 0.1)}
                                        fill="none"
                                        stroke={b.color || graph.soulColor}
                                        strokeWidth={hot ? 1.8 : 0.9}
                                        strokeOpacity={hot ? 0.88 : 0.3}
                                    />
                                );
                            }
                            return (
                                <path
                                    key={e.id}
                                    d={curvePath(a.x, a.y, b.x, b.y, 0.08)}
                                    fill="none"
                                    stroke={b.color || graph.soulColor}
                                    strokeWidth={hot ? 2.4 : 1.3}
                                    strokeOpacity={hot ? 0.92 : 0.38}
                                />
                            );
                        })}

                        {/* Orbiting sub-node shards */}
                        {(graph.nodes || []).map((n) => {
                            const isHot = hoveredId === n.id || openedId === n.id;
                            const isNpc = n.kind === 'lore' && n.category === 'npc';
                            const isLoc = n.kind === 'lore' && n.category === 'location';
                            const isEp = n.kind === 'lore' && n.category === 'episode';
                            const hasLinkHalo = isNpc && Boolean(n.linkedCharacterId);
                            const strokeCol = n.pinned ? '#FFD54F' : n.color;
                            return (
                                <g
                                    key={n.id}
                                    transform={`translate(${n.x}, ${n.y})`}
                                    role="button"
                                    tabIndex={0}
                                    style={{ cursor: 'pointer', opacity: n.enabled === false ? 0.48 : 1 }}
                                    onMouseEnter={() => { setHoveredId(n.id); setEchoId(n.id); }}
                                    onMouseLeave={() => setHoveredId('')}
                                    onClick={() => focusNode(n.id)}
                                >
                                    <circle r={isHot ? 18 : 11} fill={n.color} fillOpacity={isHot ? 0.26 : 0.09} />
                                    {hasLinkHalo && <circle r="12.5" fill="none" stroke="#FFD54F" strokeWidth="1.2" strokeDasharray="3 2" opacity="0.92" />}
                                    {isNpc ? (
                                        <>
                                            <circle r="8" fill="#090716" stroke={strokeCol} strokeWidth={isHot ? 2 : 1.3} />
                                            <circle r="4.2" fill="none" stroke={hasLinkHalo ? '#FFD54F' : strokeCol} strokeWidth="1.1" />
                                        </>
                                    ) : isLoc ? (
                                        <>
                                            <polygon points="0,-8.5 8.5,0 0,8.5 -8.5,0" fill="#090716" stroke={strokeCol} strokeWidth={isHot ? 2 : 1.3} />
                                            <line x1="-5" y1="0" x2="5" y2="0" stroke={strokeCol} strokeWidth="0.9" opacity="0.7" />
                                            <line x1="0" y1="-5" x2="0" y2="5" stroke={strokeCol} strokeWidth="0.9" opacity="0.7" />
                                        </>
                                    ) : isEp ? (
                                        <polygon points="0,-8.5 7.4,-4.2 7.4,4.2 0,8.5 -7.4,4.2 -7.4,-4.2" fill="#090716" stroke={strokeCol} strokeWidth={isHot ? 2 : 1.3} />
                                    ) : (
                                        <polygon
                                            points={n.pinned ? '0,-9 8,-3 5,8 -5,8 -8,-3' : '0,-7.5 7.5,0 0,7.5 -7.5,0'}
                                            fill="#090716"
                                            stroke={strokeCol}
                                            strokeWidth={isHot ? 2 : 1.2}
                                        />
                                    )}
                                    <circle r={isHot ? 2.6 : 1.8} fill={hasLinkHalo ? '#FFD54F' : strokeCol} />
                                    <text
                                        y="17"
                                        textAnchor="middle"
                                        fill={isHot ? '#FFFFFF' : 'rgba(235,227,214,0.78)'}
                                        style={{ fontSize: isHot ? 9.5 : 8.2, pointerEvents: 'none' }}
                                    >
                                        {n.label}
                                    </text>
                                </g>
                            );
                        })}

                        {/* 6 Primary Pillar Nodes */}
                        {(graph.pillars || []).map((p) => {
                            const isHot = hoveredId === p.id || activePillarId === p.id;
                            return (
                                <g
                                    key={p.id}
                                    transform={`translate(${p.x}, ${p.y})`}
                                    role="button"
                                    tabIndex={0}
                                    style={{ cursor: 'pointer' }}
                                    onMouseEnter={() => { setHoveredId(p.id); setEchoId(p.id); }}
                                    onMouseLeave={() => setHoveredId('')}
                                    onClick={() => focusNode(p.id)}
                                >
                                    <circle r={isHot ? 31 : 25} fill={p.color} fillOpacity={isHot ? 0.24 : 0.1} stroke={p.color} strokeWidth={isHot ? 2.2 : 1.4} />
                                    <polygon points="0,-16 16,0 0,16 -16,0" fill="#0B081A" stroke={p.color} strokeWidth="1.2" />
                                    <text y="4" textAnchor="middle" fill={p.color} style={{ fontSize: 11, fontWeight: 800, pointerEvents: 'none' }}>
                                        {p.count}
                                    </text>
                                    <text y="40" textAnchor="middle" fill={isHot ? '#FFFFFF' : p.color} style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.12em', pointerEvents: 'none' }}>
                                        {p.label}
                                    </text>
                                </g>
                            );
                        })}

                        {/* Central Ornate Soul Gem */}
                        <SoulGemCore
                            x={CX}
                            y={CY}
                            soulColor={graph.soulColor}
                            soulAccent={graph.soulAccent}
                            name={graph.name}
                            mood={graph.mood}
                            selected={openedId === 'soul_gem'}
                            onMouseEnter={() => { setHoveredId('soul_gem'); setEchoId('soul_gem'); }}
                            onMouseLeave={() => setHoveredId('')}
                            onClick={() => focusNode('soul_gem')}
                        />
                    </g>
                </svg>
            </div>

            <div className="gs-sg-hint">DRAG TO PAN · SCROLL / PINCH TO ZOOM · CLICK ANY SHARD</div>

            {/* Camera Zoom HUD */}
            <div className="gs-sg-zoom-hud">
                <button type="button" className="gs-sg-circle-btn" title="Zoom In" onClick={() => zoomBy(1.2)}>+</button>
                <span style={{ fontSize: 9.5, color: 'rgba(235,227,214,0.75)', minWidth: 38, textAlign: 'center' }}>
                    {Math.round(cam.scale * 100)}%
                </span>
                <button type="button" className="gs-sg-circle-btn" title="Zoom Out" onClick={() => zoomBy(0.84)}>−</button>
                <button type="button" className="gs-sg-circle-btn" title="Reset Camera" onClick={resetCam}>↺</button>
            </div>

            {/* Raised frosted-glass drawer for center / pillar / shard */}
            {openedNode && (
                <div className="gs-sg-modal-backdrop" onClick={() => setOpenedId('')}>
                    <div
                        className="gs-sg-raised-window"
                        style={{ '--node-color': openedNode.color || graph.soulColor }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8 }}>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 9.5, color: 'rgba(235,227,214,0.6)', letterSpacing: '0.12em' }}>
                                    {openedNode.kind === 'center' ? 'SOUL NEXUS' : String(openedNode.kind || 'NODE').toUpperCase()}
                                    {openedNode.pillarId && ` // ${openedNode.pillarId.toUpperCase()}`}
                                </div>
                                <div style={{ fontSize: 15, fontWeight: 900, letterSpacing: '0.06em', color: openedNode.color || graph.soulColor, wordBreak: 'break-word' }}>
                                    &gt; {openedNode.title || openedNode.label}
                                </div>
                            </div>
                            <button type="button" className="gs-sg-circle-btn close" onClick={() => setOpenedId('')}>✕</button>
                        </div>

                        <div className="gs-sg-scroll" style={{ maxHeight: '58vh', display: 'flex', flexDirection: 'column', gap: 10 }}>
                            {/* Individual Shard Detail */}
                            {openedNode.kind !== 'pillar' && openedNode.kind !== 'center' && (
                                <div className="gs-sg-card" style={{ borderColor: `${openedNode.color || graph.soulColor}66` }}>
                                    <div style={{ fontSize: 11.5, color: '#EBE3D6', whiteSpace: 'pre-wrap', lineHeight: 1.55, wordBreak: 'break-word' }}>
                                        {openedNode.content || '(Empty entry)'}
                                    </div>
                                    {openedNode.keywords?.length > 0 && (
                                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 8 }}>
                                            {openedNode.keywords.map((kw) => (
                                                <span key={kw} style={{ fontSize: 9, padding: '2px 6px', borderRadius: 99, border: '1px solid rgba(0,229,255,0.38)', color: '#00E5FF' }}>
                                                    #{kw}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    {openedNode.kind === 'memory' && (
                                        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                                            {onTogglePinMemory && (
                                                <button type="button" className="gs-sg-btn" onClick={() => onTogglePinMemory(openedNode.rawId)}>
                                                    {openedNode.pinned ? '★ UNPIN' : '☆ PIN'}
                                                </button>
                                            )}
                                            {onDeleteMemory && (
                                                <button type="button" className="gs-sg-btn danger" onClick={() => { onDeleteMemory(openedNode.rawId); setOpenedId('memories'); }}>
                                                    DELETE
                                                </button>
                                            )}
                                        </div>
                                    )}
                                    {openedNode.kind === 'journal' && onDeleteJournal && (
                                        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                                            <button type="button" className="gs-sg-btn danger" onClick={() => { onDeleteJournal(openedNode.rawId); setOpenedId('journal'); }}>
                                                DELETE
                                            </button>
                                        </div>
                                    )}
                                    {openedNode.kind === 'lore' && (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                                            {openedNode.category === 'npc' && openedNode.npcProfile && (
                                                <div style={{ fontSize: 10.5, padding: 8, borderRadius: 6, background: 'rgba(255,255,255,0.04)', display: 'grid', gap: 3 }}>
                                                    {openedNode.npcProfile.role && <div><strong>Role:</strong> {openedNode.npcProfile.role}</div>}
                                                    {openedNode.npcProfile.coreAppearance && <div><strong>Appearance Lock:</strong> {openedNode.npcProfile.coreAppearance}</div>}
                                                    {openedNode.npcProfile.defaultOutfit && <div><strong>Outfit:</strong> {openedNode.npcProfile.defaultOutfit}</div>}
                                                    {openedNode.npcProfile.currentArc && <div><strong>Arc:</strong> {openedNode.npcProfile.currentArc}</div>}
                                                </div>
                                            )}
                                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                                {openedNode.category === 'npc' && (openedNode.linkedCharacterId ? (
                                                    <button type="button" className="gs-sg-btn" style={{ borderColor: '#FFD54F', color: '#FFD54F' }} onClick={() => { onSelectCharacter?.(openedNode.linkedCharacterId); setOpenedId(''); }}>
                                                        OPEN {String(openedNode.linkedCharacterName || 'LINKED SOUL').toUpperCase()}
                                                    </button>
                                                ) : (
                                                    onPromoteNpcToCharacter && (
                                                        <button type="button" className="gs-sg-btn" style={{ borderColor: '#FFD54F', color: '#FFD54F' }} onClick={() => setBirthNpc((lorebook || []).find((l) => l?.id === openedNode.rawId) || openedNode)}>
                                                            AWAKEN SOUL
                                                        </button>
                                                    )
                                                ))}
                                                {onUpdateLore && (
                                                    <button type="button" className="gs-sg-btn ghost" onClick={() => {
                                                        const full = (lorebook || []).find((l) => l?.id === openedNode.rawId);
                                                        if (full) onUpdateLore({ ...full, enabled: full.enabled === false });
                                                    }}>
                                                        {openedNode.enabled === false ? 'ENABLE' : 'DISABLE'}
                                                    </button>
                                                )}
                                                {onDeleteLore && (
                                                    <button type="button" className="gs-sg-btn danger" onClick={() => { onDeleteLore(openedNode.rawId); setOpenedId('lore'); }}>
                                                        DELETE
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                    <button type="button" className="gs-sg-btn ghost" style={{ marginTop: 10 }} onClick={() => setOpenedId(openedNode.pillarId || '')}>
                                        ← BACK TO {String(openedNode.pillarId || 'PILLAR').toUpperCase()}
                                    </button>
                                </div>
                            )}

                            {/* Resonance Links */}
                            {resonancePeers.length > 0 && (
                                <div className="gs-sg-card" style={{ borderColor: 'rgba(255,213,79,0.45)' }}>
                                    <div style={{ fontSize: 9.5, fontWeight: 800, color: '#FFD54F', marginBottom: 6 }}>
                                        &gt; RESONANCE_LINKS
                                    </div>
                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                        {resonancePeers.map(({ node, keyword }) => (
                                            <button key={node.id} type="button" className="gs-sg-btn ghost" style={{ fontSize: 9.5 }} onClick={() => focusNode(node.id)}>
                                                {node.label} <span style={{ opacity: 0.65 }}>({keyword})</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Center Soul Gem summary */}
                            {openedNode.kind === 'center' && (
                                <div className="gs-sg-card">
                                    <div style={{ fontSize: 11.5, lineHeight: 1.55, color: '#EBE3D6', whiteSpace: 'pre-wrap' }}>
                                        {graph.center.heartPage || `${graph.name}'s Soul Gem anchors Identity, Heart, Journal, Memories, Lore, and Bond.`}
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginTop: 10 }}>
                                        {(graph.pillars || []).map((p) => (
                                            <button key={p.id} type="button" className="gs-sg-btn ghost" style={{ fontSize: 9.5, color: p.color, borderColor: `${p.color}55` }} onClick={() => focusNode(p.id)}>
                                                {p.label} ({p.count})
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Identity: Growth Traits pill editor */}
                            {openedNode.kind === 'pillar' && openedNode.id === 'identity' && onUpdateGrowthTraits && (
                                <div className="gs-sg-card" style={{ borderColor: `${openedNode.color}55` }}>
                                    <div style={{ fontSize: 10, fontWeight: 800, color: openedNode.color, marginBottom: 6 }}>
                                        GROWTH TRAITS ({(waifu?.growthTraits || []).length}/6)
                                    </div>
                                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                                        {(waifu?.growthTraits || []).map((tr) => (
                                            <span key={tr} style={{ fontSize: 10, padding: '2px 8px', borderRadius: 99, border: `1px solid ${openedNode.color}66`, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                                {tr}
                                                <button type="button" style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }} onClick={() => onUpdateGrowthTraits((waifu?.growthTraits || []).filter((t) => t !== tr))}>×</button>
                                            </span>
                                        ))}
                                    </div>
                                    <div style={{ display: 'flex', gap: 6 }}>
                                        <input className="gs-sg-input" placeholder="Add earned trait (max 6)..." value={traitDraft} onChange={(e) => setTraitDraft(e.target.value)} disabled={(waifu?.growthTraits || []).length >= 6} />
                                        <button type="button" className="gs-sg-btn" onClick={() => {
                                            if (!traitDraft.trim()) return;
                                            onUpdateGrowthTraits([...(waifu?.growthTraits || []), traitDraft.trim().slice(0, 48)].slice(0, 6));
                                            setTraitDraft('');
                                        }}>+ ADD</button>
                                    </div>
                                </div>
                            )}

                            {/* Heart: editable Heart Page + Reflect */}
                            {openedNode.kind === 'pillar' && openedNode.id === 'heart' && onUpdateHeartPage && (
                                <div className="gs-sg-card" style={{ borderColor: `${openedNode.color}55` }}>
                                    <div style={{ fontSize: 10, fontWeight: 800, color: openedNode.color, marginBottom: 6 }}>HEART PAGE</div>
                                    <textarea className="gs-sg-textarea" rows={3} placeholder="Write her core emotional baseline..." value={heartDraft} onChange={(e) => setHeartDraft(e.target.value)} />
                                    <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                                        <button type="button" className="gs-sg-btn" onClick={() => onUpdateHeartPage(heartDraft)}>SAVE HEART PAGE</button>
                                        {onReflectHeartPage && (
                                            <button type="button" className="gs-sg-btn ghost" disabled={reflectingHeart} onClick={async () => {
                                                setReflectingHeart(true);
                                                try {
                                                    const r = await onReflectHeartPage();
                                                    if (r?.ok && r.content) setHeartDraft(r.content);
                                                } finally { setReflectingHeart(false); }
                                            }}>
                                                {reflectingHeart ? 'REFLECTING...' : 'REFLECT FROM JOURNAL'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Journal: search + Dim Echoes tray */}
                            {openedNode.kind === 'pillar' && openedNode.id === 'journal' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    <input className="gs-sg-input" placeholder="search journal…" value={journalFilter} onChange={(e) => setJournalFilter(e.target.value)} />
                                    {dimEchoes.length > 0 && (
                                        <div className="gs-sg-card" style={{ borderColor: 'rgba(255,213,79,0.45)' }}>
                                            <button type="button" className="gs-sg-btn ghost" style={{ width: '100%', justifyContent: 'space-between', fontSize: 10 }} onClick={() => setEchoesOpen((v) => !v)}>
                                                <span>DIM ECHOES ({dimEchoes.length})</span>
                                                <span>{echoesOpen ? '▾' : '▸'}</span>
                                            </button>
                                            {echoesOpen && dimEchoes.map((e, i) => (
                                                <div key={e.id || i} style={{ fontSize: 10.5, marginTop: 6, padding: 6, borderRadius: 6, background: 'rgba(0,0,0,0.3)' }}>
                                                    <div>{e.text}</div>
                                                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                                                        {onPromoteDimEcho && <button type="button" className="gs-sg-btn ghost" style={{ fontSize: 9 }} onClick={() => onPromoteDimEcho(e.id)}>INK NOW</button>}
                                                        {onDismissDimEcho && <button type="button" className="gs-sg-btn danger" style={{ fontSize: 9 }} onClick={() => onDismissDimEcho(e.id)}>DISMISS</button>}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Lore: category tabs + Archive Episode + Cast Sparks tray */}
                            {openedNode.kind === 'pillar' && openedNode.id === 'lore' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                            {['all', 'npc', 'location', 'episode', 'canon'].map((tab) => (
                                                <button key={tab} type="button" className={`gs-sg-btn ${loreTab === tab ? '' : 'ghost'}`} style={{ fontSize: 9.5, padding: '2px 7px' }} onClick={() => setLoreTab(tab)}>
                                                    {tab.toUpperCase()}
                                                </button>
                                            ))}
                                        </div>
                                        {onArchiveEpisode && (
                                            <button type="button" className="gs-sg-btn ghost" style={{ fontSize: 9.5 }} disabled={archivingEp} onClick={async () => {
                                                setArchivingEp(true);
                                                try { await onArchiveEpisode(); } finally { setArchivingEp(false); }
                                            }}>
                                                {archivingEp ? 'COMPILING...' : 'ARCHIVE EPISODE'}
                                            </button>
                                        )}
                                    </div>
                                    {castSparks.length > 0 && (
                                        <div className="gs-sg-card" style={{ borderColor: '#FFD54F55' }}>
                                            <button type="button" className="gs-sg-btn ghost" style={{ width: '100%', justifyContent: 'space-between', fontSize: 10 }} onClick={() => setSparksOpen((v) => !v)}>
                                                <span>CAST SPARKS ({castSparks.length})</span>
                                                <span>{sparksOpen ? '▾' : '▸'}</span>
                                            </button>
                                            {sparksOpen && castSparks.map((s) => (
                                                <div key={s.id || s.name} style={{ fontSize: 10.5, marginTop: 6, padding: 6, borderRadius: 6, background: 'rgba(0,0,0,0.3)' }}>
                                                    <div style={{ fontWeight: 700, color: '#FFD54F' }}>{s.name} ({s.hits || 1})</div>
                                                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                                                        {onPromoteCastSpark && <button type="button" className="gs-sg-btn ghost" style={{ fontSize: 9 }} onClick={() => onPromoteCastSpark(s.id)}>PROMOTE TO NPC</button>}
                                                        {onDismissCastSpark && <button type="button" className="gs-sg-btn danger" style={{ fontSize: 9 }} onClick={() => onDismissCastSpark(s.id)}>DISMISS</button>}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Bond: qualitative card editor (keeps Sync/VIP stats intact) */}
                            {openedNode.kind === 'pillar' && openedNode.id === 'bond' && onUpdateBond && (
                                <div className="gs-sg-card" style={{ borderColor: `${openedNode.color}55`, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    <div style={{ fontSize: 10, fontWeight: 800, color: openedNode.color }}>LIVING BOND NOTES</div>
                                    {[['dynamic', 'Dynamic'], ['trustTone', 'Trust tone'], ['nicknames', 'Nicknames'], ['sharedRituals', 'Shared rituals'], ['currentBeat', 'Current beat']].map(([f, ph]) => (
                                        <input key={f} className="gs-sg-input" placeholder={ph} value={bondDraft[f]} onChange={(e) => setBondDraft((p) => ({ ...p, [f]: e.target.value }))} />
                                    ))}
                                    <button type="button" className="gs-sg-btn" onClick={() => onUpdateBond(bondDraft)}>SAVE BOND</button>
                                </div>
                            )}

                            {/* Pillar item list (ALL entries, zero truncation) */}
                            {openedNode.kind === 'pillar' && (openedNode.items || []).filter((it) => {
                                if (openedNode.id === 'lore' && loreTab !== 'all') return (it.category || 'canon') === loreTab;
                                if (openedNode.id === 'journal' && journalFilter.trim()) {
                                    const q = journalFilter.trim().toLowerCase();
                                    return String(it.content || '').toLowerCase().includes(q) || String(it.title || '').toLowerCase().includes(q);
                                }
                                return true;
                            }).map((item) => {
                                const shardId = `shard_${openedNode.id}_${item.id}`;
                                const isNpcItem = openedNode.id === 'lore' && item.category === 'npc';
                                return (
                                    <div
                                        key={item.id}
                                        className="gs-sg-card"
                                        style={{ borderColor: `${openedNode.color}48`, cursor: nodeMap.has(shardId) ? 'pointer' : 'default', opacity: item.enabled === false ? 0.55 : 1 }}
                                        onClick={() => nodeMap.has(shardId) && focusNode(shardId)}
                                    >
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4, flexWrap: 'wrap' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                                                <span style={{ fontSize: 11, fontWeight: 800, color: openedNode.color }}>{item.title}</span>
                                                {openedNode.id === 'lore' && (
                                                    <span style={{ fontSize: 8.5, padding: '1px 5px', borderRadius: 4, border: `1px solid ${isNpcItem && item.linkedCharacterId ? '#FFD54F' : 'rgba(255,255,255,0.2)'}`, color: isNpcItem && item.linkedCharacterId ? '#FFD54F' : 'inherit' }}>
                                                        {String(item.category || 'canon').toUpperCase()}{item.linkedCharacterId ? ' · LINKED' : ''}
                                                    </span>
                                                )}
                                            </div>
                                            <div style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                                                {openedNode.id === 'memories' && (
                                                    <>
                                                        {onTogglePinMemory && (
                                                            <button type="button" className="gs-sg-btn ghost" style={{ padding: '2px 6px', fontSize: 10 }} onClick={() => onTogglePinMemory(item.rawId || item.id)}>
                                                                {item.pinned ? '★' : '☆'}
                                                            </button>
                                                        )}
                                                        {onDeleteMemory && (
                                                            <button type="button" className="gs-sg-btn danger" style={{ padding: '2px 6px', fontSize: 9 }} onClick={() => onDeleteMemory(item.rawId || item.id)}>
                                                                DEL
                                                            </button>
                                                        )}
                                                    </>
                                                )}
                                                {openedNode.id === 'journal' && onDeleteJournal && (
                                                    <button type="button" className="gs-sg-btn danger" style={{ padding: '2px 6px', fontSize: 9 }} onClick={() => onDeleteJournal(item.rawId || item.id)}>
                                                        DEL
                                                    </button>
                                                )}
                                                {openedNode.id === 'lore' && (
                                                    <>
                                                        {isNpcItem && (item.linkedCharacterId ? (
                                                            <button type="button" className="gs-sg-btn ghost" style={{ padding: '2px 6px', fontSize: 9, color: '#FFD54F' }} onClick={() => { onSelectCharacter?.(item.linkedCharacterId); setOpenedId(''); }}>OPEN</button>
                                                        ) : onPromoteNpcToCharacter && (
                                                            <button type="button" className="gs-sg-btn ghost" style={{ padding: '2px 6px', fontSize: 9, color: '#FFD54F' }} onClick={() => setBirthNpc((lorebook || []).find((l) => l?.id === (item.rawId || item.id)) || item)}>AWAKEN</button>
                                                        ))}
                                                        {onDeleteLore && (
                                                            <button type="button" className="gs-sg-btn danger" style={{ padding: '2px 6px', fontSize: 9 }} onClick={() => onDeleteLore(item.rawId || item.id)}>
                                                                DEL
                                                            </button>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                        <div style={{ fontSize: 10.5, color: 'rgba(235,227,214,0.82)', whiteSpace: 'pre-wrap', lineHeight: 1.48, wordBreak: 'break-word' }}>
                                            {String(item.content || '')}
                                        </div>
                                    </div>
                                );
                            })}

                            {/* Inline Add Controls */}
                            {activePillarId === 'memories' && onAddMemory && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                                    <textarea className="gs-sg-textarea" rows={2} placeholder="Write a full untruncated memory..." value={memText} onChange={(e) => setMemText(e.target.value)} />
                                    <div style={{ display: 'flex', gap: 6 }}>
                                        <input className="gs-sg-input" placeholder="keywords (comma-separated)" value={memKeys} onChange={(e) => setMemKeys(e.target.value)} />
                                        <button type="button" className="gs-sg-btn" style={{ flexShrink: 0 }} onClick={handleAddMemory}>+ ADD</button>
                                    </div>
                                </div>
                            )}
                            {activePillarId === 'lore' && onAddLore && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                                    <div style={{ display: 'flex', gap: 6 }}>
                                        <select className="gs-sg-input" style={{ width: 112 }} value={loreCategory} onChange={(e) => setLoreCategory(e.target.value)}>
                                            <option value="canon">Canon</option>
                                            <option value="npc">NPC</option>
                                            <option value="location">Location</option>
                                            <option value="episode">Episode</option>
                                        </select>
                                        <input className="gs-sg-input" style={{ flex: 1 }} placeholder="Title / Name" value={loreName} onChange={(e) => setLoreName(e.target.value)} />
                                    </div>
                                    <input className="gs-sg-input" placeholder="Trigger keys (comma-separated)" value={loreKey} onChange={(e) => setLoreKey(e.target.value)} />
                                    <input className="gs-sg-input" placeholder="Secondary AND keys (optional)" value={loreSecondaryKey} onChange={(e) => setLoreSecondaryKey(e.target.value)} />
                                    {loreCategory === 'npc' && (
                                        <>
                                            <input className="gs-sg-input" placeholder="NPC Core Appearance lock (optional)" value={loreCoreAppearance} onChange={(e) => setLoreCoreAppearance(e.target.value)} />
                                            <input className="gs-sg-input" placeholder="NPC Default Outfit (optional)" value={loreDefaultOutfit} onChange={(e) => setLoreDefaultOutfit(e.target.value)} />
                                        </>
                                    )}
                                    {loreCategory === 'location' && (
                                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                            <input className="gs-sg-input" style={{ flex: 1 }} placeholder="Visual anchors (optional)" value={loreVisualAnchors} onChange={(e) => setLoreVisualAnchors(e.target.value)} />
                                            <label style={{ fontSize: 10, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                                <input type="checkbox" checked={loreIndoor} onChange={(e) => setLoreIndoor(e.target.checked)} /> Indoor
                                            </label>
                                        </div>
                                    )}
                                    <textarea className="gs-sg-textarea" rows={2} placeholder="Lore context injected when triggered..." value={loreBody} onChange={(e) => setLoreBody(e.target.value)} />
                                    <button type="button" className="gs-sg-btn" onClick={handleAddLore}>+ ADD {loreCategory.toUpperCase()} LORE</button>
                                </div>
                            )}
                            {activePillarId === 'journal' && onAddJournal && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                                    <textarea className="gs-sg-textarea" rows={2} placeholder="Ink a new journal moment..." value={journalText} onChange={(e) => setJournalText(e.target.value)} />
                                    <button type="button" className="gs-sg-btn" onClick={handleAddJournal}>+ INK JOURNAL</button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            <SoulBirthModal
                open={Boolean(birthNpc)}
                npcEntry={birthNpc}
                originWaifu={waifu}
                onGeneratePortrait={onGenerateNpcPortrait}
                onPromoteNpc={onPromoteNpcToCharacter}
                onClose={() => setBirthNpc(null)}
                onOpenCharacter={(cid) => onSelectCharacter?.(cid)}
            />
        </div>
    );
}
