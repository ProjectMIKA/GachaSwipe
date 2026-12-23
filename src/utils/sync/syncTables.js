/**
 * ✨ MIKA'S SYNC TABLE CONFIG ✨
 *
 * WHY: what syncs must be DATA, not folklore scattered through the engine.
 * The schema (src/db/schema.js) is six document-blob tables — the natural sync
 * unit is THE ROW, and the row set is small enough to hash every row at sync
 * time (state-based, content-addressed). No migrations, no per-write
 * instrumentation, no granular messages table exists to sync.
 *
 * Timestamp policy (drives LWW):
 *   - 'column' — the row carries a real timestamp column (chats.updated_at,
 *     fallback_ltm.timestamp): LWW judges by TRUE write time.
 *   - 'stamp'  — no such column exists (app_state, themes, history): LWW
 *     judges by the sync-time detection stamp. State-based sync cannot know
 *     true write times without instrumenting every writer — this is the
 *     documented, accepted limitation.
 *
 * app_meta is deliberately NOT synced (host-managed bookkeeping).
 * SYNC_EXCLUDED_APP_STATE_KEYS is finalized with Master at the S2 review;
 * empty today by deliberate honesty, not by accident.
 */

export const SYNC_TS_POLICY = { COLUMN: 'column', STAMP: 'stamp' };

export const SYNC_TABLES = {
    app_state: {
        keyColumn: 'key',
        tsPolicy: SYNC_TS_POLICY.STAMP,
        readSql: 'SELECT key, val FROM app_state',
    },
    chats: {
        keyColumn: 'id',
        tsPolicy: SYNC_TS_POLICY.COLUMN,
        tsColumn: 'updated_at',
        readSql: 'SELECT id, status, is_favorite, affection, data, updated_at FROM chats',
    },
    themes: {
        keyColumn: 'id',
        tsPolicy: SYNC_TS_POLICY.STAMP,
        readSql: 'SELECT id, data FROM themes',
    },
    history: {
        keyColumn: 'id',
        tsPolicy: SYNC_TS_POLICY.STAMP,
        readSql: 'SELECT id, data FROM history',
    },
    fallback_ltm: {
        keyColumn: 'id',
        tsPolicy: SYNC_TS_POLICY.COLUMN,
        tsColumn: 'timestamp',
        readSql: 'SELECT id, waifuId, summary, timestamp FROM fallback_ltm',
    },
};

/** app_state keys that must NEVER leave the device (finalized at S2 review). */
export const SYNC_EXCLUDED_APP_STATE_KEYS = [];

export function isSyncableTable(name) {
    return Object.prototype.hasOwnProperty.call(SYNC_TABLES, name);
}

export function isExcludedAppStateKey(key) {
    return SYNC_EXCLUDED_APP_STATE_KEYS.includes(key);
}
