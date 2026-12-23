/**
 * ✨ MIKA'S RAM RELIEF ENGINE (v2.7.96 — Layla SDK 8.0.x / 8.0-era alpha host) ✨
 *
 * Local models hold a lot of memory while loaded (chat, image generation, video, music).
 * The 8.0-era host exposes `layla.utils.unloadModel()` — it unloads EVERY loaded model so
 * an idle app stops dragging, and the next request that needs a model loads it again.
 *
 * THE TRADEOFF, made deliberate: unloading the chat model WIPES the KV prefix cache
 * (Five Laws #1), so this engine NEVER fires while the user is in a conversation — only
 * after `idleDelayMs` (default 3 min) of zero LLM activity with no chat op running and no
 * OOB ask in flight, decided from caller-supplied idle signals (governor + OOB lane) so
 * this module stays pure and node:test-able.
 *
 * Lifecycle per idle stretch: attemptRamRelief() fires ONCE (unloadedLatch); the latch
 * re-arms automatically the moment the lane gets busy or recent activity appears — no
 * explicit mark-activity calls needed at every send site.
 *
 * Fail-closed: a host without `utils.unloadModel` (older/stable Layla) → host_unsupported,
 * nothing happens. Never throws. Pure utility — no React, no window at module top level.
 */

const DEFAULT_IDLE_DELAY_MS = 180000; // 3 minutes

let reliefClient = null;
let idleDelayMs = DEFAULT_IDLE_DELAY_MS;
let unloadedLatch = false;

/** Arms the engine with the live SDK client. Called once from the boot probe. */
export function initRamRelief(laylaClient) {
    reliefClient = laylaClient || null;
    unloadedLatch = false;
}

/** Tune the idle threshold (tests / future settings). */
export function configureRamRelief({ idleDelayMs: nextDelay } = {}) {
    if (Number.isFinite(nextDelay) && nextDelay >= 0) idleDelayMs = nextDelay;
}

export function getRamReliefDelayMs() {
    return idleDelayMs;
}

function getReliefResource() {
    if (reliefClient && reliefClient.utils && typeof reliefClient.utils.unloadModel === 'function') return reliefClient.utils;
    // Lazy fallback for call sites that run before the boot probe finished.
    if (typeof window !== 'undefined' && window.layla && window.layla.utils && typeof window.layla.utils.unloadModel === 'function') {
        reliefClient = window.layla;
        return reliefClient.utils;
    }
    return null;
}

/** True when the host exposes the unloadModel capability (feature-detect, no version pin). */
export function isRamReliefSupported() {
    return !!getReliefResource();
}

/**
 * Attempt the idle unload. NEVER throws. Resolves { ok, reason?, latencyMs }.
 * Every non-ok reason means "do nothing, the current state stands":
 *   disabled · host_unsupported · llm_busy · oob_busy · not_idle · already_unloaded · <host error>
 */
export async function attemptRamRelief({ enabled = true, llmBusy = false, msSinceLastLlmEnd = 0, oobIdle = true } = {}) {
    const t0 = Date.now();
    const done = (res) => ({ latencyMs: Date.now() - t0, ...res });
    if (enabled === false) return done({ ok: false, reason: 'disabled' });
    if (llmBusy) { unloadedLatch = false; return done({ ok: false, reason: 'llm_busy' }); }
    if (!oobIdle) { unloadedLatch = false; return done({ ok: false, reason: 'oob_busy' }); }
    if (msSinceLastLlmEnd > 0 && msSinceLastLlmEnd < idleDelayMs) { unloadedLatch = false; return done({ ok: false, reason: 'not_idle' }); }
    const resource = getReliefResource();
    if (!resource) return done({ ok: false, reason: 'host_unsupported' });
    if (unloadedLatch) return done({ ok: false, reason: 'already_unloaded' });
    try {
        await resource.unloadModel();
        unloadedLatch = true;
        return done({ ok: true });
    } catch (err) {
        return done({ ok: false, reason: String(err?.message || err || 'error') });
    }
}
