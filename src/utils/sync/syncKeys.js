/**
 * ✨ MIKA'S SYNC KEY PAIRING ✨
 *
 * WHY: BYO-cloud devices share the Google ACCOUNT as the auth boundary
 * (drive.file = only files this app created, per account, so both devices see
 * the same "GachaSwipe Vault" folder). The E2E layer still needs ONE shared
 * secret — a user passphrase — plus a code component for the vaultClient key
 * derivation. Both devices therefore derive the SAME key from the SAME
 * passphrase with ZERO code-exchange ceremony: the pairing code is a constant.
 *
 * 'GACHASYNC' is valid Crockford base32 (no I/L/O/U) and normalizes through
 * vaultClient's normalizeVaultCode untouched.
 *
 * Threat model note: the passphrase is stored device-locally (app_meta) so
 * sessions do not re-prompt — same trust level as the OAuth tokens. Losing the
 * device = losing the tokens + passphrase; the Drive-side data stays ciphertext.
 */
import { deriveVaultKey } from '../vaultClient.js';

export const SYNC_PAIRING_CODE = 'GACHASYNC';
export const SYNC_MIN_PASSPHRASE = 6;
export const SYNC_PASSPHRASE_META_KEY = 'sync_passphrase';

/** Derive the shared sync key from the user passphrase (pure, testable). */
export async function deriveSyncKey({ passphrase }, deps) {
    return deriveVaultKey({ code: SYNC_PAIRING_CODE, passphrase }, deps);
}
