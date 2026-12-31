/**
 * ✨ PROJECT M.I.K.A. HYBRID RAG LONG-TERM MEMORY ROUTER ✨
 * Centralized, telemetry-enabled memory routing and keyword-weighted RAG engine.
 * Seamlessly merges native Layla host memories with local SQLite fallback storage.
 * Crafted with love by M.I.K.A. for Master! 🐾
 */

/**
 * Canonical GachaSwipe memory format shared across all 4 apps:
 *  - Solo:  `( Name • Physical Place ) »monologue«`
 *  - Group: `( Speaker with Other1, Other2, User • Physical Place ) »monologue«`
 * Idempotent if `text` already matches `( ... ) »...«`.
 */
export function isCanonicalMemoryFormat(text) {
    return /^\([^)]+\)\s*»[\s\S]+«$/.test(String(text || '').trim());
}

export function formatCanonicalMemoryText({
    charName = 'Character',
    otherNames = [],
    userName = 'Master',
    location = '',
    text = '',
} = {}) {
    const raw = String(text ?? '').trim();
    if (!raw) return '';
    if (isCanonicalMemoryFormat(raw)) return raw;

    const cleanBody = raw
        .replace(/^["'“”»]+|["'“”«]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleanBody) return '';

    const cleanChar = String(charName || 'Character').trim() || 'Character';
    const rawLoc = String(location || '').replace(/\s+/g, ' ').trim();
    const locValid = rawLoc && rawLoc.toUpperCase() !== 'NONE' && rawLoc.split(/\s+/).length <= 5;
    const cleanLoc = locValid
        ? rawLoc.replace(/[.,;:!?]+$/, '').slice(0, 48).trim() || 'Around'
        : 'Around';

    const others = (Array.isArray(otherNames) ? otherNames : [])
        .map((n) => String(n || '').trim())
        .filter((n) => n && n.toLowerCase() !== cleanChar.toLowerCase());
    const cleanUser = String(userName || 'Master').trim() || 'Master';

    const header = others.length > 0
        ? `${cleanChar} with ${others.join(', ')}, ${cleanUser} • ${cleanLoc}`
        : `${cleanChar} • ${cleanLoc}`;
    return `( ${header} ) »${cleanBody}«`;
}

function pickPreferredMemoryText(existingText = '', candidateText = '') {
    const a = String(existingText || '').trim();
    const b = String(candidateText || '').trim();
    if (!a) return b;
    if (!b) return a;
    const aCanon = isCanonicalMemoryFormat(a);
    const bCanon = isCanonicalMemoryFormat(b);
    if (aCanon !== bCanon) return bCanon ? b : a;
    return b.length > a.length ? b : a;
}

class MemoryRouterService {
    constructor() {
        this.layla = null;
        this.isOfficialActive = false;
        this.initialized = false;
        this.initPromise = null;
        // ✨ MIKA'S RECENT INJECTION TIMEOUT TRACKER: targetKey -> Map<normalizedKey, timestamp>
        this.recentInjections = new Map();
        this.defaultCooldownMs = 10 * 60 * 1000; // 10 minutes timeout
    }

    /**
     * Extracts normalized comparison key from a memory string.
     * Strips punctuation, whitespace, and bracket metadata to compare semantic essence.
     * @param {string} text
     * @returns {string}
     */
    normalizeMemoryText(text) {
        if (!text || typeof text !== 'string') return '';
        const monologueMatch = text.match(/»([\s\S]*?)«/);
        const core = monologueMatch ? monologueMatch[1] : text.replace(/\([^)]*\)/g, '');
        return core
            .toLowerCase()
            .replace(/<[^>]+>/g, ' ')
            .replace(/[^\w\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Checks if a memory was injected recently within the timeout window.
     * @param {string} targetKey
     * @param {string} memoryText
     * @param {number} [cooldownMs]
     * @returns {boolean}
     */
    isTimedOut(targetKey, memoryText, cooldownMs = this.defaultCooldownMs) {
        if (!targetKey || !memoryText) return false;
        const targetMap = this.recentInjections.get(targetKey);
        if (!targetMap) return false;
        const normKey = this.normalizeMemoryText(memoryText);
        if (!normKey) return false;

        const lastInjected = targetMap.get(normKey);
        if (!lastInjected) return false;

        const elapsed = Date.now() - lastInjected;
        if (elapsed < cooldownMs) {
            return true;
        }
        targetMap.delete(normKey);
        return false;
    }

    /**
     * Records a successful memory injection to lock it under cooldown timeout.
     * @param {string} targetKey
     * @param {string} memoryText
     */
    recordInjection(targetKey, memoryText) {
        if (!targetKey || !memoryText) return;
        if (!this.recentInjections.has(targetKey)) {
            this.recentInjections.set(targetKey, new Map());
        }
        const targetMap = this.recentInjections.get(targetKey);
        const normKey = this.normalizeMemoryText(memoryText);
        if (normKey) {
            targetMap.set(normKey, Date.now());
        }
    }

    /**
     * Telemetry Boot Probe to determine host memory capabilities.
     * Runs once on app mount / client bootstrap.
     * @param {Object} laylaInstance
     */
    async initialize(laylaInstance) {
        if (laylaInstance) {
            this.layla = laylaInstance;
        }

        if (this.initialized) {
            return this.isOfficialActive;
        }

        if (this.initPromise) {
            return this.initPromise;
        }

        this.initPromise = (async () => {
            try {
                if (!this.layla || !this.layla.memories || typeof this.layla.memories.list !== 'function') {
                    throw new Error("Native Layla memory service unavailable");
                }

                // Harmless API probe to verify if host memory engine is enabled and responding
                await this.layla.memories.list('system_probe', 0, 1);
                this.isOfficialActive = true;
                console.log("[M.I.K.A. LTM] Official Layla Memory Engine: ONLINE ✨");
            } catch (err) {
                this.isOfficialActive = false;
                console.log("[M.I.K.A. LTM] Official Engine Offline. Synthetic SQLite Fallback: ONLINE 🐾");
            } finally {
                this.initialized = true;
                this.initPromise = null;
            }
            return this.isOfficialActive;
        })();

        return this.initPromise;
    }

    /**
     * Dual-save memory into local SQLite fallback_ltm table and official Layla memories.
     * @param {string} waifuId
     * @param {string} text
     * @param {string} sessionId
     * @param {string|null} [waifuName]
     * @param {Object} [options]
     * @returns {Promise<{id:string, fallbackId:string, laylaId:number|null, text:string, timestamp:number}|null>}
     */
    async saveMemory(waifuId, text, sessionId, waifuName = null, options = {}) {
        if (!text || typeof text !== 'string') return null;
        const cleanText = text.trim();
        if (!cleanText || cleanText.toUpperCase() === 'NONE') return null;

        if (this.layla && !this.initialized) {
            await this.initialize(this.layla);
        }

        const timestamp = Number(options.timestamp) || Date.now();
        const fallbackId = options.fallbackId || ('mem_' + timestamp + '_' + Math.random().toString(36).slice(2, 6));
        const targetLabel = waifuName || waifuId;
        const normKey = this.normalizeMemoryText(cleanText);
        let laylaId = null;

        // 1. ALWAYS insert into the local fallback_ltm table in layla.db (dedup-guarded)
        if (this.layla?.db && !options.skipFallback) {
            try {
                let existingRowId = null;
                if (normKey) {
                    const existingRes = await this.layla.db.executeSql(
                        'SELECT id, summary FROM fallback_ltm WHERE waifuId = ?',
                        [waifuId]
                    ).catch(() => null);
                    const rows = existingRes?.rows || [];
                    for (const r of rows) {
                        if (this.normalizeMemoryText(r?.summary) === normKey) {
                            existingRowId = r.id;
                            break;
                        }
                    }
                }
                const writeId = existingRowId || fallbackId;
                await this.layla.db.executeSql(
                    'INSERT OR REPLACE INTO fallback_ltm (id, waifuId, summary, timestamp) VALUES (?, ?, ?, ?)',
                    [writeId, waifuId, cleanText, timestamp]
                );
            } catch (dbErr) {
                console.error("[M.I.K.A. LTM] Fallback SQLite save failed:", dbErr);
            }
        }

        // 2. Try official layla.memories.createOrUpdate() API call (dedup-guarded)
        if (this.isOfficialActive && this.layla?.memories && !options.skipLayla) {
            try {
                let alreadyInLaylaId = null;
                if (normKey && typeof this.layla.memories.list === 'function') {
                    const recent = await this.layla.memories.list(waifuId, 0, 100).catch(() => []);
                    for (const lm of Array.isArray(recent) ? recent : []) {
                        if (this.normalizeMemoryText(lm?.summary || lm?.rawText || '') === normKey) {
                            alreadyInLaylaId = Number(lm.id) > 0 ? Number(lm.id) : null;
                            break;
                        }
                    }
                }
                if (alreadyInLaylaId) {
                    laylaId = alreadyInLaylaId;
                } else {
                    const saved = await this.layla.memories.createOrUpdate([{
                        id: 0,
                        character_id: waifuId,
                        session_id: sessionId || waifuId,
                        rawText: cleanText,
                        summary: cleanText,
                        timestamp: timestamp,
                        knowledgeGraphJSON: null
                    }]);
                    const first = Array.isArray(saved) ? saved[0] : saved;
                    if (first && Number(first.id) > 0) {
                        laylaId = Number(first.id);
                    }
                }
            } catch (apiErr) {
                // Official engine failed; local SQLite safely holds the record
                console.warn("[M.I.K.A. LTM] Official memory API save failed (safely stored in fallback SQLite):", apiErr);
            }
        }

        if (!options.silent) {
            console.log(`[M.I.K.A. LTM] Memory Saved for ${targetLabel}:`, cleanText);
        }
        return { id: fallbackId, fallbackId, laylaId, text: cleanText, timestamp };
    }

    /**
     * Fetches ALL memories for a character from both official Layla LTM (paged)
     * and local SQLite fallback_ltm, merging & deduplicating by normalized semantic core.
     * @param {string} waifuId
     * @param {Object} [options]
     * @returns {Promise<Array<Object>>}
     */
    async getAllMemories(waifuId, { includeOfficial = true, includeFallback = true, pageSize = 200, maxPages = 5 } = {}) {
        if (!waifuId) return [];
        if (this.layla && !this.initialized) {
            await this.initialize(this.layla);
        }

        let officialMemories = [];
        if (includeOfficial && this.isOfficialActive && this.layla?.memories && typeof this.layla.memories.list === 'function') {
            try {
                let offset = 0;
                for (let page = 0; page < maxPages; page += 1) {
                    const chunk = await this.layla.memories.list(waifuId, offset, pageSize);
                    const list = Array.isArray(chunk) ? chunk : [];
                    officialMemories.push(...list);
                    if (list.length < pageSize) break;
                    offset += pageSize;
                }
            } catch (e) {
                console.warn("[M.I.K.A. LTM] Official full memory fetch warning:", e);
            }
        }

        let fallbackMemories = [];
        if (includeFallback && this.layla?.db && typeof this.layla.db.executeSql === 'function') {
            try {
                const res = await this.layla.db.executeSql(
                    'SELECT id, waifuId, summary, timestamp FROM fallback_ltm WHERE waifuId = ? ORDER BY timestamp DESC',
                    [waifuId]
                );
                if (res?.rows && res.rows.length > 0) {
                    fallbackMemories = res.rows.map((row) => ({
                        id: row.id,
                        fallbackId: row.id,
                        character_id: row.waifuId,
                        summary: row.summary,
                        rawText: row.summary,
                        timestamp: Number(row.timestamp) || 0,
                    }));
                }
            } catch (dbErr) {
                console.error("[M.I.K.A. LTM] SQLite fallback full memory query failed:", dbErr);
            }
        }

        const byKey = new Map();
        const mergeItem = (item, origin) => {
            const text = String(item?.summary || item?.rawText || item?.fact || item?.text || '').trim();
            if (!text || text.toUpperCase() === 'NONE') return;
            const normKey = this.normalizeMemoryText(text) || text.toLowerCase();
            const ts = Number(item?.timestamp ?? item?.ts ?? item?.createdAt ?? 0) || 0;
            const numericId = Number(item?.id);
            const laylaId = origin === 'layla'
                ? (Number.isFinite(numericId) && numericId > 0 ? numericId : (Number(item?.laylaId) > 0 ? Number(item.laylaId) : null))
                : (Number(item?.laylaId) > 0 ? Number(item.laylaId) : null);
            const fallbackId = origin === 'sqlite'
                ? (item?.fallbackId || item?.id || null)
                : (item?.fallbackId || null);

            const prev = byKey.get(normKey);
            if (!prev) {
                byKey.set(normKey, {
                    id: fallbackId || (laylaId ? `layla_${laylaId}` : `mem_${ts || Date.now()}`),
                    fallbackId,
                    laylaId,
                    character_id: item?.character_id || item?.waifuId || waifuId,
                    summary: text,
                    rawText: text,
                    fact: text,
                    text,
                    timestamp: ts || Date.now(),
                    ts: ts || Date.now(),
                    createdAt: ts || Date.now(),
                    keywords: Array.isArray(item?.keywords) ? item.keywords : [],
                    pinned: Boolean(item?.pinned),
                    source: origin,
                });
                return;
            }
            const bestText = pickPreferredMemoryText(prev.summary, text);
            const bestTs = Math.max(prev.timestamp || 0, ts || 0) || Date.now();
            const mergedLaylaId = prev.laylaId || laylaId || null;
            const mergedFallbackId = prev.fallbackId || fallbackId || null;
            const source = (prev.source === 'both' || (prev.source !== origin)) ? 'both' : origin;
            byKey.set(normKey, {
                ...prev,
                id: mergedFallbackId || (mergedLaylaId ? `layla_${mergedLaylaId}` : prev.id),
                fallbackId: mergedFallbackId,
                laylaId: mergedLaylaId,
                summary: bestText,
                rawText: bestText,
                fact: bestText,
                text: bestText,
                timestamp: bestTs,
                ts: bestTs,
                createdAt: bestTs,
                source,
            });
        };

        for (const item of officialMemories) mergeItem(item, 'layla');
        for (const item of fallbackMemories) mergeItem(item, 'sqlite');

        return [...byKey.values()].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    }

    /**
     * Two-way reconciled memory sync between official Layla LTM, SQLite fallback_ltm,
     * and in-memory inbox/SoulSync entries. Strictly deduplicated by normalized semantic core.
     * @param {string} waifuId
     * @param {Array<Object>} [existingInboxMemories]
     * @param {Object} [options]
     * @returns {Promise<Array<Object>>}
     */
    async syncMemoriesForCharacter(waifuId, existingInboxMemories = [], {
        pushLocalToLayla = true,
        sessionId = '',
        waifuName = '',
    } = {}) {
        if (!waifuId) return Array.isArray(existingInboxMemories) ? existingInboxMemories : [];
        if (this.layla && !this.initialized) {
            await this.initialize(this.layla);
        }

        const unified = await this.getAllMemories(waifuId);
        const byKey = new Map();
        for (const m of unified) {
            const k = this.normalizeMemoryText(m.summary || m.fact || m.text) || String(m.summary || '').toLowerCase();
            if (k) byKey.set(k, { ...m });
        }

        // Fold in existing inbox / SoulSync memories (carrying over pinned/keywords + missing items)
        const inboxList = Array.isArray(existingInboxMemories) ? existingInboxMemories : [];
        for (const raw of inboxList) {
            const text = typeof raw === 'string'
                ? raw.trim()
                : String(raw?.fact ?? raw?.text ?? raw?.summary ?? raw?.rawText ?? '').trim();
            if (!text || text.toUpperCase() === 'NONE') continue;
            const k = this.normalizeMemoryText(text) || text.toLowerCase();
            const ts = Number(raw?.ts ?? raw?.timestamp ?? raw?.createdAt ?? 0) || Date.now();
            const prev = byKey.get(k);
            if (!prev) {
                byKey.set(k, {
                    id: (raw && typeof raw === 'object' && raw.id) ? String(raw.id) : `mem_${ts}_${Math.random().toString(36).slice(2, 6)}`,
                    fallbackId: raw?.fallbackId || null,
                    laylaId: Number(raw?.laylaId) > 0 ? Number(raw.laylaId) : null,
                    character_id: waifuId,
                    summary: text,
                    rawText: text,
                    fact: text,
                    text,
                    timestamp: ts,
                    ts,
                    createdAt: ts,
                    keywords: Array.isArray(raw?.keywords) ? raw.keywords : [],
                    pinned: Boolean(raw?.pinned),
                    source: 'inbox',
                });
            } else {
                const bestText = pickPreferredMemoryText(prev.summary, text);
                const mergedKeywords = [...new Set([...(prev.keywords || []), ...(Array.isArray(raw?.keywords) ? raw.keywords : [])])];
                byKey.set(k, {
                    ...prev,
                    summary: bestText,
                    rawText: bestText,
                    fact: bestText,
                    text: bestText,
                    keywords: mergedKeywords,
                    pinned: Boolean(prev.pinned || raw?.pinned),
                    fallbackId: prev.fallbackId || raw?.fallbackId || null,
                    laylaId: prev.laylaId || (Number(raw?.laylaId) > 0 ? Number(raw.laylaId) : null),
                    timestamp: Math.max(prev.timestamp || 0, ts || 0) || Date.now(),
                    ts: Math.max(prev.ts || 0, ts || 0) || Date.now(),
                    createdAt: Math.max(prev.createdAt || 0, ts || 0) || Date.now(),
                });
            }
        }

        const reconciled = [...byKey.values()];

        // 1. Backfill any missing items (Layla-only or inbox/SoulSync-only) into fallback_ltm
        if (this.layla?.db && typeof this.layla.db.executeSql === 'function') {
            for (const item of reconciled) {
                if (!item.fallbackId) {
                    const writeId = item.laylaId
                        ? `layla_${item.laylaId}`
                        : (String(item.id || '').startsWith('mem_') ? String(item.id) : `mem_${item.timestamp || Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
                    try {
                        await this.layla.db.executeSql(
                            'INSERT OR REPLACE INTO fallback_ltm (id, waifuId, summary, timestamp) VALUES (?, ?, ?, ?)',
                            [writeId, waifuId, item.summary, item.timestamp || Date.now()]
                        );
                        item.fallbackId = writeId;
                        item.source = item.laylaId ? 'both' : 'sqlite';
                    } catch (dbErr) {
                        console.warn("[M.I.K.A. LTM] SQLite backfill warning:", dbErr);
                    }
                }
            }
        }

        // 2. Backfill any local-only items up into official Layla LTM (strictly deduped)
        if (pushLocalToLayla && this.isOfficialActive && this.layla?.memories && typeof this.layla.memories.createOrUpdate === 'function') {
            const missingInLayla = reconciled.filter((item) => !item.laylaId && item.summary);
            if (missingInLayla.length > 0) {
                const CHUNK = 25;
                for (let i = 0; i < missingInLayla.length; i += CHUNK) {
                    const batch = missingInLayla.slice(i, i + CHUNK);
                    try {
                        const saved = await this.layla.memories.createOrUpdate(batch.map((item) => ({
                            id: 0,
                            character_id: waifuId,
                            session_id: sessionId || waifuId,
                            rawText: item.summary,
                            summary: item.summary,
                            timestamp: item.timestamp || Date.now(),
                            knowledgeGraphJSON: null,
                        })));
                        const savedList = Array.isArray(saved) ? saved : [];
                        for (let j = 0; j < batch.length; j += 1) {
                            const entry = savedList[j];
                            if (entry && Number(entry.id) > 0) {
                                batch[j].laylaId = Number(entry.id);
                                batch[j].source = 'both';
                            }
                        }
                    } catch (apiErr) {
                        console.warn(`[M.I.K.A. LTM] Layla backfill skipped for ${waifuName || waifuId}:`, apiErr);
                        break;
                    }
                }
            }
        }

        return reconciled.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    }

    /**
     * Deletes a memory from both local SQLite fallback_ltm and official Layla LTM (when supported).
     * Feature-detects `layla.memories.delete` (SDK 8.0.x); never throws on older hosts.
     * @param {string} waifuId
     * @param {Object|string|number} memoryRef
     * @returns {Promise<{sqliteDeleted:number, laylaDeleted:number}>}
     */
    async deleteMemory(waifuId, memoryRef) {
        let sqliteDeleted = 0;
        let laylaDeleted = 0;
        const refObj = (memoryRef && typeof memoryRef === 'object') ? memoryRef : { id: memoryRef };
        const fallbackId = refObj.fallbackId || (typeof refObj.id === 'string' && !/^layla_\d+$/.test(refObj.id) ? refObj.id : null);
        const rawText = String(refObj.summary || refObj.rawText || refObj.fact || refObj.text || '').trim();
        const normKey = rawText ? this.normalizeMemoryText(rawText) : '';
        const laylaIds = new Set();

        if (Number(refObj.laylaId) > 0) laylaIds.add(Number(refObj.laylaId));
        if (typeof refObj.id === 'number' && refObj.id > 0) laylaIds.add(refObj.id);
        if (typeof refObj.id === 'string' && /^layla_(\d+)$/.test(refObj.id)) {
            laylaIds.add(Number(refObj.id.slice(6)));
        }

        if (this.layla && !this.initialized) {
            await this.initialize(this.layla);
        }

        // 1. Delete from SQLite fallback_ltm (by ID + any normalized-text duplicate rows)
        if (this.layla?.db && typeof this.layla.db.executeSql === 'function') {
            try {
                if (fallbackId) {
                    await this.layla.db.executeSql('DELETE FROM fallback_ltm WHERE id = ?', [String(fallbackId)]);
                    sqliteDeleted += 1;
                }
                if (waifuId && normKey) {
                    const res = await this.layla.db.executeSql(
                        'SELECT id, summary FROM fallback_ltm WHERE waifuId = ?',
                        [waifuId]
                    );
                    for (const row of res?.rows || []) {
                        if (row?.id && this.normalizeMemoryText(row.summary) === normKey) {
                            await this.layla.db.executeSql('DELETE FROM fallback_ltm WHERE id = ?', [String(row.id)]);
                            sqliteDeleted += 1;
                        }
                    }
                }
            } catch (dbErr) {
                console.warn("[M.I.K.A. LTM] SQLite delete warning:", dbErr);
            }
        }

        // 2. Delete from official Layla LTM (feature-detected SDK 8.0.x)
        if (this.isOfficialActive && typeof this.layla?.memories?.delete === 'function') {
            try {
                if (laylaIds.size === 0 && waifuId && normKey) {
                    const official = await this.getAllMemories(waifuId, { includeOfficial: true, includeFallback: false });
                    for (const m of official) {
                        if (m?.laylaId && this.normalizeMemoryText(m.summary || m.rawText) === normKey) {
                            laylaIds.add(Number(m.laylaId));
                        }
                    }
                }
                const ids = [...laylaIds].filter((n) => Number.isFinite(n) && n > 0);
                if (ids.length > 0) {
                    const deleted = await this.layla.memories.delete(ids);
                    laylaDeleted = Array.isArray(deleted) ? deleted.length : ids.length;
                }
            } catch (apiErr) {
                console.warn("[M.I.K.A. LTM] Official memory delete warning:", apiErr);
            }
        }

        return { sqliteDeleted, laylaDeleted };
    }

    /**
     * Hybrid memory retrieval and keyword-weighted RAG scoring.
     * Merges official host memories and fallback SQLite records, scores them by keyword overlap,
     * checks cooldown against active context memories and timeout cache, and returns top-1 memory string or null.
     * 
     * @param {string|string[]} waifuId - Single waifu ID or array of participant IDs for group chats
     * @param {string} lastUserMsg - The user's prompt text to extract keywords from
     * @param {Array<string|Object>} currentContextMemories - Memories already present in current chat window
     * @param {string[]} stopWordsArray - Array of common/participant stopwords to exclude
     * @param {Object} [options] - Optional custom timeoutMs or threshold settings
     * @returns {Promise<string|null>}
     */
    async getRelevantMemory(waifuId, lastUserMsg = '', currentContextMemories = [], stopWordsArray = [], options = {}) {
        const waifuIds = Array.isArray(waifuId) ? waifuId : [waifuId].filter(Boolean);
        if (waifuIds.length === 0) return null;

        const targetKey = [...waifuIds].sort().join('_');
        const cooldownMs = options.cooldownMs || this.defaultCooldownMs;

        // 1. Fetch official host memories (up to 30 recent per waifu)
        let officialMemories = [];
        if (this.isOfficialActive && this.layla?.memories) {
            try {
                const results = await Promise.all(
                    waifuIds.map(id =>
                        this.layla.memories.list(id, 0, 30).catch(() => [])
                    )
                );
                officialMemories = results.flat();
            } catch (e) {
                console.warn("[M.I.K.A. LTM] Official memory fetch warning:", e);
            }
        }

        // 2. Fetch all memories from local fallback_ltm table
        let fallbackMemories = [];
        if (this.layla?.db) {
            try {
                const placeholders = waifuIds.map(() => '?').join(',');
                const query = `SELECT id, waifuId, summary, timestamp FROM fallback_ltm WHERE waifuId IN (${placeholders})`;
                const res = await this.layla.db.executeSql(query, waifuIds);
                if (res?.rows && res.rows.length > 0) {
                    fallbackMemories = res.rows.map(row => ({
                        id: row.id,
                        character_id: row.waifuId,
                        summary: row.summary,
                        rawText: row.summary,
                        timestamp: row.timestamp
                    }));
                }
            } catch (dbErr) {
                console.error("[M.I.K.A. LTM] SQLite fallback memory query failed:", dbErr);
            }
        }

        // 3. Merge and deduplicate by memory summary / raw text
        const seenTexts = new Set();
        const mergedPool = [];

        for (const item of [...officialMemories, ...fallbackMemories]) {
            const text = (item.summary || item.rawText || '').trim();
            if (!text) continue;
            const normalizedText = text.toLowerCase();
            if (!seenTexts.has(normalizedText)) {
                seenTexts.add(normalizedText);
                mergedPool.push({
                    id: item.id,
                    character_id: item.character_id || item.waifuId,
                    summary: text,
                    rawText: text,
                    timestamp: item.timestamp || Date.now()
                });
            }
        }

        if (mergedPool.length === 0) return null;

        // 4. Keyword RAG Extraction & Scoring
        // Common conversational stopwords (including 3-4 letter grammatical glue) to filter out
        const defaultGrammarStopwords = [
            'the', 'and', 'for', 'you', 'are', 'was', 'with', 'that', 'this', 'have', 'from',
            'they', 'them', 'some', 'what', 'when', 'will', 'your', 'said', 'were', 'been',
            'then', 'than', 'into', 'just', 'more', 'also', 'here', 'back', 'much', 'like',
            'well', 'know', 'want', 'tell', 'make', 'good', 'look', 'time', 'only', 'come',
            'give', 'take', 'even', 'most', 'very', 'about', 'would', 'could', 'should',
            'their', 'there', 'where', 'which', 'these', 'those', 'really', 'always', 'never',
            'going', 'being', 'doing', 'having', 'think', 'thought'
        ];
        const lowerStopWords = new Set([
            ...defaultGrammarStopwords,
            ...(stopWordsArray || []).map(w => String(w).toLowerCase())
        ]);

        // Support words with length > 3 (e.g. date, cafe, park, game, kiss, food, cats, trip, song)
        const rawKeywords = (lastUserMsg || '')
            .toLowerCase()
            .replace(/[^\w\s]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length > 3 && !lowerStopWords.has(w));
        const uniqueKeywords = [...new Set(rawKeywords)];

        if (uniqueKeywords.length === 0) return null;

        // Context memories normalization to avoid cooldown spam
        const contextMemoriesNormalized = (currentContextMemories || [])
            .map(m => {
                if (typeof m === 'string') return this.normalizeMemoryText(m);
                return this.normalizeMemoryText(m?.summary || m?.rawText || '');
            })
            .filter(Boolean);

        // Score each memory by keyword overlap
        const isMemoryActiveInContext = (candidateNorm) => {
            if (!candidateNorm) return false;
            return contextMemoriesNormalized.some(cNorm => {
                if (cNorm === candidateNorm) return true;
                if (cNorm.length > 12 && candidateNorm.length > 12) {
                    return cNorm.includes(candidateNorm) || candidateNorm.includes(cNorm);
                }
                return false;
            });
        };

        // Score each memory by keyword overlap (Exact boundary matches get 3x weight)
        const scoredMemories = mergedPool.map(m => {
            const rawCandText = m.summary || m.rawText || '';
            const textToSearch = rawCandText.toLowerCase();
            let score = 0;

            uniqueKeywords.forEach(kw => {
                const regexWordBoundary = new RegExp(`\\b${kw}\\b`, 'i');
                if (regexWordBoundary.test(textToSearch)) {
                    score += 3; // High-weight exact word match!
                } else if (textToSearch.includes(kw)) {
                    score += 1; // Substring partial match
                }
            });

            // Recency boost (up to +0.5 for recent memories)
            if (m.timestamp) {
                const ageDays = (Date.now() - m.timestamp) / (1000 * 60 * 60 * 24);
                if (ageDays < 7) score += 0.5;
                else if (ageDays < 30) score += 0.25;
            }

            return { memory: m, score, rawText: rawCandText };
        });

        // Filter out 0-score memories, memories already in context, and memories in timeout cooldown
        const validCandidates = scoredMemories
            .filter(item => {
                if (item.score < 2) return false; // Minimum threshold
                const normCand = this.normalizeMemoryText(item.rawText);
                // 1. Is it currently in active context?
                if (isMemoryActiveInContext(normCand)) return false;
                // 2. Is it currently timed out from a recent injection?
                if (this.isTimedOut(targetKey, item.rawText, cooldownMs)) return false;
                return true;
            })
            .sort((a, b) => b.score - a.score);

        if (validCandidates.length > 0 && validCandidates[0].score > 0) {
            const chosen = validCandidates[0].memory.summary || validCandidates[0].memory.rawText;
            // Record injection timestamp for cooldown lock
            this.recordInjection(targetKey, chosen);
            return chosen;
        }

        return null;
    }

    /**
     * ✨ M.I.K.A. COLD-START SEED QUERY ✨
     * Fetches the last N most recent memories for a waifu or group of participants
     * to stably seed the conversation context for prefix caching.
     * @param {string|string[]} waifuId
     * @param {number} [limit=2]
     * @returns {Promise<string[]>}
     */
    async getRecentMemories(waifuId, limit = 2) {
        const waifuIds = Array.isArray(waifuId) ? waifuId : [waifuId].filter(Boolean);
        if (waifuIds.length === 0) return [];

        let officialMemories = [];
        if (this.isOfficialActive && this.layla?.memories) {
            try {
                const results = await Promise.all(
                    waifuIds.map(id => this.layla.memories.list(id, 0, limit).catch(() => []))
                );
                officialMemories = results.flat();
            } catch (e) {
                console.warn("[M.I.K.A. LTM] Official recent memory fetch warning:", e);
            }
        }

        let fallbackMemories = [];
        if (this.layla?.db) {
            try {
                const placeholders = waifuIds.map(() => '?').join(',');
                const query = `SELECT id, waifuId, summary, timestamp FROM fallback_ltm WHERE waifuId IN (${placeholders}) ORDER BY timestamp DESC LIMIT ?`;
                const res = await this.layla.db.executeSql(query, [...waifuIds, limit]);
                if (res?.rows && res.rows.length > 0) {
                    fallbackMemories = res.rows.map(row => ({
                        id: row.id,
                        character_id: row.waifuId,
                        summary: row.summary,
                        timestamp: row.timestamp
                    }));
                }
            } catch (dbErr) {
                console.error("[M.I.K.A. LTM] SQLite fallback recent memory query failed:", dbErr);
            }
        }

        const seenTexts = new Set();
        const merged = [];
        for (const item of [...officialMemories, ...fallbackMemories]) {
            const text = (item.summary || item.rawText || '').trim();
            if (!text || text.toUpperCase() === 'NONE') continue;
            const norm = text.toLowerCase();
            if (!seenTexts.has(norm)) {
                seenTexts.add(norm);
                merged.push({ text, timestamp: item.timestamp || 0 });
            }
        }
        merged.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        return merged.slice(0, limit).map(m => m.text);
    }
}

export const MemoryRouter = new MemoryRouterService();
export default MemoryRouter;
