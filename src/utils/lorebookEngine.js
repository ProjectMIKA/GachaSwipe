// ✨ LIVING SOUL TYPED LOREBOOK ENGINE — Canon · NPC · Location · Episode ✨
// Pure ESM (zero DOM, zero node:*, zero host imports). Shared across GachaChat,
// VS Code Den, GachaSwipe, and GachaSwipe-Web.
// Implements SillyTavern-grade whole-word matching, secondary AND keys, per-thread
// sticky/cooldown timers, bounded 1-hop recursion, linked NPC live resolution,
// 2-tier Cast Sparks graduation, rolling NPC updates, and Episode Arc compilation.

export const LORE_CATEGORIES = Object.freeze(['canon', 'npc', 'location', 'episode']);

export const LORE_DEFAULT_TIMERS = Object.freeze({
    canon: Object.freeze({ sticky: 3, cooldown: 8 }),
    npc: Object.freeze({ sticky: 3, cooldown: 6 }),
    location: Object.freeze({ sticky: 3, cooldown: 8 }),
    episode: Object.freeze({ sticky: 3, cooldown: 12 }),
});

export const MAX_CAST_SPARKS = 12;
export const CAST_SPARK_PROMOTE_HITS = 2;
export const MAX_NPC_FACTS = 8;

function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripThinkTags(raw = '') {
    return String(raw || '')
        .replace(/<(?:think|thought|reasoning)\b[^>]*>[\s\S]*?<\/(?:think|thought|reasoning)\s*>/gi, '')
        .trim();
}

function rescueJsonObj(raw = '') {
    const cleaned = stripThinkTags(raw)
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    if (!cleaned) return null;
    try {
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* scan balanced braces below */ }
    for (let i = 0; i < cleaned.length; i += 1) {
        if (cleaned[i] !== '{') continue;
        let depth = 0;
        let inStr = false;
        let esc = false;
        for (let j = i; j < cleaned.length; j += 1) {
            const ch = cleaned[j];
            if (inStr) {
                if (esc) esc = false;
                else if (ch === '\\') esc = true;
                else if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') { inStr = true; continue; }
            if (ch === '{') depth += 1;
            else if (ch === '}') {
                depth -= 1;
                if (depth === 0) {
                    try {
                        const parsed = JSON.parse(cleaned.slice(i, j + 1));
                        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
                    } catch { /* try next */ }
                    break;
                }
            }
        }
    }
    return null;
}

function cleanShort(raw, maxLen = 180) {
    return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function cleanKeyList(raw, maxCount = 20) {
    let list = [];
    if (Array.isArray(raw)) list = raw;
    else if (typeof raw === 'string') list = raw.split(',');
    const seen = new Set();
    const out = [];
    for (const item of list) {
        const k = String(item ?? '').trim().slice(0, 64);
        if (!k) continue;
        const low = k.toLowerCase();
        if (seen.has(low)) continue;
        seen.add(low);
        out.push(k);
    }
    return out.slice(0, maxCount);
}

function makeShortId(prefix = 'lore') {
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function normalizeLoreCategory(raw) {
    const cat = String(raw || 'canon').trim().toLowerCase();
    return LORE_CATEGORIES.includes(cat) ? cat : 'canon';
}

export function normalizeNpcProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const rawFacts = Array.isArray(raw.facts) ? raw.facts : [];
    const facts = [];
    const seen = new Set();
    for (const f of rawFacts) {
        const clean = cleanShort(f, 180);
        if (!clean) continue;
        const low = clean.toLowerCase();
        if (seen.has(low)) continue;
        seen.add(low);
        facts.push(clean);
        if (facts.length >= MAX_NPC_FACTS) break;
    }
    return {
        role: cleanShort(raw.role, 100),
        relationshipToChar: cleanShort(raw.relationshipToChar, 140),
        personality: cleanShort(raw.personality, 240),
        coreAppearance: cleanShort(raw.coreAppearance, 340),
        defaultOutfit: cleanShort(raw.defaultOutfit, 220),
        currentArc: cleanShort(raw.currentArc, 200),
        facts,
        linkedCharacterId: cleanShort(raw.linkedCharacterId, 120),
    };
}

export function normalizeLocationProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
        indoor: typeof raw.indoor === 'boolean' ? raw.indoor : null,
        visualAnchors: cleanShort(raw.visualAnchors, 320),
        atmosphere: cleanShort(raw.atmosphere, 180),
        linkedMeowPlace: cleanShort(raw.linkedMeowPlace, 80),
    };
}

