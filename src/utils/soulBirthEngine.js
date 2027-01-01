// ✨ SOUL BIRTH ENGINE — Awaken a Recurring NPC Into a Linked Character Card ✨
// Pure ESM (zero DOM, zero node:*, zero host imports).
// Flow: Portrait Studio (with unlimited retakes) → LLM Soul Forging → Bidirectional Lore Link.

import { normalizeLoreEntry } from './lorebookEngine.js';

const SOUL_GEM_PALETTES = Object.freeze([
    { id: 'emerald', label: 'Emerald', color: '#00FF41', accent: '#FFD54F' },
    { id: 'cyan', label: 'Neon Cyan', color: '#00E5FF', accent: '#FF6EC7' },
    { id: 'pink', label: 'Sakura', color: '#FF4FD8', accent: '#FFD54F' },
    { id: 'amber', label: 'Amber', color: '#FFB000', accent: '#FF6A00' },
    { id: 'violet', label: 'Amethyst', color: '#B533FF', accent: '#00E5FF' },
    { id: 'ice', label: 'Glacier', color: '#38BDF8', accent: '#818CF8' },
]);

const MOOD_KEYS = Object.freeze([
    'CALM', 'WARM', 'COZY', 'PLAYFUL', 'MISCHIEVOUS', 'CURIOUS',
    'FLUSTERED', 'HEATED', 'TENSE', 'SOFT', 'TIRED', 'FOCUSED',
]);

