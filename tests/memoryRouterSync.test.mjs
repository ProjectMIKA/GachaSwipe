import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MemoryRouter,
    formatCanonicalMemoryText,
    isCanonicalMemoryFormat,
} from '../src/utils/MemoryRouter.js';

function createFakeLayla({ official = [], fallback = [], officialOnline = true, supportsDelete = true } = {}) {
    let nextOfficialId = 100;
    const officialStore = official.map((m) => ({ ...m }));
    const fallbackStore = fallback.map((m) => ({ ...m }));
    const createCalls = [];
    const deleteCalls = [];

    const sdk = {
        db: {
            executeSql: async (sql, params = []) => {
                const q = String(sql).trim();
                if (/^SELECT id, summary FROM fallback_ltm WHERE waifuId = \?/i.test(q)) {
                    return { rows: fallbackStore.filter((r) => r.waifuId === params[0]).map((r) => ({ id: r.id, summary: r.summary })) };
                }
                if (/^SELECT id, waifuId, summary, timestamp FROM fallback_ltm WHERE waifuId = \?/i.test(q)) {
                    const rows = fallbackStore
                        .filter((r) => r.waifuId === params[0])
                        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
                    return { rows };
                }
                if (/^INSERT OR REPLACE INTO fallback_ltm/i.test(q)) {
                    const [id, waifuId, summary, timestamp] = params;
                    const idx = fallbackStore.findIndex((r) => r.id === id);
                    const row = { id, waifuId, summary, timestamp };
                    if (idx >= 0) fallbackStore[idx] = row;
                    else fallbackStore.push(row);
                    return { rows: [], rowsAffected: 1 };
                }
                if (/^DELETE FROM fallback_ltm WHERE id = \?/i.test(q)) {
                    const idx = fallbackStore.findIndex((r) => r.id === params[0]);
                    if (idx >= 0) fallbackStore.splice(idx, 1);
                    return { rows: [], rowsAffected: 1 };
                }
                return { rows: [] };
            },
        },
        memories: {
            list: async (charId, offset = 0, limit = 200) => {
                if (!officialOnline) throw new Error('offline');
                if (charId === 'system_probe') return [];
                const list = officialStore
                    .filter((m) => m.character_id === charId)
                    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
                return list.slice(offset, offset + limit);
            },
            createOrUpdate: async (items) => {
                if (!officialOnline) throw new Error('offline');
                createCalls.push(items);
                const saved = [];
                for (const item of items) {
                    const rec = { ...item, id: item.id > 0 ? item.id : nextOfficialId++ };
                    officialStore.push(rec);
                    saved.push(rec);
                }
                return saved;
            },
        },
    };
    if (supportsDelete) {
        sdk.memories.delete = async (ids) => {
            deleteCalls.push(ids);
            const removed = [];
            for (const id of ids) {
                const idx = officialStore.findIndex((m) => m.id === id);
                if (idx >= 0) {
                    officialStore.splice(idx, 1);
                    removed.push(id);
                }
            }
            return removed;
        };
    }

    return { sdk, officialStore, fallbackStore, createCalls, deleteCalls };
}

function resetRouter() {
    MemoryRouter.layla = null;
    MemoryRouter.isOfficialActive = false;
    MemoryRouter.initialized = false;
    MemoryRouter.initPromise = null;
}

test('formatCanonicalMemoryText handles solo, group, location cleanup, and idempotency', () => {
    const solo = formatCanonicalMemoryText({
        charName: 'Raevi',
        location: 'Roundclaw Arcade!',
        text: 'We beat the house record at 2am.',
    });
    assert.equal(solo, '( Raevi • Roundclaw Arcade ) »We beat the house record at 2am.«');
    assert.equal(isCanonicalMemoryFormat(solo), true);
    assert.equal(formatCanonicalMemoryText({ charName: 'Raevi', location: 'Other', text: solo }), solo);

    const group = formatCanonicalMemoryText({
        charName: 'Raevi',
        otherNames: ['Mika', 'Raevi', 'Kana'],
        userName: 'James',
        location: 'NONE',
        text: '"Shared ramen after the boss raid."',
    });
    assert.equal(group, '( Raevi with Mika, Kana, James • Around ) »Shared ramen after the boss raid.«');
});

