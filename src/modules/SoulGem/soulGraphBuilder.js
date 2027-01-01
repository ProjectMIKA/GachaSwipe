// ✨ GACHASWIPE SOUL GEM CONSTELLATION GRAPH BUILDER (Pure ESM, Zero-LLM) ✨
// Builds the 6-pillar + orbiting sub-node shard + keyword resonance graph
// directly from existing GachaSwipe waifu fields via extractSoulIdentityCards.

import { extractSoulIdentityCards } from '../../utils/soulIdentityAdapter.js';
import { normalizeLoreCategory } from '../../utils/lorebookEngine.js';

export const GS_SOUL_GEM_PALETTES = Object.freeze([
    { id: 'cyber', label: 'Cyber Neon', color: '#00E5FF', accent: '#FF2A85' },
    { id: 'violet', label: 'Amethyst', color: '#B533FF', accent: '#00E5FF' },
    { id: 'sakura', label: 'Sakura', color: '#FF4FD8', accent: '#FFD54F' },
    { id: 'emerald', label: 'Emerald', color: '#00FF41', accent: '#FFD54F' },
    { id: 'amber', label: 'Solar Amber', color: '#FFB000', accent: '#FF2A85' },
    { id: 'glacier', label: 'Glacier', color: '#38BDF8', accent: '#B533FF' },
]);

