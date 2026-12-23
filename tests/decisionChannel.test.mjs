/**
 * ✨ MIKA'S DECISION-MODEL CHANNEL TEST SUITE (v2.7.95) ✨
 *
 * Plain `node --test` — ZERO new dependencies. Verifies src/utils/decisionChannel.js:
 * the boot-once probe (surface missing / old host rejection / mini-app absent / armed +
 * memoized), confidence thresholds and fail-closed validators for every kind, cooldowns,
 * the max_options guard, and the never-throw contract. Every failure path must resolve
 * { ok: false, error } so the caller keeps its legacy OOB path.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    initDecisionCapability,
    probeDecisionModel,
    askDecision,
    isDecisionAvailable,
    getDecisionStatus,
    DECISION_KINDS,
    DECISION_THRESHOLDS,
} from '../src/utils/decisionChannel.js';

const ARMED_STATUS = { available: true, provider: 'THX-01', local: true, max_options: 8, max_input_tokens: 1200 };

function armedClient(answersByQuestion, statusObj = ARMED_STATUS) {
    const calls = [];
    let statusCalls = 0;
    const client = {
        classifier: {
            decision: {
                async getStatus() { statusCalls += 1; return statusObj; },
                async make(request, options) {
                    calls.push({ request, options });
                    return { model: 'test-decision', answers: answersByQuestion(request) };
                },
            },
        },
    };
    return { client, calls, statusCalls: () => statusCalls };
}

async function armWith(answersByQuestion, statusObj) {
    const h = armedClient(answersByQuestion, statusObj);
    initDecisionCapability(h.client);
    await probeDecisionModel();
    return h;
}

test('unprobed / unavailable ask never throws and fails closed', async () => {
    initDecisionCapability(null);
    assert.equal(isDecisionAvailable(), false);
    const res = await askDecision('positionPregate', { recentExcerpt: 'hi' });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'unavailable');
    assert.ok(Number.isFinite(res.latencyMs));
});

test('probe: missing SDK surface → sdk_missing', async () => {
    initDecisionCapability({});
    const st = await probeDecisionModel();
    assert.equal(st.state, 'unavailable');
    assert.equal(st.reason, 'sdk_missing');
    assert.equal(isDecisionAvailable(), false);
});

test('probe: old host rejection → host_unsupported', async () => {
    initDecisionCapability({
        classifier: { decision: { getStatus: async () => { throw new Error('unknown command'); }, make: async () => ({}) } },
    });
    const st = await probeDecisionModel();
    assert.equal(st.state, 'unavailable');
    assert.equal(st.reason, 'host_unsupported');
});

test('probe: mini-app absent → not_installed', async () => {
    initDecisionCapability({
        classifier: { decision: { getStatus: async () => ({ available: false, provider: '', local: false, max_options: 0, max_input_tokens: 0 }), make: async () => ({}) } },
    });
    const st = await probeDecisionModel();
    assert.equal(st.state, 'unavailable');
    assert.equal(st.reason, 'not_installed');
});

test('probe: armed + memoized — one getStatus per session', async () => {
    const h = await armWith(() => ({ intimate: { type: 'noul', noul: 0.1 } }));
    const a = getDecisionStatus();
    const b = await probeDecisionModel();
    assert.equal(a.state, 'armed');
    assert.equal(a.available, true);
    assert.equal(a.provider, 'THX-01');
    assert.equal(a.local, true);
    assert.equal(a.maxOptions, 8);
    assert.equal(a.maxInputTokens, 1200);
    assert.equal(isDecisionAvailable(), true);
    assert.equal(h.statusCalls(), 1, 'getStatus must be called exactly once per session');
    assert.equal(a, b);
});

test('positionPregate: thresholds gate confidence, state is excerpt-bounded', async () => {
    const run = async (noul) => {
        const h = await armWith(() => ({ intimate: { type: 'noul', noul } }));
        return { res: await askDecision('positionPregate', { recentExcerpt: 'x'.repeat(2000) }), h };
    };
    const no = await run(0.1);
    assert.equal(no.res.ok, true);
    assert.deepEqual(no.res.data, { intimate: false });
    assert.equal(no.h.calls[0].request.questions.intimate.type, 'noul');
    assert.ok(no.h.calls[0].request.state.length < 600, 'state stays small — host drops oversized tails');
    const mid = await run(0.5);
    assert.equal(mid.res.ok, false);
    assert.equal(mid.res.error, 'below_threshold');
    const yes = await run(0.95);
    assert.equal(yes.res.ok, true);
    assert.deepEqual(yes.res.data, { intimate: true });
    const junk = await run(undefined);
    assert.equal(junk.res.ok, false);
    assert.equal(junk.res.error, 'below_threshold');
});

test('cooldown: a rapid second ask of the same kind is refused without hitting the host', async () => {
    const h = await armWith(() => ({ intimate: { type: 'noul', noul: 0.05 } }));
    const first = await askDecision('positionPregate', { recentExcerpt: 'x' });
    assert.equal(first.ok, true);
    const second = await askDecision('positionPregate', { recentExcerpt: 'x' });
    assert.equal(second.ok, false);
    assert.equal(second.error, 'cooldown');
    assert.equal(h.calls.length, 1);
});

test('locationReconcile: only a confident "same" is taken; canonical rides the hint', async () => {
    const run = async (answer) => {
        await armWith(() => ({ reconcile: answer }));
        return askDecision('locationReconcile', {
            ping: 'arcade', schedPlace: 'Arcade Bar', canonicalHint: 'Arcade Bar', recentExcerpt: 'x',
        });
    };
    const same = await run({ type: 'choice', choice: 'same', confidence: 0.92, probabilities: { same: 0.92, different: 0.05, unclear: 0.03 } });
    assert.equal(same.ok, true);
    assert.deepEqual(same.data, { verdict: 'same', canonical: 'Arcade Bar' });
    const different = await run({ type: 'choice', choice: 'different', confidence: 0.9 });
    assert.equal(different.ok, false, 'different needs the OOB judge to author a canonical name');
    const low = await run({ type: 'choice', choice: 'same', confidence: 0.5 });
    assert.equal(low.ok, false);
    assert.equal(low.error, 'below_threshold');
});

test('locationArbiter: offers canonical places + other, accepts only an offered confident pick', async () => {
    const places = ['Arcade Bar', 'Home', 'Bakery', 'Arcade Bar'];
    const run = async (answer, statusObj) => {
        const h = await armWith(() => ({ location: answer }), statusObj);
        const res = await askDecision('locationArbiter', { recentExcerpt: 'x', places, scheduleHint: 'Home' });
        return { res, h };
    };
    const pick = await run({ type: 'choice', choice: 'Bakery', confidence: 0.88 });
    assert.equal(pick.res.ok, true);
    assert.deepEqual(pick.res.data, { location: 'Bakery' });
    const asked = pick.h.calls[0].request.questions.location.criteria;
    assert.ok(asked['Bakery'] && asked['Home'] && asked['Arcade Bar'] && asked['other']);
    assert.equal(Object.keys(asked).length, 4, 'deduped 3 places + other');
    const other = await run({ type: 'choice', choice: 'other', confidence: 0.99 });
    assert.equal(other.res.ok, false, 'other falls back to the OOB arbiter');
    const low = await run({ type: 'choice', choice: 'Home', confidence: 0.4 });
    assert.equal(low.res.ok, false);
    const foreign = await run({ type: 'choice', choice: 'Moon Base', confidence: 0.99 });
    assert.equal(foreign.res.ok, false, 'a place we never offered is rejected');
});

test('locationArbiter: no vocabulary → no_options; max_options caps the offered list', async () => {
    const h = await armWith(() => ({ location: { type: 'choice', choice: 'X', confidence: 0.9 } }));
    const empty = await askDecision('locationArbiter', { recentExcerpt: 'x', places: [] });
    assert.equal(empty.ok, false);
    assert.equal(empty.error, 'no_options');
    assert.equal(h.calls.length, 0, 'nothing left the app');
    // max_options 3 → at most 2 places + 'other'
    const tightStatus = { available: true, provider: 'X', local: true, max_options: 3, max_input_tokens: 500 };
    const h2 = await armWith(() => ({ location: { type: 'choice', choice: 'Home', confidence: 0.9 } }), tightStatus);
    const ok = await askDecision('locationArbiter', { recentExcerpt: 'x', places: ['Home', 'Bakery', 'Gym', 'Lake'] });
    assert.equal(ok.ok, true, 'offered place within the cap is accepted');
    const criteria = h2.calls[0].request.questions.location.criteria;
    assert.equal(Object.keys(criteria).length, 3, '2 capped places + other');
    // A place capped OUT was never offered → rejected even at max confidence
    await armWith(() => ({ location: { type: 'choice', choice: 'Gym', confidence: 0.99 } }), tightStatus);
    const capped = await askDecision('locationArbiter', { recentExcerpt: 'x', places: ['Home', 'Bakery', 'Gym', 'Lake'] });
    assert.equal(capped.ok, false);
});

test('host errors, malformed replies, and unknown kinds all fail closed and never throw', async () => {
    const rejecting = {
        classifier: {
            decision: {
                getStatus: async () => ARMED_STATUS,
                make: async () => { throw new Error('model crashed'); },
            },
        },
    };
    initDecisionCapability(rejecting);
    await probeDecisionModel();
    const crashed = await askDecision('positionPregate', { recentExcerpt: 'x' });
    assert.equal(crashed.ok, false);
    assert.equal(crashed.error, 'model crashed');
    await armWith(() => null); // answers: null
    const malformed = await askDecision('positionPregate', { recentExcerpt: 'x' });
    assert.equal(malformed.ok, false);
    assert.equal(malformed.error, 'below_threshold');
    await armWith(() => ({}));
    const unknown = await askDecision('no_such_kind', {});
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error, 'unknown_kind');
});

test('moodTick: score maps to the heat ladder, gated by confidence', async () => {
    const run = async (answer) => {
        await armWith(() => ({ heat: answer }));
        return askDecision('moodTick', { charName: 'Aria', recentExcerpt: 'x' });
    };
    const ok = await run({ type: 'score', score: 2.6, confidence: 0.8 });
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.data, { heat: 'Heated' });
    const clamp = await run({ type: 'score', score: 9, confidence: 0.8 });
    assert.deepEqual(clamp.data, { heat: 'Feverish' });
    const low = await run({ type: 'score', score: 1, confidence: 0.5 });
    assert.equal(low.ok, false);
    assert.equal(low.error, 'below_threshold');
    const junk = await run({ type: 'noul', noul: 0.9 });
    assert.equal(junk.ok, false);
    // Request shape: score over the 5-level ladder, state excerpt-bounded
    const h = await armWith(() => ({ heat: { type: 'score', score: 0, confidence: 0.9 } }));
    await askDecision('moodTick', { charName: 'Aria', recentExcerpt: 'y'.repeat(2000) });
    const q = h.calls[0].request.questions.heat;
    assert.equal(q.type, 'score');
    assert.equal(q.criteria.length, 5);
    assert.ok(h.calls[0].request.state.length < 600);
});

test('photoConsent: confident noul ≥ 0.85 warrants, below fails closed', async () => {
    const run = async (noul) => {
        await armWith(() => ({ warrant: { type: 'noul', noul } }));
        return askDecision('photoConsent', { charName: 'Aria', userName: 'Master', recentExcerpt: 'x' });
    };
    const yes = await run(0.92);
    assert.equal(yes.ok, true);
    assert.deepEqual(yes.data, { warrant: true });
    const low = await run(0.6);
    assert.equal(low.ok, false);
    assert.equal(low.error, 'below_threshold');
    const junk = await run(undefined);
    assert.equal(junk.ok, false);
});

test('kind registry surface: thresholds are conservative and every kind has build + validate', () => {
    assert.ok(DECISION_THRESHOLDS.positionIntimateNo < 0.5, 'confident-no floor is strict');
    assert.ok(DECISION_THRESHOLDS.locationSameChoice >= 0.7, 'same-place snap needs high confidence');
    for (const [name, spec] of Object.entries(DECISION_KINDS)) {
        assert.equal(typeof spec.build, 'function', `${name}.build`);
        assert.equal(typeof spec.validate, 'function', `${name}.validate`);
        assert.ok(spec.cooldownMs > 0, `${name}.cooldownMs`);
        assert.ok(spec.timeoutMs > 0, `${name}.timeoutMs`);
    }
});