test('getAllMemories merges Layla + SQLite without doubling and prefers canonical format', async () => {
    resetRouter();
    const { sdk } = createFakeLayla({
        official: [
            {
                id: 42,
                character_id: 'raevi',
                rawText: '( Raevi • Arcade ) »Beat the retro fighter at 2am and stole his pin.«',
                summary: '( Raevi • Arcade ) »Beat the retro fighter at 2am and stole his pin.«',
                timestamp: 2000,
            },
            {
                id: 43,
                character_id: 'raevi',
                rawText: '( Raevi • Cafe ) »Tried matcha latte together.«',
                summary: '( Raevi • Cafe ) »Tried matcha latte together.«',
                timestamp: 3000,
            },
        ],
        fallback: [
            {
                id: 'mem_legacy',
                waifuId: 'raevi',
                summary: 'Beat the retro fighter at 2am and stole his pin.',
                timestamp: 1500,
            },
            {
                id: 'mem_local_only',
                waifuId: 'raevi',
                summary: '( Raevi • Rooftop ) »Watched neon rain fall over the alley.«',
                timestamp: 4000,
            },
        ],
    });
    await MemoryRouter.initialize(sdk);
    const merged = await MemoryRouter.getAllMemories('raevi');

    assert.equal(merged.length, 3);
    assert.equal(merged[0].summary, '( Raevi • Rooftop ) »Watched neon rain fall over the alley.«');
    assert.equal(merged[0].source, 'sqlite');

    const deduped = merged.find((m) => m.laylaId === 42);
    assert.ok(deduped);
    assert.equal(deduped.fallbackId, 'mem_legacy');
    assert.equal(deduped.source, 'both');
    assert.equal(deduped.summary, '( Raevi • Arcade ) »Beat the retro fighter at 2am and stole his pin.«');
});

test('syncMemoriesForCharacter backfills both ways without duplicating and preserves pinned/keywords', async () => {
    resetRouter();
    const { sdk, officialStore, fallbackStore, createCalls } = createFakeLayla({
        official: [
            {
                id: 7,
                character_id: 'raevi',
                rawText: '( Raevi • Arcade ) »Won the arcade trophy together.«',
                summary: '( Raevi • Arcade ) »Won the arcade trophy together.«',
                timestamp: 5000,
            },
        ],
        fallback: [
            {
                id: 'mem_sqlite_only',
                waifuId: 'raevi',
                summary: '( Raevi • Kitchen ) »Made late-night miso ramen.«',
                timestamp: 6000,
            },
        ],
    });
    await MemoryRouter.initialize(sdk);

    const synced = await MemoryRouter.syncMemoriesForCharacter('raevi', [
        {
            id: 'inbox_pin',
            fact: 'Won the arcade trophy together.',
            keywords: ['arcade', 'trophy'],
            pinned: true,
            ts: 5000,
        },
        {
            id: 'inbox_soulsync',
            fact: '( Raevi • Pier ) »Promised to return for fireworks.«',
            keywords: ['fireworks'],
            ts: 7000,
        },
    ], { pushLocalToLayla: true, sessionId: 'chat_raevi', waifuName: 'Raevi' });

    assert.equal(synced.length, 3);
    // Layla-only memory was backfilled into fallback_ltm
    assert.ok(fallbackStore.some((r) => r.id === 'layla_7'));
    // SoulSync-only memory was backfilled into fallback_ltm
    assert.ok(fallbackStore.some((r) => r.summary.includes('fireworks')));
    // Only the 2 missing local memories were pushed up to Layla (no double-push of #7)
    assert.equal(createCalls.length, 1);
    assert.equal(createCalls[0].length, 2);
    assert.equal(officialStore.length, 3);
    // Pinned + keywords carried over onto the canonical merged record
    const trophy = synced.find((m) => m.laylaId === 7);
    assert.equal(trophy.pinned, true);
    assert.deepEqual(trophy.keywords.sort(), ['arcade', 'trophy']);
});

test('deleteMemory removes matching records from both SQLite fallback_ltm and Layla LTM', async () => {
    resetRouter();
    const { sdk, officialStore, fallbackStore, deleteCalls } = createFakeLayla({
        official: [
            {
                id: 55,
                character_id: 'raevi',
                rawText: '( Raevi • Diner ) »Ordered extra fries.«',
                summary: '( Raevi • Diner ) »Ordered extra fries.«',
                timestamp: 1000,
            },
        ],
        fallback: [
            { id: 'mem_1', waifuId: 'raevi', summary: '( Raevi • Diner ) »Ordered extra fries.«', timestamp: 1000 },
            { id: 'mem_2', waifuId: 'raevi', summary: 'Ordered extra fries.', timestamp: 900 },
        ],
    });
    await MemoryRouter.initialize(sdk);
    const res = await MemoryRouter.deleteMemory('raevi', {
        id: 'mem_1',
        fallbackId: 'mem_1',
        laylaId: 55,
        summary: '( Raevi • Diner ) »Ordered extra fries.«',
    });

    assert.equal(res.laylaDeleted, 1);
    assert.deepEqual(deleteCalls, [[55]]);
    assert.equal(officialStore.length, 0);
    assert.equal(fallbackStore.length, 0);
});
