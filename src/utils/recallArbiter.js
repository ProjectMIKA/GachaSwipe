// ✨ UNIFIED CROSS-LAYER AUTO-RECALL ARBITER ✨
// Pure ESM (zero DOM, zero node:*, zero host imports).
// Ensures Lorebook (NPC / Location / Episode / Canon), Personal Journal, and
// Episodic Memories NEVER triple-inject the same event into a single context
// window — while preserving EVERY stored entry intact across all three layers.

const STOPWORDS = new Set([
    'that', 'this', 'with', 'from', 'just', 'like', 'about', 'were', 'been', 'have',
    'they', 'them', 'their', 'there', 'these', 'those', 'really', 'would', 'could',
    'should', 'while', 'after', 'before', 'again', 'always', 'never', 'still',
    'very', 'into', 'over', 'under', 'also', 'some', 'more', 'most', 'only', 'even',
    'when', 'what', 'where', 'which', 'because', 'through', 'around', 'though',
    'said', 'says', 'told', 'talk', 'talked', 'talking', 'made', 'make', 'thing',
    'things', 'time', 'today', 'tonight', 'night', 'morning', 'asked', 'looked',
    'Master', 'master', 'user', 'assistant', 'character', 'companion', 'yeah', 'okay',
]);

function lightStem(word) {
    let w = word;
    if (w.length > 6 && w.endsWith('ing')) w = w.slice(0, -3);
    else if (w.length > 5 && w.endsWith('ed')) w = w.slice(0, -2);
    else if (w.length > 5 && w.endsWith('es')) w = w.slice(0, -2);
    else if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    return w;
}

export function extractDistinctiveStems(text = '') {
    const tokens = String(text || '').toLowerCase().match(/[a-z0-9]{4,}/g) || [];
    const out = new Set();
    for (const raw of tokens) {
        if (STOPWORDS.has(raw)) continue;
        const stemmed = lightStem(raw);
        if (stemmed.length >= 4 && !STOPWORDS.has(stemmed)) {
            out.add(stemmed);
        }
    }
    return out;
}

export function computeStemOverlap(aStems, bStems) {
    if (!aStems || !bStems || aStems.size === 0 || bStems.size === 0) {
        return { jaccard: 0, sharedCount: 0 };
    }
    let sharedCount = 0;
    const [smaller, larger] = aStems.size <= bStems.size ? [aStems, bStems] : [bStems, aStems];
    for (const s of smaller) {
        if (larger.has(s)) sharedCount += 1;
    }
    const union = aStems.size + bStems.size - sharedCount;
    return {
        jaccard: union > 0 ? sharedCount / union : 0,
        sharedCount,
    };
}

function textForCandidate(item) {
    if (!item) return '';
    if (typeof item === 'string') return item;
    return String(item.promptText || item.content || item.text || item.fact || item.name || item.title || '').trim();
}

function titleForCandidate(item, fallback = 'entry') {
    if (!item || typeof item === 'string') return String(item || fallback).slice(0, 48);
    return String(item.name || item.title || item.id || textForCandidate(item).slice(0, 48) || fallback);
}

/**
 * Filter & deduplicate candidate recalls across Lore, Journal, and Memories.
 * Deterministic priority:
 *   1. Active scene NPC / Location Lore (never dropped for active-window overlap)
 *   2. Triggered Episode / Canon Lore
 *   3. Personal Journal (dedicated rare slot — never starved by memoryRecallBudget = 1)
 *   4. Episodic Memories
 *
 * Returns { lore, journal, memories, suppressed, totalChars }.
 */
export function arbitrateAutoRecall({
    loreHits = [],
    journalHits = [],
    memoryHits = [],
    activeContextText = '',
    maxTotalChars = 1800,
    maxLore = 3,
    maxJournal = 1,
    maxMemories = 2,
    crossLayerJaccard = 0.35,
    crossLayerSharedStems = 3,
    activeWindowJaccard = 0.45,
    activeWindowSharedStems = 5,
} = {}) {
    const activeStems = extractDistinctiveStems(activeContextText);
    const admittedStems = []; // { layer, stems }
    const lore = [];
    const journal = [];
    const memories = [];
    const suppressed = [];
    let totalChars = 0;

    const isRedundantWithAdmitted = (stems) => {
        for (const prev of admittedStems) {
            const ov = computeStemOverlap(stems, prev.stems);
            if (ov.jaccard >= crossLayerJaccard || ov.sharedCount >= crossLayerSharedStems) {
                return prev.layer;
            }
        }
        return '';
    };

    const isAlreadyInActiveWindow = (stems) => {
        if (activeStems.size === 0 || stems.size === 0) return false;
        const ov = computeStemOverlap(stems, activeStems);
        const ratioOfCandidate = ov.sharedCount / stems.size;
        return (ov.sharedCount >= activeWindowSharedStems && ratioOfCandidate >= activeWindowJaccard)
            || (stems.size >= 4 && ratioOfCandidate >= 0.78);
    };

    const tryAdmit = (item, layer, { skipActiveWindowCheck = false, skipCrossLayerCheck = false, limitList, limitMax }) => {
        if (limitList.length >= limitMax) return false;
        const txt = textForCandidate(item);
        if (!txt) return false;
        const stems = extractDistinctiveStems(txt);

        if (!skipActiveWindowCheck && isAlreadyInActiveWindow(stems)) {
            suppressed.push({ layer, title: titleForCandidate(item), reason: 'already_in_context' });
            return false;
        }
        if (!skipCrossLayerCheck) {
            const matchedLayer = isRedundantWithAdmitted(stems);
            if (matchedLayer) {
                suppressed.push({ layer, title: titleForCandidate(item), reason: 'cross_layer_duplicate', matchedLayer });
                return false;
            }
        }
        if (totalChars > 0 && (totalChars + txt.length) > maxTotalChars) {
            suppressed.push({ layer, title: titleForCandidate(item), reason: 'char_budget' });
            return false;
        }
        limitList.push(item);
        admittedStems.push({ layer, stems });
        totalChars += txt.length;
        return true;
    };

    // Pass 1: NPC & Location active scene anchors + constant lore
    const sceneLore = [];
    const otherLore = [];
    for (const h of Array.isArray(loreHits) ? loreHits : []) {
        if (h && (h.constant || h.category === 'npc' || h.category === 'location')) {
            sceneLore.push(h);
        } else {
            otherLore.push(h);
        }
    }
    for (const h of sceneLore) {
        tryAdmit(h, 'lore', {
            skipActiveWindowCheck: true,
            skipCrossLayerCheck: true,
            limitList: lore,
            limitMax: maxLore,
        });
    }

    // Pass 2: Triggered Episode & Canon lore
    for (const h of otherLore) {
        tryAdmit(h, 'lore', {
            skipActiveWindowCheck: false,
            skipCrossLayerCheck: false,
            limitList: lore,
            limitMax: maxLore,
        });
    }

    // Pass 3: Dedicated Personal Journal slot (rare, reflective — never starved by memories)
    for (const j of Array.isArray(journalHits) ? journalHits : []) {
        tryAdmit(j, 'journal', {
            skipActiveWindowCheck: false,
            skipCrossLayerCheck: false,
            limitList: journal,
            limitMax: maxJournal,
        });
    }

    // Pass 4: Episodic Memories (atomic facts)
    for (const m of Array.isArray(memoryHits) ? memoryHits : []) {
        tryAdmit(m, 'memory', {
            skipActiveWindowCheck: false,
            skipCrossLayerCheck: false,
            limitList: memories,
            limitMax: maxMemories,
        });
    }

    return { lore, journal, memories, suppressed, totalChars };
}