export function buildGachaSwipeSoulGraph({
    waifu = {},
    chat = {},
    memories = [],
    journal = [],
    lorebook = [],
    dimEchoes = [],
    castSparks = [],
    allCharacters = [],
    syncScore = 0,
    sparkTokens = 0,
} = {}) {
    const w = waifu && typeof waifu === 'object' ? waifu : {};
    const c = chat && typeof chat === 'object' ? chat : {};
    const cards = extractSoulIdentityCards(w);

    const memEntries = Array.isArray(memories) ? memories : [];
    const journalEntries = Array.isArray(journal) ? journal : [];
    const loreEntries = Array.isArray(lorebook) ? lorebook : [];
    const echoEntries = Array.isArray(dimEchoes) ? dimEchoes : [];
    const sparkEntries = Array.isArray(castSparks) ? castSparks : [];
    const growthTraits = Array.isArray(w.growthTraits) ? w.growthTraits.filter(Boolean) : [];
    const bond = w.bond && typeof w.bond === 'object' ? w.bond : {};

    const CX = 500;
    const CY = 360;
    const PILLAR_R = 195;

    const toXY = (deg, radius) => {
        const rad = (deg * Math.PI) / 180;
        return {
            x: Math.round((CX + Math.cos(rad) * radius) * 10) / 10,
            y: Math.round((CY + Math.sin(rad) * radius) * 10) / 10,
        };
    };

    const soulColor = w.soulColor || GS_SOUL_GEM_PALETTES[0].color;
    const soulAccent = w.soulAccent || GS_SOUL_GEM_PALETTES[0].accent;
    const mood = String(c.heat || w.mood || 'WARM').toUpperCase();

    const coreText = [
        `Name: ${cards.name || w.name || 'Unknown'}`,
        cards.age ? `Age: ${cards.age}` : '',
        cards.subtitle ? `Tagline: ${cards.subtitle}` : '',
        Array.isArray(cards.tags) && cards.tags.length > 0 ? `Tags: ${cards.tags.join(', ')}` : '',
    ].filter(Boolean).join('\n');

    const likesText = [
        Array.isArray(w.likes) && w.likes.length > 0 ? `Likes: ${w.likes.join(', ')}` : '',
        Array.isArray(w.dislikes) && w.dislikes.length > 0 ? `Dislikes: ${w.dislikes.join(', ')}` : '',
        Array.isArray(w.quirks) && w.quirks.length > 0 ? `Quirks: ${w.quirks.join(', ')}` : '',
    ].filter(Boolean).join('\n');

    const pawsObj = w.paws || c.paws || null;
    const pawsSummary = pawsObj && typeof pawsObj === 'object'
        ? Object.entries(pawsObj).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n')
        : '';

    const meowObj = w.daily_routine || w.meowRoutine || null;
    const meowSummary = meowObj && typeof meowObj === 'object'
        ? [
            meowObj.occupation || meowObj.occupational_status ? `Occupation: ${meowObj.occupation || meowObj.occupational_status}` : '',
            w.live_location?.place ? `Location: ${w.live_location.place}` : '',
            Array.isArray(meowObj.weekday) ? `Weekday Blocks: ${meowObj.weekday.length}` : '',
            Array.isArray(meowObj.weekend) ? `Weekend Blocks: ${meowObj.weekend.length}` : '',
        ].filter(Boolean).join('\n')
        : '';

    const bondSummary = [
        `Sync: ${Math.round(Number(syncScore || c.sync || 0))}%`,
        `Sparks: ${Number(sparkTokens || 0)}`,
        `Mood / Heat: ${mood}`,
        w.hasGachaFans ? `GachaFans: ${c.premiumPage ? 'UNLOCKED' : 'LOCKED'}` : 'GachaFans: N/A',
        w.isSSR ? 'Rarity: SSR' : (w.rarity ? `Rarity: ${w.rarity}` : ''),
    ].filter(Boolean).join('\n');

    const rawPillars = [
        {
            id: 'identity',
            label: 'IDENTITY',
            angle: -90,
            color: soulColor,
            summary: cards.subtitle || 'Core persona & appearance DNA',
            items: [
                { id: 'id_core', kind: 'identity', title: 'Core Identity', content: coreText || '(No core identity fields yet)' },
                { id: 'id_look', kind: 'identity', title: 'Appearance DNA', content: cards.coreAppearance || '(No appearance DNA locked yet)' },
                { id: 'id_pers', kind: 'identity', title: 'Personality & Voice', content: cards.personality || cards.description || '(No personality notes yet)' },
                { id: 'id_traits', kind: 'growth_traits', title: `Growth Traits (${growthTraits.length}/6)`, content: growthTraits.length > 0 ? growthTraits.join(' · ') : '(Earned naturally through rare milestones)' },
            ],
        },
        {
            id: 'heart',
            label: 'HEART',
            angle: -30,
            color: soulAccent,
            summary: 'Scenario, greeting & preferences',
            items: [
                { id: 'ht_scen', kind: 'heart', title: 'Scenario', content: cards.scenario || '(Open hangout scenario)' },
                { id: 'ht_first', kind: 'heart', title: 'First Greeting', content: cards.first_mes || w.first_message || w.greeting || '(No greeting set)' },
                ...(likesText ? [{ id: 'ht_prefs', kind: 'heart', title: 'Likes & Quirks', content: likesText }] : []),
                ...(cards.system_prompt ? [{ id: 'ht_sys', kind: 'heart', title: 'System Prompt', content: cards.system_prompt }] : []),
            ],
        },
        {
            id: 'journal',
            label: 'JOURNAL',
            angle: 30,
            color: '#FFD54F',
            summary: `${journalEntries.length} chronicle entry(s)${echoEntries.length > 0 ? ` · ${echoEntries.length} echo(es)` : ''}`,
            items: journalEntries.map((j, idx) => ({
                id: j?.id || `jrnl_${idx}`,
                kind: 'journal',
                rawId: j?.id || `jrnl_${idx}`,
                title: j?.title || j?.date || `Entry ${idx + 1}`,
                content: String(j?.content ?? j?.text ?? ''),
                tags: Array.isArray(j?.tags) ? j.tags : [],
                createdAt: Number(j?.ts || j?.createdAt || 0),
            })),
        },
        {
            id: 'memories',
            label: 'MEMORIES',
            angle: 90,
            color: '#00FF9D',
            summary: `${memEntries.length} full untruncated memory(s)`,
            items: memEntries.map((m, idx) => {
                const fullText = typeof m === 'string' ? m : String(m?.fact ?? m?.text ?? '');
                const mid = (m && typeof m === 'object' && m.id) ? m.id : `mem_${idx}`;
                return {
                    id: mid,
                    kind: 'memory',
                    rawId: mid,
                    title: (m?.pinned ? '★ ' : '') + (fullText.length > 36 ? `${fullText.slice(0, 36)}…` : (fullText || 'Memory')),
                    content: fullText,
                    keywords: Array.isArray(m?.keywords) ? m.keywords : [],
                    pinned: Boolean(m?.pinned),
                    createdAt: Number(m?.ts || m?.createdAt || 0),
                };
            }).filter((m) => m.content.trim().length > 0),
        },
        {
            id: 'lore',
            label: 'LORE',
            angle: 150,
            color: '#B533FF',
            summary: `${loreEntries.length} lorebook trigger(s)${sparkEntries.length > 0 ? ` · ${sparkEntries.length} spark(s)` : ''}`,
            items: loreEntries.map((l, idx) => {
                const cat = normalizeLoreCategory(l?.category);
                const linkedId = String(l?.npcProfile?.linkedCharacterId || '').trim();
                const linkedChar = linkedId && Array.isArray(allCharacters)
                    ? allCharacters.find((x) => x && (x.id === linkedId || x?.waifu?.id === linkedId))
                    : null;
                return {
                    id: l?.id || `lore_${idx}`,
                    kind: 'lore',
                    category: cat,
                    rawId: l?.id || `lore_${idx}`,
                    title: l?.name || (Array.isArray(l?.keys) && l.keys.length > 0 ? l.keys.join(', ') : `Lore ${idx + 1}`),
                    content: String(l?.content ?? ''),
                    keys: Array.isArray(l?.keys) ? l.keys : [],
                    secondaryKeys: Array.isArray(l?.secondaryKeys) ? l.secondaryKeys : [],
                    keywords: Array.isArray(l?.keys) ? l.keys : [],
                    sticky: l?.sticky,
                    cooldown: l?.cooldown,
                    enabled: l?.enabled !== false,
                    linkedCharacterId: linkedId,
                    linkedCharacterName: linkedChar?.waifu?.name || linkedChar?.name || '',
                    npcProfile: l?.npcProfile || null,
                    locationProfile: l?.locationProfile || null,
                    episodeMeta: l?.episodeMeta || null,
                };
            }),
        },
        {
            id: 'bond',
            label: 'BOND',
            angle: 210,
            color: '#FF7AD9',
            summary: `Sync ${Math.round(Number(syncScore || c.sync || 0))}% · VIP & M.E.O.W.`,
            items: [
                { id: 'bd_stats', kind: 'bond', title: 'Bond / VIP Stats', content: bondSummary },
                ...(bond.dynamic || bond.trustTone || bond.currentBeat ? [{
                    id: 'bd_qual',
                    kind: 'bond_card',
                    title: 'Living Relationship Bond',
                    content: [
                        bond.dynamic ? `Dynamic: ${bond.dynamic}` : '',
                        bond.trustTone ? `Trust: ${bond.trustTone}` : '',
                        bond.nicknames ? `Nicknames: ${bond.nicknames}` : '',
                        bond.sharedRituals ? `Rituals: ${bond.sharedRituals}` : '',
                        bond.currentBeat ? `Current Beat: ${bond.currentBeat}` : '',
                    ].filter(Boolean).join('\n'),
                }] : []),
                ...(meowSummary ? [{ id: 'bd_meow', kind: 'bond', title: 'M.E.O.W. Routine', content: meowSummary }] : []),
                ...(pawsSummary ? [{ id: 'bd_paws', kind: 'bond', title: 'P.A.W.S. Snapshot', content: pawsSummary }] : []),
            ],
        },
    ];

    const pillars = [];
    const nodes = [];
    const edges = [];

    for (const p of rawPillars) {
        const pos = toXY(p.angle, PILLAR_R);
        pillars.push({
            id: p.id,
            label: p.label,
            angle: p.angle,
            x: pos.x,
            y: pos.y,
            color: p.color,
            summary: p.summary,
            count: p.items.length,
            items: p.items,
        });
        edges.push({ id: `e_center_${p.id}`, from: 'soul_gem', to: p.id, kind: 'pillar' });

        // Fan out up to 16 orbiting sub-node shards per pillar (drawer always shows ALL entries)
        const visibleItems = p.items.slice(0, 16);
        const n = visibleItems.length;
        const arcSpan = Math.min(54, Math.max(0, (n - 1) * 9.5));
        visibleItems.forEach((item, idx) => {
            const offsetDeg = n === 1 ? 0 : (-arcSpan / 2) + (arcSpan * idx) / (n - 1);
            const ringTier = n > 6 ? (idx % 2 === 0 ? 298 : 352) : (n > 3 ? (idx % 2 === 0 ? 296 : 334) : 302);
            const sPos = toXY(p.angle + offsetDeg, ringTier);
            const shardId = `shard_${p.id}_${item.id || idx}`;
            const rawTitle = String(item.title || 'Shard').trim();
            const shortLabel = rawTitle.length > 20 ? `${rawTitle.slice(0, 18)}…` : rawTitle;
            nodes.push({
                id: shardId,
                pillarId: p.id,
                kind: item.kind || p.id,
                rawId: item.rawId || item.id,
                label: shortLabel,
                title: rawTitle,
                content: String(item.content || ''),
                keywords: Array.isArray(item.keywords) ? item.keywords : (Array.isArray(item.keys) ? item.keys : []),
                tags: Array.isArray(item.tags) ? item.tags : [],
                pinned: Boolean(item.pinned),
                createdAt: Number(item.createdAt || 0),
                x: sPos.x,
                y: sPos.y,
                color: p.color,
            });
            edges.push({ id: `e_${p.id}_${shardId}`, from: p.id, to: shardId, kind: 'shard' });
        });
    }

    // Build associative keyword resonance arcs across pillars
    const kwCandidates = nodes.filter((n) => n.kind === 'memory' || n.kind === 'lore' || n.kind === 'journal');
    const seenPairs = new Set();
    let resCount = 0;
    for (let i = 0; i < kwCandidates.length && resCount < 24; i += 1) {
        const a = kwCandidates[i];
        const aTerms = new Set(
            [...a.keywords, ...a.tags]
                .map((k) => String(k || '').trim().toLowerCase())
                .filter((k) => k.length >= 3),
        );
        if (aTerms.size === 0) continue;
        for (let j = i + 1; j < kwCandidates.length && resCount < 24; j += 1) {
            const b = kwCandidates[j];
            if (a.pillarId === b.pillarId) continue;
            const hay = `${b.title} ${b.content} ${b.keywords.join(' ')} ${b.tags.join(' ')}`.toLowerCase();
            let hit = '';
            for (const term of aTerms) {
                if (hay.includes(term)) { hit = term; break; }
            }
            if (hit) {
                const pairKey = `${a.id}|${b.id}`;
                if (!seenPairs.has(pairKey)) {
                    seenPairs.add(pairKey);
                    edges.push({ id: `e_res_${i}_${j}`, from: a.id, to: b.id, kind: 'resonance', keyword: hit });
                    resCount += 1;
                }
            }
        }
    }

    return {
        canonicalId: cards.canonicalId,
        name: cards.name || w.name || 'Soul',
        mood,
        soulColor,
        soulAccent,
        center: {
            id: 'soul_gem',
            x: CX,
            y: CY,
            color: soulColor,
            accent: soulAccent,
            heartPage: cards.description || cards.personality || '',
        },
        pillars,
        nodes,
        edges,
        counts: {
            memories: memEntries.length,
            journal: journalEntries.length,
            lore: loreEntries.length,
        },
    };
}
