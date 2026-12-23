/**
 * ✨ MIKA'S MEMORY HYGIENE TEST SUITE (v2.7.97) ✨
 *
 * Plain `node --test` — ZERO new dependencies. Verifies src/utils/memoryHygiene.js:
 * duplicate grouping with oldest-kept semantics, pagination + per-character fault
 * isolation in the dry scan, idempotent purge via memories.delete, and the never-throw
 * unsupported paths. Nothing here may ever propose a non-duplicate for deletion.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    findDuplicateMemories,
    scanDuplicateMemories,
    purgeDuplicateMemories,
} from '../src/utils/memoryHygiene.js';

const norm = (t) => String(t || '').toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();

test('findDuplicateMemories: groups by normalized text, keeps the OLDEST, never touches uniques', () => {
    const memories = [
        { id: 1, rawText: 'She loves the arcade bar!', timestamp: 300 },
        { id: 2, rawText: 'she loves the arcade bar', timestamp: 100 },
        { id: 3, rawText: 'Totally unrelated memory', timestamp: 200 },
        { id: 4, rawText: 'SHE LOVES THE ARCADE BAR!!!', timestamp: 500 },
    ];
    const res = findDuplicateMemories(memories, norm);
    assert.equal(res.groups.length, 1);
    assert.equal(res.groups[0].keep.id, 2, 'oldest survives');
    assert.deepEqual(res.groups[0].duplicates.map((m) => m.id).sort(), [1, 4]);
    assert.deepEqual([...res.duplicateIds].sort(), [1, 4]);
    assert.equal(res.duplicateCount, 2);
    assert.ok(!res.duplicateIds.includes(3), 'a unique memory is never proposed for deletion');
});

test('findDuplicateMemories: empty/norm-less records are skipped; no duplicates = empty result', () => {
    const res = findDuplicateMemories([
        { id: 1, rawText: '', timestamp: 1 },
        { id: 2, rawText: '!!!', timestamp: 2 },
        { id: 3, rawText: 'unique thing', timestamp: 3 },
    ], norm);
    assert.equal(res.groups.length, 0);
    assert.equal(res.duplicateIds.length, 0);
    const junk = findDuplicateMemories(null, norm);
    assert.equal(junk.duplicateCount, 0);
});

function mockClient({ lists = {}, onDelete } = {}) {
    const deleteCalls = [];
    return {
        deleteCalls,
        memories: {
            async list(characterId, offset = 0, range = 500) {
                const full = lists[characterId] || [];
                return full.slice(offset, offset + range);
            },
            async delete(ids) {
                deleteCalls.push(ids);
                if (onDelete) return onDelete(ids);
                return ids;
            },
        },
    };
}

test('scanDuplicateMemories: scans every roster character and faults isolate per character', async () => {
    const client = mockClient({
        lists: {
            aria: [
                { id: 10, rawText: 'Same memory text', timestamp: 10 },
                { id: 11, rawText: 'Same memory text!', timestamp: 20 },
                { id: 12, rawText: 'Another unique', timestamp: 30 },
            ],
            panko: [
                { id: 20, rawText: 'Only once here', timestamp: 40 },
            ],
        },
    });
    const res = await scanDuplicateMemories(client, ['aria', 'panko', 'broken'], norm);
    assert.equal(res.ok, true);
    assert.equal(res.scanned, 4);
    assert.deepEqual(res.duplicateIds, [11]);
    assert.equal(client.deleteCalls.length, 0, 'a scan never deletes');
});

test('scanDuplicateMemories: one rejecting character does not abort the scan', async () => {
    const client = {
        memories: {
            async list(cid) {
                if (cid === 'broken') throw new Error('host hiccup');
                return [{ id: 1, rawText: 'dup', timestamp: 1 }, { id: 2, rawText: 'dup', timestamp: 2 }];
            },
            async delete(ids) { return ids; },
        },
    };
    const res = await scanDuplicateMemories(client, ['broken', 'aria'], norm);
    assert.equal(res.ok, true);
    assert.deepEqual(res.duplicateIds, [2]);
});

test('purgeDuplicateMemories: deletes only the provided ids; idempotent partial results count honestly', async () => {
    const client = mockClient({ onDelete: (ids) => ids.filter((id) => id !== 99) });
    const res = await purgeDuplicateMemories(client, [11, 99, 11, -3, 'x']);
    assert.equal(res.ok, true);
    assert.deepEqual(client.deleteCalls[0], [11, 99], 'deduped + positive ids only');
    assert.equal(res.deleted, 1, 'host-reported deleted ids are the honest count');
    const empty = await purgeDuplicateMemories(client, []);
    assert.equal(empty.ok, true);
    assert.equal(empty.deleted, 0);
});

test('unsupported surfaces and host errors fail closed, never throw', async () => {
    assert.equal((await scanDuplicateMemories(null, ['aria'], norm)).ok, false);
    assert.equal((await scanDuplicateMemories({ memories: {} }, ['aria'], norm)).ok, false);
    assert.equal((await purgeDuplicateMemories(null, [1])).ok, false);
    const rejecting = {
        memories: {
            async delete() { throw new Error('unknown command'); },
        },
    };
    const res = await purgeDuplicateMemories(rejecting, [1, 2]);
    assert.equal(res.ok, false);
    assert.equal(res.deleted, 0);
    assert.equal(res.error, 'unknown command');
});
