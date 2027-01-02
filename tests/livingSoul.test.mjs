import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeLoreEntry,
    matchLorebookEntries,
    mergeCastSpark,
} from '../src/utils/lorebookEngine.js';
import { arbitrateAutoRecall } from '../src/utils/recallArbiter.js';
import { buildNpcPortraitPrompt, buildFallbackSoulBirthCard } from '../src/utils/soulBirthEngine.js';
import { buildCanonicalSoulCharacterRecord, mergeCanonicalSoulCharacter } from '../src/utils/sync/soulSyncV2.js';
import { DECISION_KINDS, initDecisionCapability, probeDecisionModel, askDecision } from '../src/utils/decisionChannel.js';
import { OOB_VALIDATORS, parseJsonReply } from '../src/utils/oobChannel.js';

describe('GachaSwipe Living Soul port', () => {
    it('supports typed Lorebook entries, Cast Sparks, Recall Arbiter, and Soul Birth helpers', () => {
        const npc = normalizeLoreEntry({
            id: 'npc_1',
            category: 'npc',
            name: 'Vex',
            keys: ['vex'],
            content: 'Subway broker.',
            npcProfile: { coreAppearance: 'green coat, visor' },
        });
        const hit = matchLorebookEntries([npc], [{ role: 'user', content: 'Let us find Vex.' }]);
        assert.equal(hit.matched.length, 1);

        const s1 = mergeCastSpark([], { name: 'Kira', role: 'DJ' });
        const s2 = mergeCastSpark(s1.sparks, { name: 'Kira', currentArc: 'Headlining Friday' });
        assert.ok(s2.promoted);

        const arb = arbitrateAutoRecall({
            loreHits: [{ id: 'l1', text: 'Arcade basement meetup behind the claw machine.' }],
            journalHits: [{ id: 'j1', text: 'I finally beat the claw machine record with them.' }],
            memoryHits: [{ id: 'm1', text: 'We shared strawberry crepes after closing.' }],
            maxTotalChars: 1800,
        });
        assert.equal(arb.lore.length, 1);
        assert.equal(arb.journal.length, 1);
        assert.equal(arb.memories.length, 1);

        assert.ok(buildNpcPortraitPrompt(npc).includes('green coat, visor'));
        assert.equal(buildFallbackSoulBirthCard({ npcEntry: npc, originCharacter: { id: 'o1', name: 'Mika' } }).name, 'Vex');
    });

    it('merges growthTraits, bond, and castSparks non-destructively in soulSyncV2', () => {
        const local = buildCanonicalSoulCharacterRecord({
            character: { id: 'c1', name: 'Mika', growthTraits: ['Bold'], bond: { dynamic: 'Partners' }, updatedAt: 100 },
            castSparks: [{ name: 'Ren', hits: 1, facts: ['Works nights'] }],
        });
        const remote = buildCanonicalSoulCharacterRecord({
            character: { id: 'c1', name: 'Mika', growthTraits: ['Gentle'], bond: { trustTone: 'deep warmth' }, updatedAt: 200 },
            castSparks: [{ name: 'Ren', hits: 2, facts: ['Brewmaster'] }],
        });
        const merged = mergeCanonicalSoulCharacter(local, remote);
        assert.deepEqual(merged.identity.growthTraits, ['Bold', 'Gentle']);
        assert.equal(merged.identity.bond.dynamic, 'Partners');
        assert.equal(merged.identity.bond.trustTone, 'deep warmth');
        assert.equal(merged.castSparks.length, 1);
        assert.equal(merged.castSparks[0].hits, 2);
        assert.ok(merged.castSparks[0].facts.includes('Works nights'));
        assert.ok(merged.castSparks[0].facts.includes('Brewmaster'));
    });

    it('exposes soulGrowthPregate and castPregate with fail-closed conservative thresholds', async () => {
        assert.ok(DECISION_KINDS.soulGrowthPregate);
        assert.ok(DECISION_KINDS.castPregate);

        let noul = 0.1;
        initDecisionCapability({
            classifier: {
                decision: {
                    async getStatus() {
                        return { available: true, provider: 'mock', local: true, max_options: 12 };
                    },
                    async make(req) {
                        const key = Object.keys(req.questions)[0];
                        return { answers: { [key]: { type: 'noul', noul } } };
                    },
                },
            },
        });
        await probeDecisionModel();

        const sgFalse = await askDecision('soulGrowthPregate', { recentExcerpt: 'ordinary banter' });
        assert.equal(sgFalse.ok, true);
        assert.equal(sgFalse.data.warrant, false);

        noul = 0.88;
        const castTrue = await askDecision('castPregate', { recentExcerpt: 'Kira unlocked the Neon Rooftop.' });
        assert.equal(castTrue.ok, true);
        assert.equal(castTrue.data.warrant, true);

        // Uncertain mid-band fails closed
        initDecisionCapability({
            classifier: {
                decision: {
                    async getStatus() {
                        return { available: true, provider: 'mock', local: true, max_options: 12 };
                    },
                    async make(req) {
                        const key = Object.keys(req.questions)[0];
                        return { answers: { [key]: { type: 'noul', noul: 0.5 } } };
                    },
                },
            },
        });
        await probeDecisionModel();
        const uncertain = await askDecision('castPregate', { recentExcerpt: 'ambiguous' });
        assert.equal(uncertain.ok, false);
        assert.equal(uncertain.error, 'below_threshold');
    });

    it('forgivingly repairs malformed JSON and accepts arrays, aliases, and flat tags in OOB_VALIDATORS.photoTags', () => {
        const repaired = parseJsonReply('<think>thinking...\n```json\n{"outfit": ["oversized shirt", "shorts",], "action": "selfie,\ngrin", "setting": "campsite",}\n```');
        assert.ok(repaired);
        const v = OOB_VALIDATORS.photoTags(repaired);
        assert.ok(v);
        assert.ok(v.outfit.includes('oversized shirt'));
        assert.ok(v.pose.includes('selfie'));
        assert.ok(v.env.includes('campsite'));

        const flat = OOB_VALIDATORS.photoTags({ tags: 'outdoors, forest, campsite, oversized shirt, shorts, selfie pose', rating: 'safe' });
        assert.ok(flat);
        assert.ok(flat.outfit.includes('oversized shirt'));
        assert.ok(flat.env.includes('campsite'));
        assert.equal(OOB_VALIDATORS.photoTags({ outfit: 1, pose: 1, env: 1, deep: 1 }), null);
    });
});
