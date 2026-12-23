/**
 * ✨ MIKA'S GOOGLE DRIVE STORE ✨
 *
 * WHY: the sync engine speaks ONE transport contract (putObject/getObject/
 * listObjects/deleteObject — see store/vaultStore.js). This adapter implements
 * it against Google Drive REST so the user's own Drive becomes the vault: no
 * server of ours, no quota politics, ciphertext only.
 *
 * Layout: everything lives in a VISIBLE "GachaSwipe Vault" folder in the
 * user's Drive (trust feature: they can see their backups). Filenames are
 * `encodeURIComponent(path)` — injective, reversible, Drive-safe.
 *
 * Laws baked in:
 *   - Overwrites PATCH the KNOWN file id (no duplicate-file rot from blind
 *     re-creates).
 *   - 401 => ONE token refresh + retry; anything else fails loud.
 *   - deleteObject is idempotent (absent / 404 = success).
 *   - listObjects is sorted by path (the contract requires it).
 *
 * Scope: drive.file — this adapter only ever sees files the app created.
 * PURE-ish: fetch + getAccessToken injected; no window at module top level.
 */
import { SyncError } from '../wire.js';

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
export const VAULT_FOLDER_NAME = 'GachaSwipe Vault';

function getFetch(deps) {
    const fetchImpl = deps && deps.fetch ? deps.fetch : (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
    if (typeof fetchImpl !== 'function') {
        throw new SyncError('FETCH_UNAVAILABLE', 'fetch is unavailable in this environment.');
    }
    return fetchImpl;
}

export function encodeName(path) {
    return encodeURIComponent(String(path));
}

export function decodeName(name) {
    try {
        return decodeURIComponent(String(name));
    } catch {
        return null;
    }
}

function concatBytes(parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

/**
 * @param {object} options
 * @param {(forceRefresh?: boolean) => Promise<string>} options.getAccessToken
 *        Returns a bearer token; with forceRefresh=true must mint a new one.
 */
export function createGoogleDriveStore({ getAccessToken }, deps) {
    if (typeof getAccessToken !== 'function') {
        throw new SyncError('STORE_CONFIG_INVALID', 'createGoogleDriveStore needs a getAccessToken function.');
    }
    const enc = new TextEncoder();
    const fileIds = new Map(); // encodedName -> fileId (session cache)
    let folderId = null;

    async function authorizedFetch(url, init = {}) {
        const fetchImpl = getFetch(deps);
        let token = await getAccessToken(false);
        const run = (bearer) => fetchImpl(url, {
            ...init,
            headers: { ...(init.headers || {}), Authorization: `Bearer ${bearer}` },
        });
        let res = await run(token);
        if (res && res.status === 401) {
            token = await getAccessToken(true);
            res = await run(token);
        }
        return res;
    }

    async function readError(res) {
        let body = '';
        try {
            body = String(await res.text()).slice(0, 200);
        } catch {
            body = '';
        }
        return { status: res ? res.status : 0, body };
    }

    async function ensureFolderId() {
        if (folderId) return folderId;
        const q = encodeURIComponent(`name='${VAULT_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
        const res = await authorizedFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name)&spaces=drive&pageSize=10`);
        if (!res || !res.ok) throw new SyncError('HTTP_ERROR', 'Drive folder lookup failed.', await readError(res));
        const body = await res.json();
        const hit = body && Array.isArray(body.files) ? body.files[0] : null;
        if (hit && hit.id) {
            folderId = String(hit.id);
            return folderId;
        }
        const createRes = await authorizedFetch(`${DRIVE_API}/files?fields=id`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: VAULT_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
        });
        if (!createRes || !createRes.ok) throw new SyncError('HTTP_ERROR', 'Drive folder creation failed.', await readError(createRes));
        const created = await createRes.json();
        if (!created || !created.id) throw new SyncError('HTTP_ERROR', 'Drive folder creation returned no id.');
        folderId = String(created.id);
        return folderId;
    }

    async function findFileId(name) {
        if (fileIds.has(name)) return fileIds.get(name);
        const root = await ensureFolderId();
        const q = encodeURIComponent(`name='${name}' and '${root}' in parents and trashed=false`);
        const res = await authorizedFetch(`${DRIVE_API}/files?q=${q}&fields=files(id)&spaces=drive&pageSize=10`);
        if (!res || !res.ok) throw new SyncError('HTTP_ERROR', 'Drive file lookup failed.', await readError(res));
        const body = await res.json();
        const hit = body && Array.isArray(body.files) ? body.files[0] : null;
        if (!hit || !hit.id) return null;
        fileIds.set(name, String(hit.id));
        return String(hit.id);
    }

    async function putObject(path, bytes) {
        if (typeof path !== 'string' || path.length === 0) {
            throw new SyncError('STORE_PATH_INVALID', 'putObject needs a non-empty path.');
        }
        const name = encodeName(path);
        const data = bytes instanceof Uint8Array ? bytes : enc.encode(String(bytes));
        const existingId = await findFileId(name);

        if (existingId) {
            const res = await authorizedFetch(`${DRIVE_UPLOAD_API}/files/${existingId}?uploadType=media`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/octet-stream' },
                body: data,
            });
            if (!res || !res.ok) throw new SyncError('HTTP_ERROR', 'Drive overwrite failed.', await readError(res));
            return;
        }

        const root = await ensureFolderId();
        const boundary = `gsync${Math.random().toString(16).slice(2)}`;
        const meta = JSON.stringify({ name, parents: [root] });
        const payload = concatBytes([
            enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
            data,
            enc.encode(`\r\n--${boundary}--`),
        ]);
        const res = await authorizedFetch(`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id`, {
            method: 'POST',
            headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
            body: payload,
        });
        if (!res || !res.ok) throw new SyncError('HTTP_ERROR', 'Drive upload failed.', await readError(res));
        const created = await res.json();
        if (!created || !created.id) throw new SyncError('HTTP_ERROR', 'Drive upload returned no file id.');
        fileIds.set(name, String(created.id));
    }

    async function getObject(path) {
        const name = encodeName(path);
        const id = await findFileId(name);
        if (!id) return null;
        const res = await authorizedFetch(`${DRIVE_API}/files/${id}?alt=media`);
        if (res && res.status === 404) return null; // raced deletion — absent, not an error
        if (!res || !res.ok) throw new SyncError('HTTP_ERROR', 'Drive download failed.', await readError(res));
        return new Uint8Array(await res.arrayBuffer());
    }

    async function listObjects(prefix = '') {
        const root = await ensureFolderId();
        const out = [];
        let pageToken = null;
        do {
            const q = encodeURIComponent(`'${root}' in parents and trashed=false`);
            const page = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
            const res = await authorizedFetch(`${DRIVE_API}/files?q=${q}&fields=nextPageToken,files(id,name,size)&pageSize=1000${page}`);
            if (!res || !res.ok) throw new SyncError('HTTP_ERROR', 'Drive listing failed.', await readError(res));
            const body = await res.json();
            for (const file of (body && Array.isArray(body.files) ? body.files : [])) {
                const decoded = decodeName(file.name);
                if (!decoded || !decoded.startsWith(prefix)) continue;
                fileIds.set(String(file.name), String(file.id));
                out.push({ path: decoded, size: Number(file.size || 0) });
            }
            pageToken = body && body.nextPageToken ? String(body.nextPageToken) : null;
        } while (pageToken);
        return out.sort((a, b) => (a.path < b.path ? -1 : (a.path > b.path ? 1 : 0)));
    }

    async function deleteObject(path) {
        const name = encodeName(path);
        const id = await findFileId(name);
        if (!id) return; // idempotent by contract
        const res = await authorizedFetch(`${DRIVE_API}/files/${id}`, { method: 'DELETE' });
        if (res && (res.ok || res.status === 404)) {
            fileIds.delete(name);
            return;
        }
        throw new SyncError('HTTP_ERROR', 'Drive delete failed.', await readError(res));
    }

    return { putObject, getObject, listObjects, deleteObject };
}

