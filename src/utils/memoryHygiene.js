/**
 * ✨ MIKA'S MEMORY HYGIENE (v2.7.97 — Layla SDK 8.0.x / 8.0-era alpha host) ✨
 *
 * Host LTM auto-collect + GachaSwipe's dual-saves can accumulate near-duplicate memories
 * over months — and every duplicate the host injects into context is wasted tokens.
 * This module finds them and deletes ONLY the duplicates, via `layla.memories.delete`
 * (SDK 8.0.x — deletes embeddings too, idempotent: unknown ids are simply left out).
 *
 * Doctrines:
 *  - MANUAL + CONFIRM-GATED: nothing here runs automatically; the caller dry-scans, shows
 *    the count, and only then calls purgeDuplicateMemories with the ids it was shown.
 *  - OLDEST KEPT: within every normalized-text group the smallest timestamp survives.
 *  - NON-DUPLICATES ARE NEVER TOUCHED. Feature-detect at call time (old hosts →
 *    unsupported, nothing happens). Never throws.
 *
 * Pure utility — no React, no window at module top level; testable with node:test.
 */

/**
 * Pure duplicate finder. Groups memories by the caller's normalize function and returns
 * the OLDEST memory of each group as `keep`, the rest as `duplicates`.
 * @returns {{ groups: Array<{key:string, keep:object, duplicates:object[]}>, duplicateIds: number[], duplicateCount: number }}
 */
export function findDuplicateMemories(memories, normalizeFn) {
    const list = Array.isArray(memories) ? memories.filter((m) => m && Number.isFinite(Number(m.id))) : [];
    const normalize = typeof normalizeFn === 'function'
        ? normalizeFn
        : (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const byNorm = new Map();
    for (const m of list) {
        const text = String(m?.rawText || m?.summary || '');
        const key = normalize(text);
        if (!key) continue;
        if (!byNorm.has(key)) byNorm.set(key, []);
        byNorm.get(key).push(m);
    }
    const groups = [];
    const duplicateIds = [];
    for (const [key, items] of byNorm) {
        if (items.length < 2) continue;
        const sorted = [...items].sort((a, b) => ((Number(a.timestamp) || 0) - (Number(b.timestamp) || 0)) || (Number(a.id) - Number(b.id)));
        const [keep, ...duplicates] = sorted;
        groups.push({ key, keep, duplicates });
        for (const d of duplicates) duplicateIds.push(Number(d.id));
    }
    return { groups, duplicateIds, duplicateCount: duplicateIds.length };
}

/**
 * Scan a roster's host memories for duplicates (dry run — deletes nothing).
 * Pages each character's list (newest-first, 500/page, up to 10 pages) and accumulates
 * the pure finder's results. Never throws; never mutates anything.
 */
export async function scanDuplicateMemories(client, characterIds, normalizeFn) {
    if (!client?.memories || typeof client.memories.list !== 'function') {
        return { ok: false, scanned: 0, groups: [], duplicateIds: [], duplicateCount: 0, error: 'unsupported' };
    }
    let scanned = 0;
    const groups = [];
    const duplicateIds = [];
    try {
        for (const cid of (Array.isArray(characterIds) ? characterIds : [])) {
            if (!cid) continue;
            const memories = [];
            try {
                let offset = 0;
                for (let page = 0; page < 10; page++) {
                    const chunk = await client.memories.list(cid, offset, 500);
                    const list = Array.isArray(chunk) ? chunk : [];
                    memories.push(...list);
                    if (list.length < 500) break;
                    offset += 500;
                }
            } catch (charErr) {
                continue; // one bad character must not abort the whole scan
            }
            scanned += memories.length;
            const res = findDuplicateMemories(memories, normalizeFn);
            groups.push(...res.groups);
            duplicateIds.push(...res.duplicateIds);
        }
        return { ok: true, scanned, groups, duplicateIds, duplicateCount: duplicateIds.length };
    } catch (err) {
        return { ok: false, scanned, groups: [], duplicateIds: [], duplicateCount: 0, error: String(err?.message || err || 'error') };
    }
}

/**
 * Delete the given memory ids (the caller passes ONLY ids from a confirmed scan).
 * Idempotent by SDK contract (ids that match nothing are left out, not an error).
 * Never throws.
 */
export async function purgeDuplicateMemories(client, ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    if (!client?.memories || typeof client.memories.delete !== 'function') {
        return { ok: false, deleted: 0, ids: [], error: 'unsupported' };
    }
    if (list.length === 0) return { ok: true, deleted: 0, ids: [] };
    try {
        const deleted = await client.memories.delete(list);
        const deletedIds = Array.isArray(deleted) ? deleted.map(Number).filter(Number.isFinite) : list;
        return { ok: true, deleted: deletedIds.length, ids: deletedIds };
    } catch (err) {
        return { ok: false, deleted: 0, ids: [], error: String(err?.message || err || 'error') };
    }
}