export function normalizeEpisodeMeta(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const cast = cleanKeyList(raw.cast, 12);
    return {
        threadId: cleanShort(raw.threadId, 120),
        date: cleanShort(raw.date, 32),
        cast,
        location: cleanShort(raw.location, 100),
    };
}

export function normalizeLoreEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const category = normalizeLoreCategory(raw.category);
    const npcProfile = category === 'npc' ? normalizeNpcProfile(raw.npcProfile || {}) : (raw.npcProfile ? normalizeNpcProfile(raw.npcProfile) : null);
    const locationProfile = category === 'location' ? normalizeLocationProfile(raw.locationProfile || {}) : (raw.locationProfile ? normalizeLocationProfile(raw.locationProfile) : null);
    const episodeMeta = category === 'episode' ? normalizeEpisodeMeta(raw.episodeMeta || {}) : (raw.episodeMeta ? normalizeEpisodeMeta(raw.episodeMeta) : null);

    let content = String(raw.content ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1200);
    if (!content && category === 'npc' && npcProfile) {
        content = [npcProfile.role, npcProfile.relationshipToChar, npcProfile.currentArc, npcProfile.facts[0] || '']
            .filter(Boolean)
            .join('. ')
            .slice(0, 1200);
    } else if (!content && category === 'location' && locationProfile) {
        content = [locationProfile.visualAnchors, locationProfile.atmosphere].filter(Boolean).join('. ').slice(0, 1200);
    }
    if (!content) return null;

    const defaults = LORE_DEFAULT_TIMERS[category] || LORE_DEFAULT_TIMERS.canon;
    const id = String(raw.id || '').trim() || makeShortId('lore');
    const name = cleanShort(raw.name || raw.comment || (cleanKeyList(raw.keys ?? raw.key, 1)[0]) || 'Lore Entry', 60);
    const priorityRaw = Number(raw.priority ?? raw.insertion_order ?? raw.order ?? (category === 'npc' ? 60 : category === 'location' ? 55 : category === 'episode' ? 40 : 50));
    const scanRaw = Number(raw.scanDepth ?? raw.scan_depth ?? 5);
    const stickyRaw = raw.sticky !== undefined && raw.sticky !== null ? Number(raw.sticky) : defaults.sticky;
    const cooldownRaw = raw.cooldown !== undefined && raw.cooldown !== null ? Number(raw.cooldown) : defaults.cooldown;

    const out = {
        id,
        category,
        name,
        keys: cleanKeyList(raw.keys ?? raw.key),
        secondaryKeys: cleanKeyList(raw.secondaryKeys ?? raw.secondary_keys, 12),
        content,
        enabled: raw.enabled !== false && raw.disable !== true,
        constant: Boolean(raw.constant),
        caseSensitive: Boolean(raw.caseSensitive ?? raw.case_sensitive),
        priority: Number.isFinite(priorityRaw) ? Math.max(0, Math.min(999, Math.round(priorityRaw))) : 50,
        scanDepth: Number.isFinite(scanRaw) ? Math.max(1, Math.min(20, Math.round(scanRaw))) : 5,
        sticky: Number.isFinite(stickyRaw) ? Math.max(0, Math.min(12, Math.round(stickyRaw))) : defaults.sticky,
        cooldown: Number.isFinite(cooldownRaw) ? Math.max(0, Math.min(50, Math.round(cooldownRaw))) : defaults.cooldown,
        allowRecursion: raw.allowRecursion !== undefined ? Boolean(raw.allowRecursion) : (category !== 'episode'),
        updatedAt: Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Math.floor(Number(raw.updatedAt)) : Date.now(),
    };
    if (npcProfile) out.npcProfile = npcProfile;
    if (locationProfile) out.locationProfile = locationProfile;
    if (episodeMeta) out.episodeMeta = episodeMeta;
    return out;
}

