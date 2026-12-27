// ✨ MIKA'S ACE-STEP WIRE LAYER v2 ✨
// Pure payload builders for the Layla SDK Ace-Step surface (SDK/sdk-api.md § Raw Ace-Step passes).
// v2 doctrine (2026-12-26, evidence-based):
// - SAMPLER IS PINNED: solver 'euler' ALWAYS + tier-mapped steps. Evidence: ACE-Step issue #301
//   (wrong scheduler/step combo = "9/10 tries full static"), #88 (HF demo reference config =
//   euler + 60 steps + guidance 15). Bundle defaults are UNTRUSTED — never leave them to chance.
// - CAPTION IS PASS-THROUGH: the app's curated tag string is sacred (measured round-1: original
//   tagging nailed vocal casting; #11: the vocabulary is Qwen2.5-Omni long-tail, no fixed list).
//   Conflict scrub is DETECT-ONLY — hostile pairs are reported via lm_negative_prompt, never
//   silently removed from the caption the user curated.
// No React, no window — node:test importable. Fail-closed: bad input → field ABSENT → model
// default wins (never a guessed value).

export const QUALITY_TIERS = ['turbo', 'balanced', 'max'];

// DiT sampling tiers. solver is pinned on EVERY tier — the scheduler is the documented
// static/gibberish culprit and must never ride a bundle default.
export const mapQualityTier = (tier) => {
    switch (tier) {
        case 'turbo': return { solver: 'euler', inference_steps: 8 };
        case 'max': return { solver: 'euler', inference_steps: 60, guidance_scale: 15 };
        default: return { solver: 'euler', inference_steps: 27 };
    }
};

// Curated hostile tag pairs. Only pairs that genuinely fight musically — NOT genre blends
// that are legitimate (ambient techno, lo-fi metal are real genres and stay untouched).
const TAG_CONFLICTS = [
    { when: 'ambient', not: ['hardstyle', 'dubstep', 'screamo'] },
    { when: 'lo-fi', not: ['metal', 'hardstyle', 'screamo', 'hardcore'] },
    { when: 'acoustic', not: ['hardstyle', 'dubstep', 'screamo'] },
    { when: 'ballad', not: ['hardstyle', 'dubstep', 'aggressive'] },
    { when: 'ethereal', not: ['aggressive', 'distorted', 'screamo'] },
    { when: 'smooth jazz', not: ['screamo', 'hardcore', 'distorted'] },
];

const isConflicting = (a, b) => TAG_CONFLICTS.some(({ when, not }) => {
    const al = a.toLowerCase();
    const bl = b.toLowerCase();
    return (al.includes(when) && not.some((n) => bl.includes(n))) ||
        (bl.includes(when) && not.some((n) => al.includes(n)));
});

// ✨ DETECT-ONLY conflict scan: reports later tags that fight an earlier tag. The caption
// itself is NEVER mutated — the app's curated tags go to the wire verbatim.
export const scanAceConflicts = (caption) => {
    const tokens = String(caption || '').split(',').map((t) => t.trim()).filter(Boolean);
    const conflicts = [];
    for (let i = 1; i < tokens.length; i++) {
        if (tokens.slice(0, i).some((kept) => isConflicting(kept, tokens[i]))) {
            conflicts.push(tokens[i]);
        }
    }
    return conflicts;
};

// Caption assembly: optional natural-language description (Qwen2.5-Omni canonical format,
// #11) prepended to the app's curated tags. Nothing else is touched.
export const buildAceCaption = (caption, description = '') => {
    const full = [String(description || '').trim(), String(caption || '').trim()]
        .filter(Boolean)
        .join(', ');
    return { caption: full, conflicts: scanAceConflicts(full) };
};

