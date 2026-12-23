/**
 * ✨ MIKA'S RAM RELIEF TEST SUITE (v2.7.96) ✨
 *
 * Plain `node --test` — ZERO new dependencies. Verifies src/utils/ramRelief.js: capability
 * feature-detect (host_unsupported), the idle gates (llm_busy / oob_busy / not_idle), the
 * disabled toggle, the once-per-idle-stretch latch + re-arm on activity, the
 * msSinceLastLlmEnd=0 (no LLM op this session) allowance, and the never-throw contract.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    initRamRelief,
    configureRamRelief,
    getRamReliefDelayMs,
    isRamReliefSupported,
    attemptRamRelief,
} from '../src/utils/ramRelief.js';

function reliefClient(onUnload) {
    const state = { calls: 0 };
    const client = {
        utils: {
            async unloadModel() {
                state.calls += 1;
                if (onUnload) return onUnload(state.calls);
                return undefined;
            },
        },
    };
    return { client, state };
}

test('no client / client without unloadModel → host_unsupported, never throws', async () => {
    initRamRelief(null);
    configureRamRelief({ idleDelayMs: 60000 });
    assert.equal(isRamReliefSupported(), false);
    const noClient = await attemptRamRelief({ msSinceLastLlmEnd: 999999 });
    assert.equal(noClient.ok, false);
    assert.equal(noClient.reason, 'host_unsupported');
    initRamRelief({ utils: {} });
    const noMethod = await attemptRamRelief({ msSinceLastLlmEnd: 999999 });
    assert.equal(noMethod.ok, false);
    assert.equal(noMethod.reason, 'host_unsupported');
});

test('idle gates: llm_busy, oob_busy, not_idle and disabled all refuse without calling unloadModel', async () => {
    const h = reliefClient();
    initRamRelief(h.client);
    configureRamRelief({ idleDelayMs: 60000 });
    assert.equal(isRamReliefSupported(), true);
    const busy = await attemptRamRelief({ llmBusy: true, msSinceLastLlmEnd: 999999 });
    assert.equal(busy.reason, 'llm_busy');
    const oob = await attemptRamRelief({ oobIdle: false, msSinceLastLlmEnd: 999999 });
    assert.equal(oob.reason, 'oob_busy');
    const warm = await attemptRamRelief({ msSinceLastLlmEnd: 1000 });
    assert.equal(warm.reason, 'not_idle');
    const off = await attemptRamRelief({ enabled: false, msSinceLastLlmEnd: 999999 });
    assert.equal(off.reason, 'disabled');
    assert.equal(h.state.calls, 0, 'no gate failure may reach the host');
});

test('idle + supported → unloads exactly once per idle stretch (latch), re-arms on activity', async () => {
    const h = reliefClient();
    initRamRelief(h.client);
    configureRamRelief({ idleDelayMs: 60000 });
    const first = await attemptRamRelief({ msSinceLastLlmEnd: 120000, oobIdle: true });
    assert.equal(first.ok, true);
    assert.equal(h.state.calls, 1);
    const again = await attemptRamRelief({ msSinceLastLlmEnd: 999999, oobIdle: true });
    assert.equal(again.ok, false);
    assert.equal(again.reason, 'already_unloaded');
    assert.equal(h.state.calls, 1, 'second idle attempt in the same stretch never re-fires');
    // Activity appears → the latch re-arms → the next idle stretch unloads again.
    const busy = await attemptRamRelief({ llmBusy: true, msSinceLastLlmEnd: 999999 });
    assert.equal(busy.reason, 'llm_busy');
    const second = await attemptRamRelief({ msSinceLastLlmEnd: 120000, oobIdle: true });
    assert.equal(second.ok, true);
    assert.equal(h.state.calls, 2);
});

test('msSinceLastLlmEnd = 0 (no chat op this session) still allows unloading', async () => {
    const h = reliefClient();
    initRamRelief(h.client);
    configureRamRelief({ idleDelayMs: 60000 });
    const res = await attemptRamRelief({ msSinceLastLlmEnd: 0, oobIdle: true });
    assert.equal(res.ok, true);
    assert.equal(h.state.calls, 1);
});

test('host rejection fails closed with the error reason and keeps the latch clear', async () => {
    const h = reliefClient(() => { throw new Error('unknown command'); });
    initRamRelief(h.client);
    configureRamRelief({ idleDelayMs: 60000 });
    const res = await attemptRamRelief({ msSinceLastLlmEnd: 120000, oobIdle: true });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'unknown command');
    // A failed unload must not latch — a later idle attempt may retry.
    const retry = await attemptRamRelief({ msSinceLastLlmEnd: 120000, oobIdle: true });
    assert.equal(retry.ok, false);
    assert.equal(h.state.calls, 2);
});

test('configureRamRelief tunes the idle threshold and ignores junk', () => {
    configureRamRelief({ idleDelayMs: 5000 });
    assert.equal(getRamReliefDelayMs(), 5000);
    configureRamRelief({ idleDelayMs: 'nope' });
    assert.equal(getRamReliefDelayMs(), 5000);
    configureRamRelief({ idleDelayMs: 180000 });
    assert.equal(getRamReliefDelayMs(), 180000);
});