export function resolveLinkedNpcEntry(entry, characters = []) {
    if (!entry || entry.category !== 'npc') return entry;
    const linkId = String(entry.npcProfile?.linkedCharacterId || '').trim();
    if (!linkId || !Array.isArray(characters) || characters.length === 0) return entry;
    const linked = characters.find((c) => c && (c.id === linkId || c.canonicalId === linkId));
    if (!linked) return entry;

    const liveOutfit = Array.isArray(linked.defaultOutfits) && linked.defaultOutfits.length > 0
        ? (typeof linked.defaultOutfits[0] === 'string' ? linked.defaultOutfits[0] : String(linked.defaultOutfits[0]?.tags || linked.defaultOutfits[0]?.name || ''))
        : '';
    const prevNpc = entry.npcProfile || {};
    const mergedNpc = {
        ...prevNpc,
        coreAppearance: String(linked.coreAppearance || prevNpc.coreAppearance || '').trim(),
        defaultOutfit: String(liveOutfit || prevNpc.defaultOutfit || '').trim(),
        personality: String(linked.personality || prevNpc.personality || '').slice(0, 240).trim(),
        currentArc: String(linked.bond?.currentBeat || prevNpc.currentArc || '').trim(),
        linkedCharacterId: linked.id,
        linkedCharacterName: String(linked.name || entry.name || '').trim(),
        linkedLiveLocation: String(linked.liveLocation?.place || '').trim(),
        isLiveLinked: true,
    };
    return {
        ...entry,
        npcProfile: mergedNpc,
    };
}

export function createLoreTimerState(raw = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [id, st] of Object.entries(raw)) {
        if (!st || typeof st !== 'object') continue;
        out[id] = {
            stickyUntil: Number.isFinite(Number(st.stickyUntil)) ? Math.floor(Number(st.stickyUntil)) : 0,
            cooldownUntil: Number.isFinite(Number(st.cooldownUntil)) ? Math.floor(Number(st.cooldownUntil)) : 0,
        };
    }
    return out;
}

function keyMatchesText(key, text, caseSensitive = false) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey || !text) return false;
    const flags = caseSensitive ? '' : 'i';
    const re = new RegExp(`(?:^|[^a-zA-Z0-9_])${escapeRegExp(cleanKey)}(?:$|[^a-zA-Z0-9_])`, flags);
    return re.test(text);
}

function entryMatchesText(entry, text) {
    if (!entry || !text) return false;
    const primaries = Array.isArray(entry.keys) ? entry.keys : [];
    if (primaries.length === 0) return false;
    const primaryHit = primaries.some((k) => keyMatchesText(k, text, entry.caseSensitive));
    if (!primaryHit) return false;
    const secondaries = Array.isArray(entry.secondaryKeys) ? entry.secondaryKeys : [];
    if (secondaries.length === 0) return true;
    return secondaries.some((k) => keyMatchesText(k, text, entry.caseSensitive));
}

export function formatLoreEntryForPrompt(entry, characters = []) {
    if (!entry) return '';
    const resolved = resolveLinkedNpcEntry(entry, characters);
    const cat = normalizeLoreCategory(resolved.category);
    if (cat === 'npc') {
        const npc = resolved.npcProfile || {};
        const bits = [
            npc.role ? `Role: ${npc.role}` : '',
            npc.relationshipToChar ? `Bond: ${npc.relationshipToChar}` : '',
            npc.personality ? `Vibe: ${npc.personality}` : '',
            npc.currentArc ? `Now: ${npc.currentArc}` : '',
            npc.linkedLiveLocation ? `At: ${npc.linkedLiveLocation}` : '',
            Array.isArray(npc.facts) && npc.facts.length > 0 ? `Known: ${npc.facts.slice(0, 4).join('; ')}` : '',
        ].filter(Boolean);
        return `[NPC: ${resolved.name}${npc.isLiveLinked ? ' (LIVE)' : ''}] ${bits.length > 0 ? bits.join(' | ') : resolved.content}`;
    }
    if (cat === 'location') {
        const loc = resolved.locationProfile || {};
        const tag = loc.indoor === true ? 'indoor' : (loc.indoor === false ? 'outdoor' : '');
        const bits = [
            tag ? `(${tag})` : '',
            resolved.content,
            loc.visualAnchors ? `Visuals: ${loc.visualAnchors}` : '',
            loc.atmosphere ? `Mood: ${loc.atmosphere}` : '',
        ].filter(Boolean);
        return `[LOCATION: ${resolved.name}] ${bits.join(' ')}`;
    }
    if (cat === 'episode') {
        const ep = resolved.episodeMeta || {};
        const castPart = Array.isArray(ep.cast) && ep.cast.length > 0 ? ` (Cast: ${ep.cast.join(', ')})` : '';
        return `[EPISODE: ${resolved.name}${castPart}] ${resolved.content}`;
    }
    return `[CANON: ${resolved.name}] ${resolved.content}`;
}

