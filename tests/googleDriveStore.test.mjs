/**
 * ✨ MIKA'S GOOGLE DRIVE STORE TESTS ✨
 *
 * Plain `node --test`, zero dependencies. The adapter must pass the SAME
 * contract the MemoryVaultStore oracle defines — proven here against a fake
 * Drive that implements the REST surface the adapter actually uses (folder
 * lookup/create, name-queries, multipart create, media PATCH, media GET,
 * DELETE, paginated list). Plus the laws: PATCH-overwrite (no duplicates),
 * 401 => one refresh + retry, idempotent deletes, injective name encoding.
 *
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleDriveStore, encodeName, decodeName, VAULT_FOLDER_NAME } from '../src/utils/sync/store/googleDriveStore.js';
import { MemoryVaultStore } from '../src/utils/sync/store/vaultStore.js';

/**
 * Minimal in-memory Drive: enough REST semantics to drive the adapter.
 * All fixture payloads are ASCII (sealed objects are JSON).
 */
function fakeDrive() {
    const files = new Map(); // id -> { id, name, parents, content, isFolder }
    let nextId = 1;
    const calls = [];

    const idOf = () => `f${nextId++}`;
    const json = (body, status = 200) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        text: async () => JSON.stringify(body),
        arrayBuffer: async () => new ArrayBuffer(0),
    });
    const bin = (bytes, status = 200) => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => ({}),
        text: async () => '',
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });

    const fetch = async (url, init = {}) => {
        const method = init.method || 'GET';
        const u = new URL(String(url));
        calls.push({ method, url: u.toString(), path: u.pathname });

        if (u.pathname.endsWith('/drive/v3/files') && !u.pathname.includes('/upload/') && method === 'GET' && u.searchParams.get('q')) {
            const q = u.searchParams.get('q') || '';
            const nameMatch = q.match(/name='((?:[^'\\]|\\.)*)'/);
            const parentMatch = q.match(/'([^']+)' in parents/);
            const folderOnly = q.includes("mimeType='application/vnd.google-apps.folder'");
            const wanted = nameMatch ? nameMatch[1].replace(/\\'/g, "'") : null;
            const parent = parentMatch ? parentMatch[1] : null;
            let hits = Array.from(files.values());
            if (parent) hits = hits.filter((f) => (f.parents || []).includes(parent));
            if (folderOnly) hits = hits.filter((f) => f.isFolder);
            if (wanted) hits = hits.filter((f) => f.name === wanted);
            const listing = hits.map((f) => ({ id: f.id, name: f.name, size: f.content ? f.content.length : 0 }));
            return json({ files: listing });
        }

        if (u.pathname.endsWith('/drive/v3/files') && !u.pathname.includes('/upload/') && method === 'POST') {
            const meta = JSON.parse(String(init.body));
            const file = { id: idOf(), name: meta.name, parents: meta.parents || [], content: null, isFolder: meta.mimeType === 'application/vnd.google-apps.folder' };
            files.set(file.id, file);
            return json({ id: file.id });
        }

        if (u.pathname.includes('/upload/drive/v3/files') && method === 'POST') {
            const boundary = String(init.headers['Content-Type']).match(/boundary=(.+)$/)[1];
            const text = new TextDecoder().decode(init.body);
            const metaStart = text.indexOf('\r\n\r\n') + 4;
            const metaEnd = text.indexOf(`\r\n--${boundary}`, metaStart);
            const meta = JSON.parse(text.slice(metaStart, metaEnd));
            const contentStart = text.indexOf('\r\n\r\n', metaEnd) + 4;
            const contentEnd = text.lastIndexOf(`\r\n--${boundary}--`);
            const content = new TextEncoder().encode(text.slice(contentStart, contentEnd));
            const file = { id: idOf(), name: meta.name, parents: meta.parents || [], content, isFolder: false };
            files.set(file.id, file);
            return json({ id: file.id });
        }

        if (u.pathname.match(/\/upload\/drive\/v3\/files\/[^/]+$/) && method === 'PATCH') {
            const id = u.pathname.split('/').pop();
            const file = files.get(id);
            if (!file) return json({ error: 'not found' }, 404);
            file.content = init.body instanceof Uint8Array ? init.body : new TextEncoder().encode(String(init.body));
            return json({ id });
        }

        if (u.pathname.match(/\/drive\/v3\/files\/[^/]+$/) && method === 'GET' && u.searchParams.get('alt') === 'media') {
            const id = u.pathname.split('/').pop();
            const file = files.get(id);
            if (!file || !file.content) return json({ error: 'not found' }, 404);
            return bin(file.content);
        }

        if (u.pathname.match(/\/drive\/v3\/files\/[^/]+$/) && method === 'DELETE') {
            const id = u.pathname.split('/').pop();
            if (!files.has(id)) return json({ error: 'not found' }, 404);
            files.delete(id);
            return json({});
        }

        return json({ error: 'unhandled route', url: u.toString() }, 500);
    };

    return { fetch, files, calls };
}