// Musical metadata fields — the structured conditioning channel.
export const buildAceMeta = (metaArg = {}) => {
    const { bpm, keyscale, timesignature, vocalLanguage } = metaArg || {};
    const meta = {};
    const bpmNum = parseInt(bpm, 10);
    if (!Number.isNaN(bpmNum) && bpmNum >= 30 && bpmNum <= 300) meta.bpm = bpmNum;

    const key = String(keyscale || '').trim();
    const keyMatch = key.match(/^([A-G])([#b]?)(m|maj|min)?$/i);
    if (keyMatch) {
        const accidental = keyMatch[2] === 'b' ? 'b' : (keyMatch[2] || '');
        const minor = /^(m|min)$/i.test(keyMatch[3] || '') ? 'm' : '';
        meta.keyscale = `${keyMatch[1].toUpperCase()}${accidental}${minor}`;
    }

    const ts = String(timesignature || '').trim();
    if (/^\d{1,2}\/\d{1,2}$/.test(ts)) meta.timesignature = ts;

    const lang = String(vocalLanguage || '').trim().toLowerCase();
    if (/^[a-z]{2,3}(-[a-z]{2})?$/.test(lang)) meta.vocal_language = lang;

    return meta;
};

// The canonical lm() payload. Everything optional upstream; nothing guessed.
export const buildAceLmPayload = (opts = {}) => {
    const {
        caption,
        description,
        lyrics,
        duration,
        seed,
        outputFormat = 'wav16',
        qualityTier,
        meta,
        multiTake = false,
        reference = null,
    } = opts;

    const { caption: fullCaption, conflicts } = buildAceCaption(caption, description);

    const payload = {
        caption: fullCaption,
        lyrics: lyrics || undefined,
        duration: Math.max(10, Math.min(240, parseInt(duration, 10) || 60)),
        lm_batch_size: multiTake ? 3 : 1,
        seed: Number.isFinite(seed) ? seed : -1,
        output_format: outputFormat,
        ...buildAceMeta(meta),
        ...mapQualityTier(qualityTier),
        use_cot_caption: true,
    };
    if (conflicts.length > 0) payload.lm_negative_prompt = conflicts.join(', ');
    if (reference && reference.audio_ref) {
        payload.audio_ref = reference.audio_ref;
        if (reference.conditioning_strength !== undefined) {
            payload.conditioning_strength = reference.conditioning_strength;
        }
    }
    return payload;
};

// ✨ Continuation DNA weld: the previous block's audio_codes ARE its musical skeleton.
export const mergeContinuationTake = (continuationRequest, take) => {
    if (!take) return take;
    const codes = continuationRequest && continuationRequest.audio_codes;
    if (!codes || typeof codes !== 'string' || codes.length === 0) return take;

    const merged = { ...take, audio_codes: codes };
    ['keyscale', 'timesignature', 'vocal_language'].forEach((field) => {
        if (merged[field] === undefined && continuationRequest[field] !== undefined) {
            merged[field] = continuationRequest[field];
        }
    });
    if (merged.bpm === undefined && Number(continuationRequest.bpm) > 0) {
        merged.bpm = Number(continuationRequest.bpm);
    }
    return merged;
};

// Fail-closed synth result unwrap: string OR AceStepSynthResult (+ .data nesting).
export const unwrapAceAudio = (result) => {
    const raw = typeof result === 'string'
        ? result
        : (result && (result.audio_data_base64 || (result.data && result.data.audio_data_base64))) || '';
    if (typeof raw !== 'string' || raw.length < 100) return null;
    return raw.includes(',') ? raw.split(',')[1] : raw;
};

// Lyric text hygiene for the wire: strip markdown fences, collapse section gaps.
export const normalizeAceLyrics = (text) => {
    const lyrics = String(text || '').replace(/`{3}/g, '').replace(/\n{3,}/g, '\n\n').trim();
    const sectionCount = (lyrics.match(/\[[^\]]+\]/g) || []).length;
    return { lyrics, sectionCount };
};

// Split an understand()/reference caption back into deduped tags for the builder UI.
export const captionToTags = (caption) => {
    const seen = new Set();
    return String(caption || '')
        .split(',')
        .map((t) => t.trim())
        .filter((t) => {
            if (!t) return false;
            const key = t.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
};