export function matchLorebookEntries(rawEntries = [], recentMessages = [], {
    characters = [],
    timerState = null,
    turnIndex = 0,
    scanDepthOverride = null,
    maxEntries = 3,
    maxChars = 1100,
    enableRecursion = true,
} = {}) {
    const entries = (Array.isArray(rawEntries) ? rawEntries : [])
        .map((e) => (e && typeof e === 'object' && e.category && e.id ? e : normalizeLoreEntry(e)))
        .filter(Boolean);
    if (entries.length === 0) {
        return { matched: [], activeNpcs: [], activeLocations: [], formatted: '', nextTimerState: createLoreTimerState(timerState) };
    }

    const msgTexts = (Array.isArray(recentMessages) ? recentMessages : [])
        .map((m) => (typeof m === 'string' ? m : String(m?.text ?? m?.content ?? '')));
    const overrideRaw = Number(scanDepthOverride);
    const hasOverride = scanDepthOverride !== null && scanDepthOverride !== undefined && Number.isFinite(overrideRaw) && overrideRaw > 0;
    const overrideDepth = hasOverride ? Math.max(1, Math.min(20, Math.floor(overrideRaw))) : 0;

    const nextTimerState = createLoreTimerState(timerState);
    const curTurn = Number.isFinite(Number(turnIndex)) ? Math.floor(Number(turnIndex)) : 0;
    const hasTimer = Boolean(timerState && typeof timerState === 'object');

    const hits = [];
    const hitIds = new Set();

    for (const rawEntry of entries) {
        if (!rawEntry.enabled) continue;
        const entry = resolveLinkedNpcEntry(rawEntry, characters);
        const st = nextTimerState[entry.id] || { stickyUntil: 0, cooldownUntil: 0 };

        if (entry.constant) {
            hits.push({ entry, via: 'constant' });
            hitIds.add(entry.id);
            continue;
        }

        // Active sticky keeps the entry warm without re-mentioning its keyword.
        if (hasTimer && curTurn > 0 && st.stickyUntil > curTurn) {
            hits.push({ entry, via: 'sticky' });
            hitIds.add(entry.id);
            continue;
        }

        // Cooldown prevents repeating an entry immediately after sticky expires.
        if (hasTimer && curTurn > 0 && st.cooldownUntil > curTurn && curTurn >= st.stickyUntil) {
            continue;
        }

        const depth = hasOverride ? overrideDepth : (entry.scanDepth || 5);
        const haystack = msgTexts.slice(-depth).join('\n');
        if (entryMatchesText(entry, haystack)) {
            hits.push({ entry, via: 'keyword' });
            hitIds.add(entry.id);
            if (hasTimer) {
                const sticky = Math.max(0, Number(entry.sticky) || 0);
                const cooldown = Math.max(0, Number(entry.cooldown) || 0);
                nextTimerState[entry.id] = {
                    stickyUntil: curTurn + sticky,
                    cooldownUntil: curTurn + sticky + cooldown,
                };
            }
        }
    }

    // Bounded 1-hop recursion (never chains past depth 1, respects allowRecursion & cooldown)
    if (enableRecursion && hits.length > 0) {
        const recursionText = hits
            .filter((h) => h.entry.allowRecursion !== false)
            .map((h) => `${h.entry.name} ${h.entry.content}`)
            .join('\n');
        if (recursionText) {
            for (const rawEntry of entries) {
                if (!rawEntry.enabled || hitIds.has(rawEntry.id) || rawEntry.constant) continue;
                const st = nextTimerState[rawEntry.id] || { stickyUntil: 0, cooldownUntil: 0 };
                if (hasTimer && curTurn > 0 && st.cooldownUntil > curTurn && curTurn >= st.stickyUntil) continue;
                if (entryMatchesText(rawEntry, recursionText)) {
                    const entry = resolveLinkedNpcEntry(rawEntry, characters);
                    hits.push({ entry, via: 'recursion' });
                    hitIds.add(entry.id);
                }
            }
        }
    }

    hits.sort((a, b) => {
        const aRank = a.via === 'constant' ? 2 : (a.entry.category === 'npc' || a.entry.category === 'location' ? 1 : 0);
        const bRank = b.via === 'constant' ? 2 : (b.entry.category === 'npc' || b.entry.category === 'location' ? 1 : 0);
        if (aRank !== bRank) return bRank - aRank;
        return (b.entry.priority || 0) - (a.entry.priority || 0);
    });

    const matched = [];
    const lines = [];
    let usedChars = 0;
    const effectiveMaxEntries = Math.max(1, Math.floor(Number(maxEntries) || 3));
    const effectiveMaxChars = Math.max(120, Math.floor(Number(maxChars) || 1100));

    for (const h of hits) {
        if (matched.length >= effectiveMaxEntries) break;
        const line = formatLoreEntryForPrompt(h.entry, characters);
        if (!line) continue;
        if (matched.length > 0 && (usedChars + line.length + 1) > effectiveMaxChars) continue;
        matched.push({ ...h.entry, _matchVia: h.via });
        lines.push(line);
        usedChars += line.length + 1;
    }

    // Active NPCs / Locations for Image Director (scan recent 3 turns cleanly, even if cooldown skipped prose)
    const imageHaystack = msgTexts.slice(-3).join('\n');
    const activeNpcs = [];
    const activeLocations = [];
    for (const rawEntry of entries) {
        if (!rawEntry.enabled) continue;
        if (rawEntry.category !== 'npc' && rawEntry.category !== 'location') continue;
        const isMatchedNow = hitIds.has(rawEntry.id) || entryMatchesText(rawEntry, imageHaystack);
        if (!isMatchedNow) continue;
        const resolved = resolveLinkedNpcEntry(rawEntry, characters);
        if (resolved.category === 'npc') {
            activeNpcs.push({
                id: resolved.id,
                name: resolved.name,
                role: resolved.npcProfile?.role || '',
                coreAppearance: resolved.npcProfile?.coreAppearance || '',
                defaultOutfit: resolved.npcProfile?.defaultOutfit || '',
                linkedCharacterId: resolved.npcProfile?.linkedCharacterId || '',
            });
        } else if (resolved.category === 'location') {
            activeLocations.push({
                id: resolved.id,
                name: resolved.name,
                indoor: resolved.locationProfile?.indoor ?? null,
                visualAnchors: resolved.locationProfile?.visualAnchors || '',
                atmosphere: resolved.locationProfile?.atmosphere || '',
            });
        }
    }

    return {
        matched,
        activeNpcs: activeNpcs.slice(0, 3),
        activeLocations: activeLocations.slice(0, 2),
        formatted: lines.join('\n'),
        nextTimerState,
    };
}

