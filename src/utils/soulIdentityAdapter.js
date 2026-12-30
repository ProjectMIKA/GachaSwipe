// ✨ DETERMINISTIC SOUL IDENTITY CARD EXTRACTOR — Zero-LLM, Lossless 4-App Bridge ✨
// Converts any GachaSwipe `waifu` profile into structured Soul Gem Identity & Heart cards
// (and back again!) with ZERO LLM calls and ZERO extra prompt bloat.

function clean(v) {
    return String(v ?? '').trim();
}

function splitTags(raw) {
    if (Array.isArray(raw)) return raw.map((t) => clean(t)).filter(Boolean);
    return clean(raw).split(',').map((t) => t.trim()).filter(Boolean);
}

export function computeCanonicalCharacterId(char = {}) {
    if (char.canonicalId && String(char.canonicalId).trim()) return String(char.canonicalId).trim();
    if (char.id === 'mika' || char.builtin) return 'mika';
    const raw = String(char.name || char.id || 'companion')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || 'companion';
    return `soul_${raw}`;
}

/**
 * Deterministic zero-token extraction from a GachaSwipe waifu OR GachaChat/Den character
 * into structured Soul Gem Identity & Heart cards.
 */
export function extractSoulIdentityCards(source = {}) {
    const s = source && typeof source === 'object' ? source : {};
    const name = clean(s.name || 'Companion');
    const subtitle = clean(s.subtitle || s.tagline || '');
    const tags = splitTags(s.tags);
    const coreAppearance = clean(s.coreAppearance || s.core_appearance || s.appearance || '');
    const defaultOutfits = Array.isArray(s.defaultOutfits)
        ? s.defaultOutfits.map(clean).filter(Boolean)
        : (s.outfit ? [clean(s.outfit)] : []);
    const description = clean(s.description || s.bio || '');
    const personality = clean(s.personality || '');
    const scenario = clean(s.scenario || '');
    const firstMes = clean(s.first_mes || s.firstMessage || s.greeting || '');
    const altGreetings = Array.isArray(s.alternate_greetings)
        ? s.alternate_greetings.map(clean).filter(Boolean)
        : [];
    const systemPrompt = clean(s.system_prompt || s.systemPrompt || '');
    const postHistory = clean(s.post_history_instructions || s.postHistoryInstructions || '');

    const identityCards = [
        {
            id: 'id_core',
            title: 'CORE IDENTITY',
            content: [
                `Name: ${name}`,
                s.age ? `Age: ${s.age}` : '',
                s.gender ? `Gender: ${s.gender}` : '',
                subtitle ? `Tagline: ${subtitle}` : '',
                tags.length > 0 ? `Tags: ${tags.join(', ')}` : '',
            ].filter(Boolean).join('\n'),
        },
        ...(coreAppearance ? [{
            id: 'id_appearance',
            title: 'APPEARANCE DNA',
            content: coreAppearance,
        }] : []),
        ...(defaultOutfits.length > 0 ? [{
            id: 'id_wardrobe',
            title: 'SIGNATURE OUTFITS',
            content: defaultOutfits.join('\n'),
        }] : []),
        ...(personality ? [{
            id: 'id_personality',
            title: 'PERSONALITY & VOICE',
            content: personality,
        }] : []),
    ];

    const heartCards = [
        ...(description ? [{ id: 'heart_bio', title: 'BACKSTORY & BIO', content: description }] : []),
        ...(scenario ? [{ id: 'heart_scenario', title: 'SCENE / PREMISE', content: scenario }] : []),
        ...(firstMes ? [{ id: 'heart_greeting', title: 'OPENING GREETING', content: firstMes }] : []),
        ...altGreetings.map((g, idx) => ({
            id: `heart_alt_${idx + 1}`,
            title: `ALT GREETING #${idx + 1}`,
            content: g,
        })),
        ...(systemPrompt ? [{ id: 'heart_sys', title: 'SYSTEM DIRECTIVE', content: systemPrompt }] : []),
        ...(postHistory ? [{ id: 'heart_post', title: 'POST-HISTORY NOTE', content: postHistory }] : []),
    ];

    return {
        canonicalId: computeCanonicalCharacterId(s),
        name,
        subtitle,
        age: s.age || '',
        gender: s.gender || '',
        tags,
        coreAppearance,
        defaultOutfits,
        description,
        personality,
        scenario,
        first_mes: firstMes,
        alternate_greetings: altGreetings,
        system_prompt: systemPrompt,
        post_history_instructions: postHistory,
        identityCards,
        heartCards,
    };
}

/**
 * Lossless merge of extracted Soul Identity cards back into a GachaSwipe waifu record
 * without touching any gamification fields (sparks, sync, vip, paws, tapes, etc.).
 */
export function applySoulIdentityToWaifu(waifu = {}, identity = {}) {
    const base = waifu && typeof waifu === 'object' ? { ...waifu } : {};
    const idn = identity && typeof identity === 'object' ? identity : {};
    if (idn.name) base.name = clean(idn.name);
    if (idn.subtitle !== undefined) base.tagline = clean(idn.subtitle);
    if (idn.age !== undefined && idn.age !== '') base.age = idn.age;
    if (idn.gender !== undefined && idn.gender !== '') base.gender = idn.gender;
    if (Array.isArray(idn.tags) && idn.tags.length > 0) base.tags = [...idn.tags];
    if (idn.coreAppearance) base.core_appearance = clean(idn.coreAppearance);
    if (Array.isArray(idn.defaultOutfits) && idn.defaultOutfits.length > 0) {
        base.defaultOutfits = [...idn.defaultOutfits];
    }
    if (idn.description !== undefined) base.description = clean(idn.description);
    if (idn.personality !== undefined) base.personality = clean(idn.personality);
    if (idn.scenario !== undefined) base.scenario = clean(idn.scenario);
    if (idn.first_mes !== undefined) base.first_mes = clean(idn.first_mes);
    if (Array.isArray(idn.alternate_greetings)) base.alternate_greetings = [...idn.alternate_greetings];
    if (idn.system_prompt !== undefined) base.system_prompt = clean(idn.system_prompt);
    if (idn.post_history_instructions !== undefined) base.post_history_instructions = clean(idn.post_history_instructions);
    if (idn.canonicalId) base.canonicalId = idn.canonicalId;
    return base;
}
