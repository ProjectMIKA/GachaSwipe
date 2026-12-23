/**
 * ✨ MIKA'S GOOGLE OAUTH TESTS ✨
 *
 * Plain `node --test`, zero dependencies. Proves the device-code flow against
 * stubbed Google endpoints: request shape, pending/slow-down choreography,
 * deadline + cancel, refresh, and expiry-aware token reuse. Sleep/now are
 * injected so the whole suite runs instantly.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    startDeviceCode,
    pollOnce,
    pollForToken,
    refreshAccessToken,
    loadFreshAccessToken,
    OAuthError,
} from '../src/utils/sync/oauth/googleOAuth.js';
import { assertGoogleConfigured, isGoogleConfigured, resolveGoogleConfig } from '../src/utils/sync/oauth/googleOAuthConfig.js';

function jsonResponse(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        text: async () => JSON.stringify(body),
    };
}

function makeStub(handler) {
    const calls = [];
    const fetch = async (url, init = {}) => {
        const params = init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : {};
        calls.push({ url: String(url), method: init.method || 'GET', params });
        return handler(url, init, calls.length);
    };
    return { fetch, calls };
}

const CLIENT = 'test-client-id.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

// ─── startDeviceCode ───

test('startDeviceCode: asks Google correctly and returns the UI payload', async () => {
    const stub = makeStub(() => jsonResponse({
        device_code: 'dev-123',
        user_code: 'ABCD-EFGH',
        verification_url: 'https://google.com/device',
        interval: 5,
        expires_in: 1800,
    }));
    const out = await startDeviceCode({ clientId: CLIENT, scope: SCOPE }, { fetch: stub.fetch });
    assert.equal(out.deviceCode, 'dev-123');
    assert.equal(out.userCode, 'ABCD-EFGH');
    assert.equal(out.verificationUrl, 'https://google.com/device');
    assert.equal(out.interval, 5);
    assert.equal(out.expiresIn, 1800);
    assert.equal(stub.calls[0].params.client_id, CLIENT);
    assert.equal(stub.calls[0].params.scope, SCOPE);
});

test('startDeviceCode: Google refusal and junk bodies fail closed', async () => {
    const refusing = makeStub(() => jsonResponse({ error: 'invalid_client' }, 400));
    await assert.rejects(
        () => startDeviceCode({ clientId: CLIENT, scope: SCOPE }, { fetch: refusing.fetch }),
        (err) => err instanceof OAuthError && err.code === 'DEVICE_CODE_FAILED'
    );
    const junk = makeStub(() => jsonResponse({ user_code: 'X' }, 200)); // no device_code
    await assert.rejects(
        () => startDeviceCode({ clientId: CLIENT, scope: SCOPE }, { fetch: junk.fetch }),
        (err) => err.code === 'DEVICE_CODE_FAILED'
    );
});

test('config: PENDING_MASTER_SETUP fails loud with instructions', () => {
    assert.equal(isGoogleConfigured({ clientId: 'PENDING_MASTER_SETUP' }), false);
    assert.throws(() => assertGoogleConfigured({ clientId: 'PENDING_MASTER_SETUP' }), (err) => err.code === 'NOT_CONFIGURED');
    assert.equal(assertGoogleConfigured({ clientId: CLIENT }).clientId, CLIENT);
});

test('resolveGoogleConfig: dev-project hot-swap only when the override LOOKS like a client ID', () => {
    const base = { clientId: 'PENDING_MASTER_SETUP', scope: 'https://www.googleapis.com/auth/drive.file' };
    assert.equal(resolveGoogleConfig(base, {}).clientId, 'PENDING_MASTER_SETUP');
    assert.equal(resolveGoogleConfig(base, { clientIdOverride: 'junk' }).clientId, 'PENDING_MASTER_SETUP');
    assert.equal(resolveGoogleConfig(base, { clientIdOverride: 42 }).clientId, 'PENDING_MASTER_SETUP');
    const dev = '123456-abcdef.apps.googleusercontent.com';
    const resolved = resolveGoogleConfig(base, { clientIdOverride: dev });
    assert.equal(resolved.clientId, dev);
    assert.equal(resolved.scope, base.scope, 'scope survives the swap');
    assert.equal(isGoogleConfigured(resolved), true);
});

// ─── pollOnce ───

test('pollOnce: pending and slow_down are statuses, not errors', async () => {
    const pending = makeStub(() => jsonResponse({ error: 'authorization_pending' }, 428));
    assert.equal((await pollOnce({ clientId: CLIENT, deviceCode: 'd' }, { fetch: pending.fetch })).status, 'pending');
    const slow = makeStub(() => jsonResponse({ error: 'slow_down' }, 428));
    assert.equal((await pollOnce({ clientId: CLIENT, deviceCode: 'd' }, { fetch: slow.fetch })).status, 'slow_down');
});

test('pollOnce: success yields normalized tokens with an expiry', async () => {
    const stub = makeStub(() => jsonResponse({
        access_token: 'at-1',
        refresh_token: 'rt-1',
        expires_in: 3600,
        scope: SCOPE,
    }));
    const before = Date.now();
    const out = await pollOnce({ clientId: CLIENT, deviceCode: 'd' }, { fetch: stub.fetch });
    assert.equal(out.status, 'ok');
    assert.equal(out.tokens.accessToken, 'at-1');
    assert.equal(out.tokens.refreshToken, 'rt-1');
    assert.ok(out.tokens.expiresAt >= before + 3500 * 1000);
    assert.equal(stub.calls[0].params.grant_type, 'urn:ietf:params:oauth:grant-type:device_code');
});

test('pollOnce: Google error_description is surfaced — the "wrong client type" scar', async () => {
    // A Web-application OAuth client (confidential) fails the device-grant
    // token exchange with this exact body; the description is the diagnosis.
    const stub = makeStub(() => jsonResponse({
        error: 'invalid_request',
        error_description: 'Missing required parameter: client_secret',
    }, 400));
    await assert.rejects(
        () => pollOnce({ clientId: CLIENT, deviceCode: 'd' }, { fetch: stub.fetch }),
        (err) => err.code === 'TOKEN_POLL_FAILED' && err.message.includes('client_secret')
    );
});

test('pollOnce: expired and denied are REAL errors', async () => {
    const expired = makeStub(() => jsonResponse({ error: 'expired_token' }, 428));
    await assert.rejects(() => pollOnce({ clientId: CLIENT, deviceCode: 'd' }, { fetch: expired.fetch }), (err) => err.code === 'CODE_EXPIRED');
    const denied = makeStub(() => jsonResponse({ error: 'access_denied' }, 403));
    await assert.rejects(() => pollOnce({ clientId: CLIENT, deviceCode: 'd' }, { fetch: denied.fetch }), (err) => err.code === 'ACCESS_DENIED');
    const weird = makeStub(() => jsonResponse({ error: 'mystery_error' }, 400));
    await assert.rejects(() => pollOnce({ clientId: CLIENT, deviceCode: 'd' }, { fetch: weird.fetch }), (err) => err.code === 'TOKEN_POLL_FAILED');
});

// ─── pollForToken (the choreography) ───

test('pollForToken: pending -> pending -> ok, honoring the interval between polls', async () => {
    const queue = [
        jsonResponse({ error: 'authorization_pending' }, 428),
        jsonResponse({ error: 'authorization_pending' }, 428),
        jsonResponse({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }),
    ];
    const stub = makeStub(() => queue.shift());
    const sleeps = [];
    const ticks = [];
    const tokens = await pollForToken(
        { clientId: CLIENT, deviceCode: 'd', interval: 2, expiresIn: 600, onTick: (s) => ticks.push(s) },
        { fetch: stub.fetch, sleep: async (ms) => sleeps.push(ms), now: () => 1_000_000 }
    );
    assert.equal(tokens.accessToken, 'at');
    assert.equal(stub.calls.length, 3);
    assert.deepEqual(sleeps, [2000, 2000]);
    assert.deepEqual(ticks, ['pending', 'pending']);
});

test('pollForToken: slow_down adds 5s to the wait', async () => {
    const queue = [
        jsonResponse({ error: 'slow_down' }, 428),
        jsonResponse({ access_token: 'at', expires_in: 3600 }),
    ];
    const stub = makeStub(() => queue.shift());
    const sleeps = [];
    await pollForToken(
        { clientId: CLIENT, deviceCode: 'd', interval: 5, expiresIn: 600 },
        { fetch: stub.fetch, sleep: async (ms) => sleeps.push(ms), now: () => 1_000_000 }
    );
    assert.deepEqual(sleeps, [10_000]);
});

test('pollForToken: the deadline and abort signal both stop the loop', async () => {
    const never = makeStub(() => jsonResponse({ error: 'authorization_pending' }, 428));
    let clock = 0;
    await assert.rejects(
        () => pollForToken(
            { clientId: CLIENT, deviceCode: 'd', interval: 1, expiresIn: 2 },
            { fetch: never.fetch, sleep: async () => { clock += 3000; }, now: () => clock }
        ),
        (err) => err.code === 'CODE_EXPIRED'
    );
    const controller = { aborted: true };
    await assert.rejects(
        () => pollForToken({ clientId: CLIENT, deviceCode: 'd', signal: controller }, { fetch: never.fetch, sleep: async () => {} }),
        (err) => err.code === 'CANCELLED'
    );
});

// ─── refresh + fresh-token picker ───

test('refreshAccessToken: keeps the stored refresh token when Google omits a new one', async () => {
    const stub = makeStub(() => jsonResponse({ access_token: 'at-2', expires_in: 3600 }));
    const out = await refreshAccessToken({ clientId: CLIENT, refreshToken: 'rt-1' }, { fetch: stub.fetch });
    assert.equal(out.accessToken, 'at-2');
    assert.equal(out.refreshToken, 'rt-1');
    assert.equal(stub.calls[0].params.grant_type, 'refresh_token');
});

test('refreshAccessToken: refusal fails closed', async () => {
    const stub = makeStub(() => jsonResponse({ error: 'invalid_grant' }, 400));
    await assert.rejects(
        () => refreshAccessToken({ clientId: CLIENT, refreshToken: 'rt-1' }, { fetch: stub.fetch }),
        (err) => err.code === 'REFRESH_FAILED'
    );
});

test('loadFreshAccessToken: reuses a live token, refreshes an expiring one, persists the result', async () => {
    await assert.rejects(
        () => loadFreshAccessToken({ clientId: CLIENT, tokens: null }, {}),
        (err) => err.code === 'NOT_CONNECTED'
    );

    const liveStub = makeStub(() => jsonResponse({ error: 'never called' }, 500));
    const live = await loadFreshAccessToken(
        { clientId: CLIENT, tokens: { accessToken: 'at-live', refreshToken: 'rt', expiresAt: 2_000_000 }, now: 1_000_000 },
        { fetch: liveStub.fetch }
    );
    assert.equal(live, 'at-live');
    assert.equal(liveStub.calls.length, 0);

    const saved = [];
    const refreshStub = makeStub(() => jsonResponse({ access_token: 'at-fresh', expires_in: 3600 }));
    const fresh = await loadFreshAccessToken(
        {
            clientId: CLIENT,
            tokens: { accessToken: 'at-old', refreshToken: 'rt', expiresAt: 1_000_030 },
            tokenStore: { save: async (t) => saved.push(t) },
            now: 1_000_000,
        },
        { fetch: refreshStub.fetch }
    );
    assert.equal(fresh, 'at-fresh');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].accessToken, 'at-fresh');
});

