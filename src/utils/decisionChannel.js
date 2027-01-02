/**
 * ✨ MIKA'S DECISION-MODEL CHANNEL (v2.7.95 — Layla SDK 8.0.x / 8.0-era host) ✨
 *
 * The host's decision model (TypeSafe "System One": a small on-device classifier that
 * answers questions about a text with a probability per option — no text generation)
 * runs OFF the chat lane. Unlike the OOB side-channel, whose asks re-prefill the main
 * conversation on the chat model (the YIELD TO MASTER scar), a decision ask never
 * touches the KV prefix cache and never contends with Master's reply — a fraction of
 * a second, a separate small model.
 *
 * This module is the single choke point for every decision ask:
 *  - capability probe ONCE per session at boot (initDecisionCapability + probeDecisionModel):
 *    feature-detect the SDK surface, then getStatus(). The host implements make_decision
 *    only on 8.0-era (alpha) builds and the user must have the Decision Models mini-app
 *    installed; anything else = unavailable for the whole session. No re-probe timers:
 *    installing the mini-app always means leaving this WebView, so the next boot re-probes.
 *  - per-kind request builders + fail-closed validators with confidence thresholds: an
 *    answer below threshold or malformed is ABSENT (null) — the caller keeps its existing
 *    OOB/legacy path, byte-identical. Never guess, never fail-open.
 *  - per-kind cooldowns + abort timeouts. askDecision() NEVER throws.
 *  - max_options guard: a question with more options than the host reports is skipped
 *    before it leaves the app. State stays small — the host drops the tail of oversized
 *    state, so callers pass only what the question needs.
 *
 * Pure utility — no React, no window at module top level; testable with node:test.
 * The SDK client is injected via initDecisionCapability() from the boot probe.
 */

// ─── Capability ───────────────────────────────────────────────────────────────
let decisionClient = null;
let probePromise = null;
let status = emptyStatus();

function emptyStatus() {
    return { state: 'unprobed', available: false, reason: 'unprobed', provider: '', local: false, maxOptions: 0, maxInputTokens: 0 };
}

// ─── Cooldowns ────────────────────────────────────────────────────────────────
const lastRunAt = new Map();
const DEFAULT_TIMEOUT_MS = 4000;

/**
 * Arms the decision channel. Called once from the boot probe with the live SDK instance.
 * Resets the session state (a re-init = a fresh boot).
 */
export function initDecisionCapability(laylaClient) {
    decisionClient = laylaClient || null;
    probePromise = null;
    status = emptyStatus();
    lastRunAt.clear();
}

function getDecisionResource() {
    if (decisionClient && decisionClient.classifier && decisionClient.classifier.decision) return decisionClient.classifier.decision;
    // Lazy fallback for call sites that run before the boot probe finished.
    if (typeof window !== 'undefined' && window.layla && window.layla.classifier && window.layla.classifier.decision) {
        decisionClient = window.layla;
        return decisionClient.classifier.decision;
    }
    return null;
}

/**
 * Boot-time probe — ONE getStatus() per session, memoized forever (a mini-app install
 * can only happen across an app restart, so there is nothing to re-probe). Never throws.
 * Resolves the status object: { state: 'armed'|'unavailable'|'unprobed', available,
 * reason, provider, local, maxOptions, maxInputTokens }.
 */