// ─── Episode Arc Auto-Compiler (fires on compaction or manual Archive) ───────
export function buildEpisodeCompilePrompt({
    charName = 'Companion',
    userName = 'Master',
    recentExcerpt = '',
    locationHint = '',
    existingEpisodeNames = [],
} = {}) {
    const systemPrompt = [
        `[SIDE-CHANNEL EPISODE ARCHIVIST — invisible to ${charName}]`,
        'Summarize this completed roleplay arc like ONE anime episode card for a SillyTavern Lorebook.',
        'If the excerpt is just mundane small talk or greetings with no real story arc, outing, conflict, or memorable beat, return {"should_create":false}.',
        'Use distinctive primary keys (2-5) and optional secondary AND keys so common words never trigger accidentally.',
        'Reply STRICTLY with valid JSON only (no markdown fences):',
        '{"should_create":true|false,"name":"Short Episode Title","keys":["distinctive phrase 1","key2"],"secondaryKeys":["optional and-key"],"content":"3-5 concise sentences capturing what happened, turning point, and outcome.","location":"Primary venue or empty","cast":["Name1","Name2"]}',
    ].join('\n');
    const prompt = [
        `CHARACTER: ${charName}`,
        `USER: ${userName}`,
        locationHint ? `LOCATION: ${cleanShort(locationHint, 80)}` : '',
        existingEpisodeNames.length > 0 ? `EXISTING EPISODES (do not duplicate): ${existingEpisodeNames.slice(0, 20).join(', ')}` : '',
        `ARC EXCERPT:\n${String(recentExcerpt || '').slice(-4200)}`,
    ].filter(Boolean).join('\n\n');
    return { systemPrompt, prompt };
}

