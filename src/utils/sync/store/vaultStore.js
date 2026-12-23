/**
 * ✨ MIKA'S SYNC STORE CONTRACT ✨
 *
 * WHY: S2 (Google Drive) and S3 (OneDrive) must be interchangeable, and a
 * half-working adapter must fail the SAME tests the healthy one passes. This
 * module defines the ONLY transport surface the sync engine will ever see:
 *
 *   putObject(path, bytes)   -> void                create or overwrite
 *   getObject(path)          -> Uint8Array | null   null when absent
 *   listObjects(prefix)      -> [{ path, size }]    sorted by path
 *   deleteObject(path)       -> void                idempotent (absent = success)
 *
 * Paths are POSIX-style, relative to the sync folder root ("GachaSwipe Vault").
 * Adapters own their auth (an adapter may refresh tokens inside getObject);
 * the engine never learns provider details.
 *
 * MemoryVaultStore is the behavior oracle: every adapter's suite MUST run the
 * same contract tests against this implementation AND against the real one.
 * PURE: no React, no window, no fetch at module top level.
 */
import { SyncError } from '../wire.js';

export class MemoryVaultStore {
    constructor(seed = {}) {
        this.files = new Map(); // path -> Uint8Array
        for (const [key, val] of Object.entries(seed)) {
            this.files.set(key, val instanceof Uint8Array ? val : new TextEncoder().encode(String(val)));
        }
    }

    async putObject(path, bytes) {
        if (typeof path !== 'string' || path.length === 0) {
            throw new SyncError('STORE_PATH_INVALID', 'putObject needs a non-empty path.');
        }
        this.files.set(path, bytes instanceof Uint8Array ? new Uint8Array(bytes) : new TextEncoder().encode(String(bytes)));
    }

    async getObject(path) {
        const val = this.files.get(path);
        // Defensive copy: a store must never hand out mutable internals.
        return val ? new Uint8Array(val) : null;
    }

    async listObjects(prefix = '') {
        return Array.from(this.files.keys())
            .filter((path) => path.startsWith(prefix))
            .sort()
            .map((path) => ({ path, size: this.files.get(path).length }));
    }

    async deleteObject(path) {
        // Idempotent by design: deleting an absent object is success.
        this.files.delete(path);
    }
}
