// ✨ GACHASWIPE SOUL GROWTH ENGINE — conservative milestone evaluator (pure ESM) ✨
// Strictly OOB & opt-in on local phone LLMs so zero extra prompt bloat hits chat turns.
// Judge-first 1-5 rating gate + 12-slot Dim Echoes buffer (ported from VS Code Den).

export const SOUL_GROWTH_CADENCE = 10;
export const SOUL_GROWTH_COOLDOWN_TURNS = 4;
export const SOUL_INK_THRESHOLD = 4;
export const DIM_ECHO_PROMOTION_HITS = 2;
export const MAX_DIM_ECHOES = 12;

export const MILESTONE_CUE_RE = /\b(?:promise(?:\s+me)?|never\s+forget|from\s+now\s+on|officially?|new\s+rule|protocol|inside\s+joke|call\s+me|love\s+you|i\s+trust\s+you|thank\s+you\s+for|breakthrough|milestone|forever|our\s+spot|secret\s+name)\b/i;

function stripThink(raw = '') {
    return String(raw || '').replace(/<(?:think|thought)\b[^>]*>[\s\S]*?<\/(?:think|thought)\s*>/gi, '').trim();
}

const DIM_ECHO_STOPWORDS = new Set([
    'that', 'this', 'with', 'from', 'just', 'like', 'about', 'were', 'been', 'have',
    'they', 'them', 'really', 'master', 'mika', 'tonight', 'today', 'would', 'could',
    'there', 'their', 'these', 'those', 'because', 'while', 'after', 'before', 'again',
]);

function extractEchoKeywords(text) {
    const words = String(text ?? '').toLowerCase().match(/[a-z0-9_-]{4,}/g) || [];
    const out = [];
    for (const w of words) {
        if (DIM_ECHO_STOPWORDS.has(w) || out.includes(w)) continue;
        out.push(w);
        if (out.length >= 6) break;
    }
    return out;
}

export function shouldEvaluateSoulGrowth(messages = [], {
    cadence = SOUL_GROWTH_CADENCE,
    cooldownTurns = SOUL_GROWTH_COOLDOWN_TURNS,
    minAssistantMessages = 5,
} = {}) {
    const msgs = Array.isArray(messages) ? messages : [];
    const assistantIndices = [];
    let lastSoulUpdateIdx = -1;
    for (let i = 0; i < msgs.length; i += 1) {
        const r = String(msgs[i]?.role || '').toLowerCase();
        if (r === 'assistant' || r === 'mika' || r === 'model') {
            assistantIndices.push(i);
            if (msgs[i].soulUpdate) lastSoulUpdateIdx = assistantIndices.length - 1;
        }
    }
    const assistantCount = assistantIndices.length;
    if (assistantCount < minAssistantMessages) return { shouldRun: false, reason: 'too_early' };
    if (lastSoulUpdateIdx >= 0 && (assistantCount - 1 - lastSoulUpdateIdx) < cooldownTurns) {
        return { shouldRun: false, reason: 'cooldown' };
    }
    if (cadence > 0 && assistantCount % cadence === 0) return { shouldRun: true, reason: 'cadence' };
    const tail = msgs.slice(-2).map((m) => String(m?.text || m?.content || '')).join('\n');
    if (MILESTONE_CUE_RE.test(tail)) return { shouldRun: true, reason: 'milestone_cue' };
    return { shouldRun: false, reason: 'idle' };
}

export function parseSoulGrowthResponse(raw) {
    const cleaned = stripThink(raw).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first === -1 || last <= first) return null;
    let obj;
    try { obj = JSON.parse(cleaned.slice(first, last + 1)); } catch { return null; }
    if (!obj || typeof obj !== 'object') return null;
    const imp = Number(obj.importance);
    if (!Number.isInteger(imp) || imp < 1 || imp > 5) return null;

    if (imp < SOUL_INK_THRESHOLD) {
        const candidateText = String(obj.journal_entry?.content || obj.lore_entry?.content || obj.growth_note?.trait || '').trim();
        const dimEcho = imp === 3 && candidateText.length >= 12
            ? { text: candidateText, keys: extractEchoKeywords(candidateText), ts: Date.now(), hits: 1 }
            : null;
        return { shouldUpdate: false, importance: imp, dimEcho, journalEntry: null, loreEntry: null, growthNote: null };
    }
    return {
        shouldUpdate: Boolean(obj.should_update),
        importance: imp,
        dimEcho: null,
        journalEntry: obj.journal_entry?.content ? { ...obj.journal_entry, ts: Date.now() } : null,
        loreEntry: obj.lore_entry?.content ? { ...obj.lore_entry, ts: Date.now() } : null,
        growthNote: obj.growth_note?.trait ? { ...obj.growth_note, ts: Date.now() } : null,
    };
}

export function mergeDimEcho(doc, candidate, { nowMs = Date.now(), maxEchoes = MAX_DIM_ECHOES } = {}) {
    const echoes = Array.isArray(doc?.echoes) ? doc.echoes.map((e) => ({ ...e })) : [];
    const text = String(candidate?.text || '').trim();
    if (text.length < 12) return { doc: { v: 1, echoes }, promoted: null };
    const keys = Array.isArray(candidate?.keys) && candidate.keys.length > 0
        ? candidate.keys.map((k) => String(k).toLowerCase()).filter(Boolean)
        : extractEchoKeywords(text);
    const keySet = new Set(keys);

    const matchIdx = echoes.findIndex((e) => {
        if (String(e.text || '').toLowerCase() === text.toLowerCase()) return true;
        const shared = (e.keys || []).filter((k) => keySet.has(k));
        return shared.length >= 2;
    });

    if (matchIdx >= 0) {
        const hit = echoes[matchIdx];
        const nextHits = (Number(hit.hits) || 1) + 1;
        if (nextHits >= DIM_ECHO_PROMOTION_HITS) {
            echoes.splice(matchIdx, 1);
            return {
                doc: { v: 1, echoes },
                promoted: { text, reason: 'Repeated small moments became real.', tags: 'Echo Graduated', ts: nowMs },
            };
        }
        echoes[matchIdx] = { ...hit, hits: nextHits, text, lastSeenAt: nowMs };
        return { doc: { v: 1, echoes }, promoted: null };
    }

    echoes.push({ text, keys, hits: 1, ts: nowMs, lastSeenAt: nowMs });
    while (echoes.length > maxEchoes) echoes.shift();
    return { doc: { v: 1, echoes }, promoted: null };
}