function storeFor(drive, token = 'at-good') {
    const tokenCalls = [];
    const store = createGoogleDriveStore({
        getAccessToken: async (forceRefresh) => {
            tokenCalls.push(Boolean(forceRefresh));
            return token;
        },
    }, { fetch: drive.fetch });
    return { store, tokenCalls };
}

// ─── contract parity (same laws as MemoryVaultStore) ───

test('drive store: put/get round-trips bytes and creates the vault folder exactly once', async () => {
    const drive = fakeDrive();
    const { store } = storeFor(drive);
    await store.putObject('state/dev-a/app_state/lang.gsv', 'sealed-json-1');
    await store.putObject('manifest-dev-a.json', 'manifest-json');
    const got = await store.getObject('state/dev-a/app_state/lang.gsv');
    assert.equal(new TextDecoder().decode(got), 'sealed-json-1');
    const folders = Array.from(drive.files.values()).filter((f) => f.isFolder);
    assert.equal(folders.length, 1);
    assert.equal(folders[0].name, VAULT_FOLDER_NAME);
});

test('drive store: overwrite PATCHes the same file (no duplicate rot)', async () => {
    const drive = fakeDrive();
    const { store } = storeFor(drive);
    await store.putObject('a.gsv', 'v1');
    await store.putObject('a.gsv', 'v2');
    const sameName = Array.from(drive.files.values()).filter((f) => f.name === encodeName('a.gsv'));
    assert.equal(sameName.length, 1);
    assert.equal(new TextDecoder().decode(await store.getObject('a.gsv')), 'v2');
    assert.ok(drive.calls.some((c) => c.method === 'PATCH'));
});

test('drive store: list is prefix-filtered and sorted; absent reads are null', async () => {
    const drive = fakeDrive();
    const { store } = storeFor(drive);
    await store.putObject('state/b/x.gsv', 'b');
    await store.putObject('state/a/x.gsv', 'a');
    await store.putObject('manifest-x.json', 'm');
    const listed = await store.listObjects('state/');
    assert.deepEqual(listed.map((item) => item.path), ['state/a/x.gsv', 'state/b/x.gsv']);
    assert.equal(await store.getObject('state/missing.gsv'), null);
});

test('drive store: delete is idempotent (present, absent, and raced-404 all succeed)', async () => {
    const drive = fakeDrive();
    const { store } = storeFor(drive);
    await store.putObject('state/a/x.gsv', 'a');
    await store.deleteObject('state/a/x.gsv');
    await store.deleteObject('state/a/x.gsv'); // second call: file already gone
    assert.equal(await store.getObject('state/a/x.gsv'), null);
});

test('drive store: name encoding is injective and reversible for vault paths', () => {
    const paths = ['state/dev-a/app_state/lang.gsv', 'state/dev-a/app_state/my key?.gsv', 'manifest-dev-a.json'];
    const encoded = paths.map(encodeName);
    assert.equal(new Set(encoded).size, paths.length);
    for (let i = 0; i < paths.length; i++) assert.equal(decodeName(encoded[i]), paths[i]);
});

// ─── auth laws ───

test('drive store: a 401 triggers exactly ONE forced refresh and the retry succeeds', async () => {
    const drive = fakeDrive();
    let first = true;
    const tokenCalls = [];
    const store = createGoogleDriveStore({
        getAccessToken: async (forceRefresh) => {
            tokenCalls.push(Boolean(forceRefresh));
            return first ? 'at-stale' : 'at-fresh';
        },
    }, {
        fetch: async (url, init = {}) => {
            const res = await drive.fetch(url, init);
            if (String(init.headers && init.headers.Authorization).includes('at-stale')) {
                first = false;
                return { ok: false, status: 401, json: async () => ({}), text: async () => 'unauthorized', arrayBuffer: async () => new ArrayBuffer(0) };
            }
            return res;
        },
    });
    await store.putObject('a.gsv', 'v1');
    assert.deepEqual(tokenCalls.slice(0, 2), [false, true]);
    assert.equal(tokenCalls.filter(Boolean).length, 1, 'exactly ONE forced refresh across the session');
    assert.equal(new TextDecoder().decode(await store.getObject('a.gsv')), 'v1');
});

test('drive store: non-401 HTTP failures surface as SyncError HTTP_ERROR', async () => {
    const drive = fakeDrive();
    const store = createGoogleDriveStore({ getAccessToken: async () => 'at' }, {
        fetch: async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => 'boom', arrayBuffer: async () => new ArrayBuffer(0) }),
    });
    await assert.rejects(() => store.putObject('a.gsv', 'x'), (err) => err.code === 'HTTP_ERROR');
});

