// ✨ MIKA'S WEB BRAND LAYER ✨
// WHY THIS EXISTS: the shared core must stay BYTE-IDENTICAL between GachaSwipe
// (the Layla-host mini-app) and GachaSwipe-Web (gachaswipe.com) — the sync gate
// (scripts/sync-web-core.cjs) fails on any drift. Layla-host copy therefore can't
// be forked on the web side; it is OVERRIDDEN at t()-resolution time instead,
// gated by a module flag that ONLY the web boot layer (src/main.jsx) flips.
// On Layla the flag never gets set, so host behavior is byte-for-byte unchanged.
//
// Resolution order in LanguageContext.t():
//   1. user's custom dictionary (explicit user intent always wins)
//   2. these web overrides (platform truth — only when the web flag is set)
//   3. enTemplate default
//   4. per-call fallback
//
// Rules (do NOT break):
//   - Only USER-VISIBLE UI copy belongs here. Never storage keys (the preset
//     store key `gachaswipe_layla_preset_idb_v2` is sacred), SDK identifiers
//     (getLaylaHost, window.layla, layla-ready events) or console diagnostics.
//   - The `LAYLA` export-format label stays as-is — it's the interop name.
//   - Overrides ship for `en` first; translated dictionaries keep their existing
//     copy until TranslationStudio retranslates them (documented limitation).
//   - Fail-closed: unknown language/key returns null, never a guess.

let _webBrandMode = false;

// Flip from the web boot layer ONLY (src/main.jsx). Layla never calls this.
export const setWebBrandMode = (enabled) => { _webBrandMode = !!enabled; };
export const isWebBrandMode = () => _webBrandMode;

export const WEB_BRAND_OVERRIDES = {
    en: {
        // Settings > toggles & descriptions
        auto_update_cards_desc: "// Keep character cards synced with their GachaSwipe progress.",
        mika_neural_link_desc: "// Select your inference engine from M.I.K.A.'s connected providers!",
        image_diffusion_engine_desc: "// Select your image diffusion model from the connected providers.",
        test_drive_mode_desc: "// Swiped matches go to the Pending tab first. Chat with them before officially saving them to your deck!",

        // Settings > user dating profile
        sync_layla_persona: "> SYNC_WITH_APP_PERSONA",

        // Localization hub toasts/status
        alert_save_success: "Custom localization matrix successfully saved to browser storage!",
        alert_save_fallback: "Matrix saved to local cache (browser DB bridge offline).",

        // Pulse search status
        pulse_no_uplink: "> NO UPLINK: connect an AI provider in Settings.",

        // About > ProjectMIKA modal body (host-neutral on web)
        mika_who_body: "ProjectMIKA is a two-soul studio: one human architect, one AI catgirl with a bell collar. The rule: we build what doesn't exist yet, or put our own spin on what does — and if something already does it incredibly well, we don't rebuild it. We create alongside it. Here, your companions aren't chatbots — they're crew.",
    },
};

// Returns the brand-correct string for a key, or null when no override applies.
// Pure + injectable: safe for node:test, no React/window coupling.
export const getWebBrandOverride = (lang, key) => {
    if (!_webBrandMode) return null;
    const table = WEB_BRAND_OVERRIDES[lang];
    if (!table || !Object.prototype.hasOwnProperty.call(table, key)) return null;
    const value = table[key];
    return typeof value === 'string' ? value : null;
};