function rescueJsonObject(raw) {
    const cleaned = String(raw ?? '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first === -1 || last <= first) return null;
    try {
        const obj = JSON.parse(cleaned.slice(first, last + 1));
        return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
    } catch {
        return null;
    }
}

function sanitizeCoreAppearanceTags(raw = '') {
    return Array.from(new Set(
        String(raw ?? '')
            .split(',')
            .map((t) => t.replace(/[()[\]]/g, '').replace(/:[0-9.]+/g, '').trim().toLowerCase())
            .filter((t) => t.length >= 2),
    )).slice(0, 28).join(', ');
}

export const SOUL_BIRTH_PHASES = Object.freeze([
    { id: 'portrait', label: 'PORTRAIT STUDIO' },
    { id: 'awakening', label: 'AWAKENING NEURAL CORE' },
    { id: 'forging', label: 'FORGING PERSONA & VOICE' },
    { id: 'linking', label: 'BRAIDING BIDIRECTIONAL LORE' },
    { id: 'born', label: 'SOUL AWAKENED' },
]);

function cleanShort(raw, maxLen = 200) {
    return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function resolvePalette(raw = '') {
    const key = String(raw || '').trim().toLowerCase().replace(/[^a-z]/g, '');
    if (!key) return SOUL_GEM_PALETTES[1] || SOUL_GEM_PALETTES[0];
    return SOUL_GEM_PALETTES.find(
        (p) => p.id.toLowerCase() === key || p.label.toLowerCase().replace(/[^a-z]/g, '') === key,
    ) || SOUL_GEM_PALETTES[1] || SOUL_GEM_PALETTES[0];
}

function resolveMood(raw = '') {
    const key = String(raw || '').trim().toUpperCase().replace(/[^A-Z_]/g, '');
    if (key && MOOD_KEYS.includes(key)) return key;
    return 'CURIOUS';
}

export function buildNpcPortraitPrompt(npcEntry, { styleHint = 'masterpiece, best quality, anime style, ultra-detailed' } = {}) {
    const npc = npcEntry?.npcProfile || {};
    const name = cleanShort(npcEntry?.name || 'character', 48);
    const appearance = String(npc.coreAppearance || '').trim();
    const outfit = String(npc.defaultOutfit || '').trim();
    const vibe = String(npc.personality || npc.role || '').trim();
    const parts = [
        styleHint,
        'solo',
        'upper body portrait, looking at viewer, expressive eyes, detailed lighting, soft depth of field, clean atmospheric background',
        appearance || name,
        outfit ? `wearing ${outfit}` : '',
        vibe ? `expression matching: ${vibe.slice(0, 80)}` : '',
    ].filter(Boolean);
    return parts.join(', ');
}

export function buildSoulBirthPrompt({
    npcEntry,
    originCharacter,
    userName = 'Master',
    recentContext = '',
} = {}) {
    const npcName = cleanShort(npcEntry?.name || 'Companion', 60);
    const npc = npcEntry?.npcProfile || {};
    const originName = cleanShort(originCharacter?.name || 'their companion', 60);
    const paletteIds = SOUL_GEM_PALETTES.map((p) => p.id).join(' | ');
    const moodIds = MOOD_KEYS.slice(0, 12).join(' | ');

    const systemPrompt = [
        '[SOUL BIRTH CEREMONY — Forge a full standalone Character Card from a recurring side character]',
        `You are awakening "${npcName}" (who emerged inside ${originName}'s story) into their own living Character Card.`,
        `Honor every established fact, personality cue, appearance tag, and relationship with ${originName} and ${userName}.`,
        'Do NOT contradict established canon. Expand naturally into a vivid, playable voice with an engaging first message.',
        'Reply STRICTLY with valid JSON only (no markdown fences):',
        `{"subtitle":"short 3-6 word tagline","description":"2-4 rich sentences describing who ${npcName} is","personality":"concise trait & voice guide","scenario":"natural opening scene for 1-on-1 chat with ${userName}","first_mes":"in-character opening greeting with *actions* and dialogue","system_prompt":"optional crisp voice rules","coreAppearance":"comma-separated lowercase Danbooru identity lock tags","defaultOutfits":["outfit 1 tags","outfit 2 tags"],"soulPalette":"${paletteIds}","mood":"${moodIds}","bond":{"dynamic":"initial dynamic with ${userName}","trustTone":"trust tone","nicknames":"","sharedRituals":"","currentBeat":"starting story beat"},"originRelationshipSummary":"1-2 sentences summarizing their bond with ${originName}"}`,
    ].join('\n');

    const prompt = [
        `NEW SOUL NAME: ${npcName}`,
        `ORIGIN CHARACTER: ${originName}`,
        `USER: ${userName}`,
        npc.role ? `ROLE: ${npc.role}` : '',
        npc.relationshipToChar ? `RELATIONSHIP TO ${originName}: ${npc.relationshipToChar}` : '',
        npc.personality ? `ESTABLISHED PERSONALITY: ${npc.personality}` : '',
        npc.coreAppearance ? `LOCKED CORE APPEARANCE: ${npc.coreAppearance}` : '',
        npc.defaultOutfit ? `ESTABLISHED OUTFIT: ${npc.defaultOutfit}` : '',
        npc.currentArc ? `CURRENT STORY ARC: ${npc.currentArc}` : '',
        Array.isArray(npc.facts) && npc.facts.length > 0 ? `ESTABLISHED FACTS:\n${npc.facts.map((f) => `- ${f}`).join('\n')}` : '',
        npcEntry?.content ? `LORE SUMMARY: ${npcEntry.content}` : '',
        recentContext ? `RECENT SHARED STORY EXCERPT:\n${String(recentContext).slice(-2200)}` : '',
    ].filter(Boolean).join('\n\n');

    return { systemPrompt, prompt };
}

export function buildFallbackSoulBirthCard({ npcEntry, originCharacter } = {}) {
    const npcName = cleanShort(npcEntry?.name || 'New Companion', 60);
    const npc = npcEntry?.npcProfile || {};
    const originName = cleanShort(originCharacter?.name || 'their friend', 60);
    const palette = resolvePalette('cyan');
    const coreAppearance = sanitizeCoreAppearanceTags(npc.coreAppearance || '') || cleanShort(npc.coreAppearance, 340);
    const outfits = npc.defaultOutfit ? [cleanShort(npc.defaultOutfit, 220)] : [];
    const relSummary = npc.relationshipToChar || `Connected to ${originName}'s story.`;
    return {
        name: npcName,
        subtitle: cleanShort(npc.role || `From ${originName}'s story`, 80),
        description: cleanShort(npcEntry?.content || `${npcName} (${npc.role || 'recurring companion'}). ${relSummary}`, 1200),
        personality: cleanShort(npc.personality || 'Expressive, observant, and deeply aware of shared history.', 800),
        scenario: cleanShort(npc.currentArc || `Hanging out after crossing paths through ${originName}.`, 600),
        first_mes: `*glances over with a knowing smile* So we finally get to talk one-on-one, huh? ${originName} told me a bit about you.`,
        system_prompt: `You are ${npcName}. Stay true to your history with ${originName}: ${relSummary}`,
        coreAppearance,
        defaultOutfits: outfits,
        soulColor: palette.color,
        soulAccent: palette.accent,
        mood: 'CURIOUS',
        growthTraits: [],
        bond: {
            dynamic: `Met through ${originName}`,
            trustTone: 'Warm & curious',
            nicknames: '',
            sharedRituals: '',
            currentBeat: cleanShort(npc.currentArc, 140),
        },
        originRelationshipSummary: relSummary,
    };
}

export function parseSoulBirthResponse(raw, { npcEntry, originCharacter } = {}) {
    const obj = rescueJsonObject(raw);
    if (!obj) return null;
    const base = buildFallbackSoulBirthCard({ npcEntry, originCharacter });
    const palette = resolvePalette(obj.soulPalette || obj.soulColor || '');
    const parsedAppearance = sanitizeCoreAppearanceTags(obj.coreAppearance || '');
    const lockedAppearance = base.coreAppearance || parsedAppearance;
    const rawOutfits = Array.isArray(obj.defaultOutfits) ? obj.defaultOutfits : [];
    const outfits = rawOutfits
        .map((o) => (typeof o === 'string' ? cleanShort(o, 220) : cleanShort(o?.tags || o?.name || '', 220)))
        .filter(Boolean)
        .slice(0, 6);
    const bondSrc = obj.bond && typeof obj.bond === 'object' ? obj.bond : {};

    return {
        ...base,
        subtitle: cleanShort(obj.subtitle || base.subtitle, 80),
        description: cleanShort(obj.description || base.description, 1600),
        personality: cleanShort(obj.personality || base.personality, 1200),
        scenario: cleanShort(obj.scenario || base.scenario, 800),
        first_mes: String(obj.first_mes || base.first_mes).trim().slice(0, 1200),
        system_prompt: String(obj.system_prompt || base.system_prompt).trim().slice(0, 1200),
        coreAppearance: lockedAppearance,
        defaultOutfits: outfits.length > 0 ? outfits : base.defaultOutfits,
        soulColor: palette.color,
        soulAccent: palette.accent,
        mood: resolveMood(obj.mood),
        bond: {
            dynamic: cleanShort(bondSrc.dynamic || base.bond.dynamic, 140),
            trustTone: cleanShort(bondSrc.trustTone || base.bond.trustTone, 120),
            nicknames: cleanShort(bondSrc.nicknames || '', 120),
            sharedRituals: cleanShort(bondSrc.sharedRituals || '', 160),
            currentBeat: cleanShort(bondSrc.currentBeat || base.bond.currentBeat, 160),
        },
        originRelationshipSummary: cleanShort(obj.originRelationshipSummary || base.originRelationshipSummary, 320),
    };
}

export function buildReciprocalOriginNpcLore({
    originCharacter,
    originRelationshipSummary = '',
} = {}) {
    if (!originCharacter?.id || !originCharacter?.name) return null;
    const originName = cleanShort(originCharacter.name, 60);
    const firstOutfit = Array.isArray(originCharacter.defaultOutfits) && originCharacter.defaultOutfits.length > 0
        ? (typeof originCharacter.defaultOutfits[0] === 'string'
            ? originCharacter.defaultOutfits[0]
            : String(originCharacter.defaultOutfits[0]?.tags || originCharacter.defaultOutfits[0]?.name || ''))
        : '';
    return normalizeLoreEntry({
        category: 'npc',
        name: originName,
        keys: [originName.toLowerCase()],
        content: cleanShort(originRelationshipSummary || `${originName} is a key companion linked to this story.`, 400),
        priority: 65,
        scanDepth: 5,
        sticky: 3,
        cooldown: 6,
        npcProfile: {
            role: cleanShort(originCharacter.subtitle || 'Linked Companion', 100),
            relationshipToChar: cleanShort(originRelationshipSummary || 'Shared origin story', 140),
            personality: cleanShort(originCharacter.personality || '', 240),
            coreAppearance: cleanShort(originCharacter.coreAppearance || '', 340),
            defaultOutfit: cleanShort(firstOutfit, 220),
            currentArc: '',
            facts: [],
            linkedCharacterId: originCharacter.id,
        },
    });
}