export function parseEpisodeCompileResponse(raw) {
    const obj = rescueJsonObj(raw);
    if (!obj) return null;
    if (obj.should_create !== true) {
        return { shouldCreate: false, name: '', keys: [], secondaryKeys: [], content: '', location: '', cast: [] };
    }
    const name = cleanShort(obj.name, 60);
    const content = cleanShort(obj.content, 720);
    const keys = cleanKeyList(obj.keys, 6);
    if (name.length < 3 || content.length < 24 || keys.length === 0) return null;
    return {
        shouldCreate: true,
        name,
        keys,
        secondaryKeys: cleanKeyList(obj.secondaryKeys ?? obj.secondary_keys, 6),
        content,
        location: cleanShort(obj.location, 80),
        cast: cleanKeyList(obj.cast, 10),
    };
}

// ─── Recurring Side-Character (Cast Sparks) & Location Auto-Capture ──────────
export function buildCastAndLocationPrompt({
    charName = 'Companion',
    userName = 'Master',
    recentExcerpt = '',
    existingNpcNames = [],
    existingLocationNames = [],
} = {}) {
    const systemPrompt = [
        `[SIDE-CHANNEL CAST & SET EXTRACTOR — invisible to ${charName}]`,
        `Inspect the excerpt for (1) recurring named side characters (NOT ${charName} or ${userName}, NOT unnamed passersby) and (2) memorable recurring locations worth saving for visual continuity.`,
        'Extract only concrete details actually stated or clearly established. Return empty arrays if none qualify.',
        'For any NPC, include concise lowercase Danbooru-style coreAppearance tags ONLY if described.',
        'Reply STRICTLY with valid JSON only (no markdown fences):',
        '{"npcs":[{"name":"Name","role":"short role","relationshipToChar":"bond to main char","personality":"short vibe","coreAppearance":"comma tags or empty","defaultOutfit":"comma tags or empty","currentArc":"current goal/state","newFact":"one new canon fact or empty"}],"locations":[{"name":"Place Name","indoor":true|false|null,"visualAnchors":"comma visual props/architecture","atmosphere":"mood/lighting tags"}]}',
    ].join('\n');
    const prompt = [
        `MAIN CHARACTER: ${charName} | USER: ${userName}`,
        existingNpcNames.length > 0 ? `KNOWN NPCs: ${existingNpcNames.slice(0, 20).join(', ')}` : '',
        existingLocationNames.length > 0 ? `KNOWN LOCATIONS: ${existingLocationNames.slice(0, 20).join(', ')}` : '',
        `EXCERPT:\n${String(recentExcerpt || '').slice(-3200)}`,
    ].filter(Boolean).join('\n\n');
    return { systemPrompt, prompt };
}

export function parseCastAndLocationResponse(raw) {
    const obj = rescueJsonObj(raw);
    if (!obj) return null;
    const rawNpcs = Array.isArray(obj.npcs) ? obj.npcs : [];
    const rawLocs = Array.isArray(obj.locations) ? obj.locations : [];
    const npcs = [];
    for (const n of rawNpcs.slice(0, 4)) {
        if (!n || typeof n !== 'object') continue;
        const name = cleanShort(n.name, 48);
        if (name.length < 2) continue;
        npcs.push({
            name,
            role: cleanShort(n.role, 100),
            relationshipToChar: cleanShort(n.relationshipToChar, 140),
            personality: cleanShort(n.personality, 200),
            coreAppearance: cleanShort(n.coreAppearance, 300),
            defaultOutfit: cleanShort(n.defaultOutfit, 200),
            currentArc: cleanShort(n.currentArc, 180),
            newFact: cleanShort(n.newFact, 160),
        });
    }
    const locations = [];
    for (const l of rawLocs.slice(0, 3)) {
        if (!l || typeof l !== 'object') continue;
        const name = cleanShort(l.name, 60);
        const visualAnchors = cleanShort(l.visualAnchors, 280);
        if (name.length < 2 || visualAnchors.length < 4) continue;
        locations.push({
            name,
            indoor: typeof l.indoor === 'boolean' ? l.indoor : null,
            visualAnchors,
            atmosphere: cleanShort(l.atmosphere, 160),
        });
    }
    return { npcs, locations };
}