export function probeDecisionModel() {
    if (probePromise) return probePromise;
    probePromise = (async () => {
        const resource = getDecisionResource();
        if (!resource || typeof resource.getStatus !== 'function' || typeof resource.make !== 'function') {
            status = { ...emptyStatus(), state: 'unavailable', reason: 'sdk_missing' };
            console.log('[DECISION] Decision channel unavailable (SDK surface missing) — legacy paths only');
            return status;
        }
        try {
            const s = await resource.getStatus();
            if (s && s.available) {
                status = {
                    state: 'armed',
                    available: true,
                    reason: 'ready',
                    provider: String(s.provider || ''),
                    local: Boolean(s.local),
                    maxOptions: Number(s.max_options) > 0 ? Math.floor(Number(s.max_options)) : 0,
                    maxInputTokens: Number(s.max_input_tokens) > 0 ? Math.floor(Number(s.max_input_tokens)) : 0,
                };
                console.log(`[DECISION] Decision channel ARMED ⚡ (${status.provider || 'host model'}${status.local ? ' · on-device' : ''}${status.maxOptions ? ` · max ${status.maxOptions} options` : ''})`);
            } else {
                status = { ...emptyStatus(), state: 'unavailable', reason: 'not_installed', provider: String(s?.provider || '') };
                console.log('[DECISION] No decision model installed (Decision Models mini-app absent) — legacy paths only');
            }
        } catch (err) {
            // Old/stable host builds predate make_decision — the command rejects.
            status = { ...emptyStatus(), state: 'unavailable', reason: 'host_unsupported' };
            console.log(`[DECISION] Decision channel unavailable (${err?.message || err}) — legacy paths only`);
        }
        return status;
    })();
    return probePromise;
}

export function getDecisionStatus() {
    return status;
}

export function isDecisionAvailable() {
    return status.state === 'armed' && status.available === true;
}

// ─── Confidence thresholds ────────────────────────────────────────────────────
// Fail-closed gates: outside these bands the verdict is ABSENT and the legacy path runs.
// Tuned conservative — a small classifier that is unsure must never overrule the OOB judge.
export const DECISION_THRESHOLDS = {
    positionIntimateYes: 0.85, // noul ≥ → confident mid-intimate → OOB judge still authors the directive
    positionIntimateNo: 0.25, // noul ≤ → confident NOT intimate → skip the OOB judge ask entirely
    locationSameChoice: 0.75, // choice confidence ≥ → confident 'same' → instant snap-back
    locationArbiterConf: 0.75, // choice confidence ≥ → confident known place → set it directly
    moodConf: 0.7, // score confidence ≥ → mood ticker fill-in commits the heat word
    consentNoul: 0.85, // noul ≥ → confident narrative photo consent (synthetic verdict; all gates still run)
    soulGrowthYes: 0.72, // noul ≥ → milestone worth journaling / bond update
    soulGrowthNo: 0.25, // noul ≤ → ordinary banter, skip soulGrowth OOB pass
    castYes: 0.72, // noul ≥ → recurring NPC / persistent location appeared
    castNo: 0.25, // noul ≤ → skip castExtract OOB pass
};

