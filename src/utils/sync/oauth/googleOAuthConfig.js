/**
 * ✨ MIKA'S GOOGLE OAUTH CONFIG ✨
 *
 * WHY: the client ID is the ONE value only Master can mint (Google Cloud
 * Console chore), and shipping a half-configured sync must fail LOUD with
 * instructions — never a mystery 400 from Google.
 *
 * TWO PROJECTS, per Google's own dev-vs-prod rule. Walkthrough:
 *
 * ▸ STEP A — DEV project (drives TODAY'S live round-trip gate; ~6 min)
 *   1. console.cloud.google.com → new project ("GachaSwipe-Dev")
 *   2. APIs & Services → Library → enable "Google Drive API"
 *   3. OAuth onboarding → choose "Personal mode" — no verification, no
 *      warning screens, YOUR Google account only. (One-time choice: it can
 *      never be converted to External — which is exactly why it stays dev.)
 *   4. Credentials → Create credentials → OAuth client ID →
 *      application type: "TVs and Limited Input devices"
 *   5. In the app console (no rebuild, no file edit):
 *        globalThis.__GS_DRIVE_CLIENT_ID__ = '<dev-id>.apps.googleusercontent.com'
 *
 * ▸ STEP B — PROD project (required before the community connects; ~15 min + review)
 *   1. Second project ("GachaSwipe") → enable "Google Drive API"
 *   2. OAuth consent screen → "External" → branding:
 *      name GachaSwipe · homepage https://gachaswipe.com ·
 *      privacy https://gachaswipe.com/privacy.html · logo · domain
 *   3. Credentials → OAuth client ID → "TVs and Limited Input devices"
 *   4. Consent screen → "Publish app" → submit for verification.
 *      drive.file is NON-sensitive ⇒ STREAMLINED review: NO security
 *      assessment, NO fee. The 100-user Testing cap disappears the moment
 *      production status lands — no per-user approval, ever.
 *   5. Paste the PROD client ID below (public value, safe to commit — the
 *      device-code flow carries NO client secret).
 *
 * Scope: drive.file — the app only ever sees files IT created. Vault files
 * live in a visible "GachaSwipe Vault" folder in the user's own Drive.
 */
import { OAuthError } from './googleOAuth.js';

export const GOOGLE_OAUTH = {
    // DEV project ("GachaSwipe-Dev", Personal mode) — installed 2026-12-11 for the
    // live round-trip gate. Swap this for the PROD client ID once the streamlined
    // verification lands (STEP B in the banner above). Public value; the
    // device-code flow has no client secret.
    clientId: '443394928388-nr6vf3vgetut95f96einh3tu3h4dauvu.apps.googleusercontent.com',
    scope: 'https://www.googleapis.com/auth/drive.file',
};

const CLIENT_ID_SHAPE = /^[0-9a-z-]+\.apps\.googleusercontent\.com$/i;

/**
 * TWO-PROJECT DOCTRINE (Google's own rule: separate dev and prod projects):
 *   - DEV project, "Personal mode": no verification, no warning screens, works
 *     for Master's account alone — drives the live round-trip gate BEFORE the
 *     prod project is verified. Hot-swap its ID at runtime via
 *     `globalThis.__GS_DRIVE_CLIENT_ID__ = '<id>.apps.googleusercontent.com'`
 *     (console, dev builds) — no file edit, no rebuild.
 *   - PROD project, "External": submitted for the STREAMLINED verification
 *     (drive.file is non-sensitive — no security assessment). The 100-user
 *     Testing cap disappears once production status lands; after that, users
 *     connect freely with zero per-user approval. Paste the prod ID below.
 */
export function resolveGoogleConfig(config = GOOGLE_OAUTH, { clientIdOverride = '' } = {}) {
    const override = typeof clientIdOverride === 'string' ? clientIdOverride.trim() : '';
    const effective = CLIENT_ID_SHAPE.test(override) ? override : config.clientId;
    return { ...config, clientId: effective };
}

export function isGoogleConfigured(config = GOOGLE_OAUTH) {
    return Boolean(config && typeof config.clientId === 'string' && config.clientId.length > 0 && config.clientId !== 'PENDING_MASTER_SETUP');
}

export function assertGoogleConfigured(config = GOOGLE_OAUTH) {
    if (!isGoogleConfigured(config)) {
        throw new OAuthError(
            'NOT_CONFIGURED',
            'Google Drive sync is not configured yet — create the OAuth client (see the cloud-vault-sync skill, "Google Cloud setup") and paste the client ID into src/utils/sync/oauth/googleOAuthConfig.js.'
        );
    }
    return config;
}

