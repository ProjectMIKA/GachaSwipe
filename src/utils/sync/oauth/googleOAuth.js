/**
 * ✨ MIKA'S GOOGLE OAUTH — device-code flow ✨
 *
 * WHY: the Layla WebView cannot receive OAuth redirects (no custom scheme, no
 * local server, no host cooperation) and Master ruled ONE flow for both
 * platforms (2026-12-09): the device-code flow needs only plain fetch — the
 * user opens google.com/device on ANY screen, types the code, we poll. No
 * redirect URIs, no PKCE plumbing, no callback pages, nothing to get wrong.
 *
 * Google's limited-input-device flow explicitly permits Drive scopes
 * (drive.file included — verified in the allowed-scopes list, 2026-12-09).
 *
 * Fail-closed everywhere (platform law #2): every Google response is
 * validated; junk throws OAuthError — never a half-connected state.
 * PURE: fetch/sleep/now injectable; no window at module top level.
 */

export const GOOGLE_DEVICE_CODE_ENDPOINT = 'https://oauth2.googleapis.com/device/code';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export class OAuthError extends Error {
    constructor(code, message, extra = {}) {
        super(message);
        this.name = 'OAuthError';
        this.code = code;
        Object.assign(this, extra);
    }
}

function getFetch(deps) {
    const fetchImpl = deps && deps.fetch ? deps.fetch : (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
    if (typeof fetchImpl !== 'function') {
        throw new OAuthError('FETCH_UNAVAILABLE', 'fetch is unavailable in this environment.');
    }
    return fetchImpl;
}

async function postForm(url, params, deps) {
    const res = await getFetch(deps)(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params).toString(),
    });
    let body = null;
    try {
        body = await res.json();
    } catch {
        body = null;
    }
    return { ok: Boolean(res && res.ok), status: res ? res.status : 0, body };
}

function toTokens(body, now = Date.now()) {
    const expiresIn = Number.isFinite(Number(body.expires_in)) ? Number(body.expires_in) : 3600;
    return {
        accessToken: String(body.access_token),
        refreshToken: body.refresh_token ? String(body.refresh_token) : null,
        expiresAt: now + expiresIn * 1000,
        scope: String(body.scope || ''),
        tokenType: 'Bearer',
    };
}

/**
 * Step 1: ask Google for a device code. Returns everything the UI shows the
 * user (userCode + verificationUrl) plus the poll parameters.
 */
export async function startDeviceCode({ clientId, scope }, deps) {
    if (!clientId || typeof clientId !== 'string') {
        throw new OAuthError('NOT_CONFIGURED', 'Google client ID is missing (see googleOAuthConfig.js).');
    }
    const { ok, status, body } = await postForm(GOOGLE_DEVICE_CODE_ENDPOINT, { client_id: clientId, scope: String(scope || '') }, deps);
    if (!ok || !body || typeof body.device_code !== 'string' || typeof body.user_code !== 'string') {
        const detail = body && (body.error_description || body.error) ? ` (${body.error_description || body.error})` : '';
        throw new OAuthError('DEVICE_CODE_FAILED', `Google refused the device-code request (HTTP ${status}).${detail}`, { status, body });
    }
    return {
        deviceCode: body.device_code,
        userCode: String(body.user_code),
        verificationUrl: typeof body.verification_url === 'string' && body.verification_url ? body.verification_url : 'https://google.com/device',
        interval: Number(body.interval) > 0 ? Number(body.interval) : 5,
        expiresIn: Number(body.expires_in) > 0 ? Number(body.expires_in) : 1800,
    };
}

/**
 * Step 2a: ONE poll attempt. 'ok' carries tokens; 'pending' / 'slow_down'
 * tell the loop how to proceed; everything else is a real failure.
 */