export function mergeCastSpark(sparks = [], candidate, {
    nowMs = Date.now(),
    maxSparks = MAX_CAST_SPARKS,
    promoteHits = CAST_SPARK_PROMOTE_HITS,
} = {}) {
    const list = (Array.isArray(sparks) ? sparks : [])
        .filter((s) => s && typeof s === 'object' && String(s.name || '').trim())
        .map((s) => ({ ...s }));
    const name = cleanShort(candidate?.name, 48);
    if (name.length < 2) return { sparks: list, promoted: null };
    const low = name.toLowerCase();
    const idx = list.findIndex((s) => String(s.name || '').trim().toLowerCase() === low);

    if (idx >= 0) {
        const prev = list[idx];
        const hits = (Number(prev.hits) || 1) + 1;
        const merged = {
            ...prev,
            role: cleanShort(candidate.role || prev.role, 100),
            relationshipToChar: cleanShort(candidate.relationshipToChar || prev.relationshipToChar, 140),
            personality: cleanShort(candidate.personality || prev.personality, 200),
            coreAppearance: cleanShort(prev.coreAppearance || candidate.coreAppearance, 300),
            defaultOutfit: cleanShort(prev.defaultOutfit || candidate.defaultOutfit, 200),
            currentArc: cleanShort(candidate.currentArc || prev.currentArc, 180),
            facts: Array.from(new Set([...(Array.isArray(prev.facts) ? prev.facts : []), ...(candidate.newFact ? [candidate.newFact] : [])])).slice(0, MAX_NPC_FACTS),
            hits,
            lastSeenAt: nowMs,
        };
        if (hits >= promoteHits) {
            list.splice(idx, 1);
            const promotedEntry = normalizeLoreEntry({
                id: makeShortId('npc'),
                category: 'npc',
                name: merged.name,
                keys: [merged.name.toLowerCase()],
                content: [merged.role, merged.relationshipToChar, merged.currentArc].filter(Boolean).join('. ') || `Recurring side character: ${merged.name}.`,
                npcProfile: {
                    role: merged.role,
                    relationshipToChar: merged.relationshipToChar,
                    personality: merged.personality,
                    coreAppearance: merged.coreAppearance,
                    defaultOutfit: merged.defaultOutfit,
                    currentArc: merged.currentArc,
                    facts: merged.facts,
                    linkedCharacterId: '',
                },
                updatedAt: nowMs,
            });
            return { sparks: list, promoted: promotedEntry };
        }
        list[idx] = merged;
        return { sparks: list, promoted: null };
    }

    list.push({
        id: makeShortId('spark'),
        name,
        role: cleanShort(candidate.role, 100),
        relationshipToChar: cleanShort(candidate.relationshipToChar, 140),
        personality: cleanShort(candidate.personality, 200),
        coreAppearance: cleanShort(candidate.coreAppearance, 300),
        defaultOutfit: cleanShort(candidate.defaultOutfit, 200),
        currentArc: cleanShort(candidate.currentArc, 180),
        facts: candidate.newFact ? [cleanShort(candidate.newFact, 160)] : [],
        hits: 1,
        firstSeenAt: nowMs,
        lastSeenAt: nowMs,
    });
    list.sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0));
    return { sparks: list.slice(0, Math.max(1, maxSparks)), promoted: null };
}

export function mergeRollingNpcProfile(existingEntry, update, nowMs = Date.now()) {
    const base = normalizeLoreEntry(existingEntry);
    if (!base) return null;
    const prev = base.npcProfile || normalizeNpcProfile({});
    const nextFacts = Array.from(new Set([
        ...(Array.isArray(prev.facts) ? prev.facts : []),
        ...(update?.newFact ? [cleanShort(update.newFact, 180)] : []),
        ...(Array.isArray(update?.facts) ? update.facts.map((f) => cleanShort(f, 180)) : []),
    ].filter(Boolean))).slice(-MAX_NPC_FACTS);

    // Core appearance & default outfit are LOCKED once set unless explicitly edited by user.
    const nextNpc = {
        ...prev,
        role: cleanShort(update?.role || prev.role, 100),
        relationshipToChar: cleanShort(update?.relationshipToChar || prev.relationshipToChar, 140),
        personality: cleanShort(update?.personality || prev.personality, 240),
        coreAppearance: cleanShort(prev.coreAppearance || update?.coreAppearance, 340),
        defaultOutfit: cleanShort(prev.defaultOutfit || update?.defaultOutfit, 220),
        currentArc: cleanShort(update?.currentArc || prev.currentArc, 200),
        facts: nextFacts,
        linkedCharacterId: prev.linkedCharacterId || '',
    };
    const nextContent = [nextNpc.role, nextNpc.relationshipToChar, nextNpc.currentArc].filter(Boolean).join('. ') || base.content;
    return {
        ...base,
        category: 'npc',
        content: nextContent.slice(0, 1200),
        npcProfile: nextNpc,
        updatedAt: nowMs,
    };
}