// Clean + dedupe the offered place options and cap them to the host's option budget
// (one slot is reserved for 'other'). Shared by locationArbiter's build AND validate so
// the validator only ever accepts a place that was truly offered.
function offeredPlaceOptions(places, maxOptions) {
    const known = [];
    (Array.isArray(places) ? places : []).forEach((p) => {
        const clean = String(p || '').replace(/["*<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 50);
        if (!clean) return;
        if (known.some((k) => k.toLowerCase() === clean.toLowerCase())) return;
        known.push(clean);
    });
    const cap = maxOptions > 0 ? Math.max(0, maxOptions - 1) : 11;
    return known.slice(0, cap);
}

// ─── Ask kinds: System One request builders + fail-closed validators ─────────
// A build() returning null = "cannot ask this" (no usable options) → fail closed.
// A validate() returning null = ABSENT → the caller keeps its existing OOB/legacy path.
export const DECISION_KINDS = {
    // Pre-gate for the POV position engine: confident "not mid-intimate" skips the 20s
    // XML judge ask (same outcome as its <pose_intent>none</pose_intent> reply).
    positionPregate: {
        timeoutMs: 4000,
        cooldownMs: 5000,
        build({ recentExcerpt } = {}) {
            return {
                state: `Recent dialogue:\n${String(recentExcerpt || '').slice(-450)}`,
                questions: {
                    intimate: {
                        type: 'noul',
                        instructions: 'Is this exchange explicitly mid-intimate-act right now (undressing, nudity, or a sex act happening in the scene right now)? Flirting, teasing, hypotheticals, and mere affection are NOT.',
                        criteria: {
                            true: 'the scene happening right now is explicitly sexual / mid-act',
                            false: 'casual, romantic, or flirty — nothing explicit is happening in the scene right now',
                        },
                    },
                },
            };
        },
        validate(answers) {
            const p = Number(answers?.intimate?.noul);
            if (!Number.isFinite(p)) return null;
            if (p >= DECISION_THRESHOLDS.positionIntimateYes) return { intimate: true };
            if (p <= DECISION_THRESHOLDS.positionIntimateNo) return { intimate: false };
            return null; // unsure → ABSENT → the OOB judge decides as today
        },
    },

    // Geofence reconcile fast path: confident 'same' snaps back to the schedule instantly
    // (canonical = the routine's own place, passed in as canonicalHint). 'different' needs
    // an authored canonical name, and 'unclear' is by definition unsure — both fall back
    // to the OOB judge (validator returns null).
    locationReconcile: {
        timeoutMs: 4000,
        cooldownMs: 15000,
        build({ routineProse, schedPlace, ping, recentExcerpt } = {}) {
            const state = [
                routineProse ? `Her weekly routine currently says she would usually be doing: "${String(routineProse).slice(-600)}".` : '',
                schedPlace ? `The routine's place extracts as: "${String(schedPlace).slice(0, 80)}".` : 'The routine names no obvious physical place.',
                `She just reported being at: "${String(ping || '').slice(0, 80)}".`,
                recentExcerpt ? `Recent dialogue:\n${String(recentExcerpt).slice(-700)}` : '',
            ].filter(Boolean).join('\n');
            return {
                state,
                questions: {
                    reconcile: {
                        type: 'choice',
                        instructions: 'Is the reported place the SAME place the routine points to (same building/venue, a sub-location of it, or a shorthand/nickname for it) or a genuinely DIFFERENT place?',
                        criteria: {
                            same: 'the reported place and the routine place are the same venue (same building, a sub-location, or a nickname/shorthand)',
                            different: 'the reported place is genuinely a different place from the routine place',
                            unclear: 'the dialogue genuinely cannot tell',
                        },
                    },
                },
            };
        },
        validate(answers, args) {
            const a = answers?.reconcile;
            if (!a || a.type !== 'choice') return null;
            const choice = String(a.choice || '').toLowerCase();
            const conf = Number(a.confidence);
            if (choice === 'same' && Number.isFinite(conf) && conf >= DECISION_THRESHOLDS.locationSameChoice) {
                const canonical = String(args?.canonicalHint || '').replace(/["*<>]/g, '').replace(/\s+/g, ' ').trim();
                return { verdict: 'same', canonical: canonical.slice(0, 80) };
            }
            return null;
        },
    },

    // Location arbiter fast path: choose among the character's CANONICAL places (the
    // M.E.O.W. routine vocabulary the app already owns). A confident known-place pick is
    // used directly; 'other' or low confidence falls back to the OOB arbiter (which can
    // author a brand-new place name).
    locationArbiter: {
        timeoutMs: 4000,
        cooldownMs: 10000,
        build({ recentExcerpt, places, scheduleHint } = {}) {
            const options = offeredPlaceOptions(places, status.maxOptions);
            if (options.length < 1) return null; // no vocabulary → cannot ask → fail closed to OOB
            const criteria = {};
            options.forEach((p) => { criteria[p] = `the scene is at ${p}`; });
            criteria.other = 'the scene is at a different or unlisted place';
            const stateParts = [];
            if (scheduleHint) stateParts.push(`Her routine suggests she would usually be at: "${String(scheduleHint).slice(0, 80)}".`);
            stateParts.push(`Recent dialogue:\n${String(recentExcerpt || '').slice(-700)}`);
            return {
                state: stateParts.join('\n'),
                questions: {
                    location: {
                        type: 'choice',
                        instructions: 'Where is this scene physically happening right now? Pick the single place that fits the current scene, or "other" if it is a different or unlisted place.',
                        criteria,
                    },
                },
            };
        },
        validate(answers, args) {
            const a = answers?.location;
            if (!a || a.type !== 'choice') return null;
            const choice = String(a.choice || '');
            const conf = Number(a.confidence);
            if (!choice || choice.toLowerCase() === 'other') return null;
            if (!Number.isFinite(conf) || conf < DECISION_THRESHOLDS.locationArbiterConf) return null;
            // The pick must be one of the options we actually offered (the host echoes our own
            // strings — still re-checked: nothing outside the offered vocabulary is accepted).
            if (!offeredPlaceOptions(args?.places, status.maxOptions).includes(choice)) return null;
            return { location: choice };
        },
    },

    // Mood ticker (solo heat fill-in): her reply carried no <heat> tag (drift) — the fast
    // decision model scores the exchange on the five-level heat ladder off the chat lane.
    // Fill-in ONLY: a self-reported <heat> always wins; below-threshold = ABSENT = the
    // last known heat (or cooling) stands.
    moodTick: {
        timeoutMs: 4000,
        cooldownMs: 60000,
        build({ charName, recentExcerpt } = {}) {
            const who = String(charName || 'She').slice(0, 40);
            return {
                state: `Recent dialogue:\n${String(recentExcerpt || '').slice(-450)}`,
                questions: {
                    heat: {
                        type: 'score',
                        instructions: `Where is ${who} on the heat ladder right now, judging from the current exchange and her latest reply?`,
                        criteria: [
                            'Calm — relaxed, cool, casual',
                            'Warm — friendly, affectionate, a little flirty',
                            'Flustered — embarrassed, bashful, stirred up',
                            'Heated — aroused, passionate, intense',
                            'Feverish — overwhelmed, peak arousal',
                        ],
                    },
                },
            };
        },
        validate(answers) {
            const a = answers?.heat;
            if (!a || a.type !== 'score') return null;
            const conf = Number(a.confidence);
            const score = Number(a.score);
            if (!Number.isFinite(conf) || conf < DECISION_THRESHOLDS.moodConf) return null;
            if (!Number.isFinite(score)) return null;
            const levels = ['Calm', 'Warm', 'Flustered', 'Heated', 'Feverish'];
            const idx = Math.min(levels.length - 1, Math.max(0, Math.round(score)));
            return { heat: levels[idx] };
        },
    },

    // Narrative photo consent (opt-in, default OFF): zero in-band photo signal → the fast
    // decision model judges whether a photo moment is narratively happening RIGHT NOW.
    // Confident YES (≥ consentNoul) returns { warrant: true }; the call site feeds it into
    // decideSendsPhoto as a synthetic verdict so every existing consent gate still applies.
    photoConsent: {
        timeoutMs: 4000,
        cooldownMs: 30000,
        build({ charName, userName, recentExcerpt } = {}) {
            const who = String(charName || 'She').slice(0, 40);
            const to = String(userName || 'the user').slice(0, 40);
            return {
                state: `Recent exchange:\n${String(recentExcerpt || '').slice(-450)}`,
                questions: {
                    warrant: {
                        type: 'noul',
                        instructions: `Based on this exchange, would ${who} plausibly send ${to} a photo or selfie RIGHT NOW — she just took or showed something, was asked for one, or is showing off something visual? Plain conversation, flirting, or narration with no camera moment is false.`,
                        criteria: {
                            true: 'a photo moment is narratively happening right now',
                            false: 'no photo moment — plain conversation, no camera moment',
                        },
                    },
                },
            };
        },
        validate(answers) {
            const p = Number(answers?.warrant?.noul);
            if (!Number.isFinite(p)) return null;
            if (p >= DECISION_THRESHOLDS.consentNoul) return { warrant: true };
            return null; // below confidence → ABSENT → no synthetic verdict
        },
    },

    // Living Soul pre-gate: skip expensive soulGrowth OOB pass on ordinary banter.
    soulGrowthPregate: {
        timeoutMs: 4000,
        cooldownMs: 10000,
        build({ recentExcerpt } = {}) {
            return {
                state: `Recent exchange:\n${String(recentExcerpt || '').slice(-650)}`,
                questions: {
                    milestone: {
                        type: 'noul',
                        instructions: 'Did a genuine emotional milestone, vow, confession, new inside joke, or lasting turning point occur in this exchange? Ordinary banter is false.',
                        criteria: {
                            true: 'meaningful milestone worth journaling or updating bond/lore',
                            false: 'ordinary conversation, no lasting milestone',
                        },
                    },
                },
            };
        },
        validate(answers) {
            const p = Number(answers?.milestone?.noul);
            if (!Number.isFinite(p)) return null;
            if (p >= DECISION_THRESHOLDS.soulGrowthYes) return { warrant: true, score: p };
            if (p <= DECISION_THRESHOLDS.soulGrowthNo) return { warrant: false, score: p };
            return null;
        },
    },

    // Living Soul cast/location pre-gate: skip castExtract OOB pass when no named NPC/location appeared.
    castPregate: {
        timeoutMs: 4000,
        cooldownMs: 15000,
        build({ recentExcerpt } = {}) {
            return {
                state: `Recent exchange:\n${String(recentExcerpt || '').slice(-650)}`,
                questions: {
                    cast: {
                        type: 'noul',
                        instructions: 'Did a named recurring side character (NPC) or a distinct persistent named setting/location appear or update in this exchange?',
                        criteria: {
                            true: 'a named NPC or distinct persistent location appeared',
                            false: 'no new or recurring named NPC or location',
                        },
                    },
                },
            };
        },
        validate(answers) {
            const p = Number(answers?.cast?.noul);
            if (!Number.isFinite(p)) return null;
            if (p >= DECISION_THRESHOLDS.castYes) return { warrant: true, score: p };
            if (p <= DECISION_THRESHOLDS.castNo) return { warrant: false, score: p };
            return null;
        },
    },
};

function questionOptionCount(q) {
    if (!q || typeof q !== 'object') return 0;
    if (q.type === 'noul') return 2;
    if (q.type === 'choice') {
        if (Array.isArray(q.criteria)) return q.criteria.length;
        if (q.criteria && typeof q.criteria === 'object') return Object.keys(q.criteria).length;
        return 0;
    }
    if (q.type === 'score') return Array.isArray(q.criteria) ? q.criteria.length : 0;
    return 0;
}

/**
 * Ask the host's decision model one question set (TypeSafe System One format). NEVER throws.
 * Resolves { ok: true, data, latencyMs } on a validated, confident answer, or
 * { ok: false, error, latencyMs } — where every error means "use the legacy path":
 *   unavailable · cooldown · no_options · options_overflow · below_threshold · <host error>
 */
export async function askDecision(kind, args = {}) {
    const t0 = Date.now();
    const done = (res) => ({ latencyMs: Date.now() - t0, ...res });
    const spec = DECISION_KINDS[kind];
    if (!spec) return done({ ok: false, error: 'unknown_kind' });
    if (!isDecisionAvailable()) return done({ ok: false, error: 'unavailable' });
    const resource = getDecisionResource();
    if (!resource) return done({ ok: false, error: 'unavailable' });
    const now = Date.now();
    if (now - (lastRunAt.get(kind) || 0) < spec.cooldownMs) return done({ ok: false, error: 'cooldown' });
    let request = null;
    try {
        request = spec.build(args, status);
    } catch {
        request = null;
    }
    if (!request || !request.questions) return done({ ok: false, error: 'no_options' });
    for (const q of Object.values(request.questions)) {
        if (status.maxOptions > 0 && questionOptionCount(q) > status.maxOptions) {
            return done({ ok: false, error: 'options_overflow' });
        }
    }
    lastRunAt.set(kind, now);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch { } }, spec.timeoutMs || DEFAULT_TIMEOUT_MS) : null;
    try {
        const res = await resource.make(request, controller ? { signal: controller.signal } : undefined);
        const answers = res && typeof res === 'object' ? res.answers : null;
        const data = spec.validate(answers, args);
        if (!data) return done({ ok: false, error: 'below_threshold' });
        return done({ ok: true, data });
    } catch (err) {
        return done({ ok: false, error: String(err?.message || err || 'error') });
    } finally {
        if (timer) clearTimeout(timer);
    }
}