export async function pollOnce({ clientId, deviceCode }, deps) {
    const { ok, body } = await postForm(GOOGLE_TOKEN_ENDPOINT, {
        client_id: clientId,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }, deps);
    if (ok && body && typeof body.access_token === 'string') {
        return { status: 'ok', tokens: toTokens(body) };
    }
    const error = body && typeof body.error === 'string' ? body.error : (ok ? 'unknown_error' : 'http_error');
    // Surface Google's own words: error_description is what names the REAL bug
    // (e.g. "Missing required parameter: client_secret" = wrong client type).
    const description = body && typeof body.error_description === 'string' && body.error_description
        ? ` — ${body.error_description}`
        : '';
    if (error === 'authorization_pending') return { status: 'pending' };
    if (error === 'slow_down') return { status: 'slow_down' };
    if (error === 'expired_token') throw new OAuthError('CODE_EXPIRED', `The device code expired — start the connection again.${description}`);
    if (error === 'access_denied') throw new OAuthError('ACCESS_DENIED', `You declined the Google consent screen.${description}`);
    throw new OAuthError('TOKEN_POLL_FAILED', `Google token endpoint said: ${error}.${description}`, { body });
}

/**
 * Step 2b: the polling loop. Honors Google's `slow_down` backoff (+5s), a hard
 * overall deadline, and an AbortSignal so the UI can cancel cleanly.
 * `deps.sleep` / `deps.now` are injectable so tests run instantly.
 */
export async function pollForToken({ clientId, deviceCode, interval = 5, expiresIn = 1800, signal = null, onTick = null }, deps) {
    const sleep = deps && typeof deps.sleep === 'function' ? deps.sleep : ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const now = deps && typeof deps.now === 'function' ? deps.now : (() => Date.now());
    const startedAt = now();
    const deadline = startedAt + Math.max(1, Number(expiresIn) || 1800) * 1000;
    let waitMs = Math.max(1, Number(interval) || 5) * 1000;

    for (;;) {
        if (signal && signal.aborted) throw new OAuthError('CANCELLED', 'Device-code polling was cancelled.');
        if (now() > deadline) throw new OAuthError('CODE_EXPIRED', 'The device code expired before it was approved — start the connection again.');
        const result = await pollOnce({ clientId, deviceCode }, deps);
        if (result.status === 'ok') return result.tokens;
        if (result.status === 'slow_down') waitMs += 5000;
        if (typeof onTick === 'function') onTick(result.status);
        await sleep(waitMs);
    }
}

/** Exchange a refresh token for a fresh access token (same token endpoint). */
export async function refreshAccessToken({ clientId, refreshToken }, deps) {
    if (!clientId || !refreshToken) {
        throw new OAuthError('NOT_CONFIGURED', 'Token refresh needs a client ID and a stored refresh token — reconnect Google.');
    }
    const { ok, status, body } = await postForm(GOOGLE_TOKEN_ENDPOINT, {
        client_id: clientId,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
    }, deps);
    if (!ok || !body || typeof body.access_token !== 'string') {
        throw new OAuthError('REFRESH_FAILED', `Google refused the token refresh (HTTP ${status}) — reconnect Google.`, { status, body });
    }
    const fresh = toTokens(body);
    return { ...fresh, refreshToken: body.refresh_token ? String(body.refresh_token) : refreshToken };
}

/**
 * Hand a caller a usable access token: reuse the stored one while it has more
 * than 60s of life, otherwise refresh (and persist the new tokens when a
 * tokenStore is supplied).
 */
export async function loadFreshAccessToken({ clientId, tokens, tokenStore = null, now = Date.now() }, deps) {
    const current = tokens || null;
    if (!current || typeof current.accessToken !== 'string') {
        throw new OAuthError('NOT_CONNECTED', 'Google Drive is not connected.');
    }
    const expiresAt = Number(current.expiresAt || 0);
    if (Number.isFinite(expiresAt) && expiresAt - now > 60_000) return current.accessToken;
    const refreshed = await refreshAccessToken({ clientId, refreshToken: current.refreshToken }, deps);
    if (tokenStore && typeof tokenStore.save === 'function') {
        await tokenStore.save(refreshed);
    }
    return refreshed.accessToken;
}

