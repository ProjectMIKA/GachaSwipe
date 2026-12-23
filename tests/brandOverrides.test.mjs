import test from 'node:test';
import assert from 'node:assert/strict';

import {
    WEB_BRAND_OVERRIDES,
    setWebBrandMode,
    isWebBrandMode,
    getWebBrandOverride,
} from '../src/data/brandOverrides.js';

// ✨ MIKA'S WEB BRAND LAYER guards ✨
// The brand layer only changes copy when the WEB BOOT LAYER flips the flag;
// on Layla it must be byte-inert. These tests are fail-closed: no Layla-host
// brand text may leak into web overrides, and lookups never guess.

test('flag defaults to false (Layla behavior untouched by default)', () => {
    assert.equal(isWebBrandMode(), false);
    assert.equal(getWebBrandOverride('en', 'pulse_no_uplink'), null);
});

test('flag flips through setWebBrandMode and is boolean-coerced', () => {
    try {
        setWebBrandMode(true);
        assert.equal(isWebBrandMode(), true);
        setWebBrandMode(0);
        assert.equal(isWebBrandMode(), false);
        setWebBrandMode('yes');
        assert.equal(isWebBrandMode(), true);
    } finally {
        setWebBrandMode(false);
    }
});

test('overrides only resolve while the web flag is set', () => {
    setWebBrandMode(false);
    assert.equal(getWebBrandOverride('en', 'sync_layla_persona'), null);
    setWebBrandMode(true);
    try {
        assert.equal(getWebBrandOverride('en', 'sync_layla_persona'), '> SYNC_WITH_APP_PERSONA');
    } finally {
        setWebBrandMode(false);
    }
});

test('unknown languages and keys fail closed to null (never a guess)', () => {
    setWebBrandMode(true);
    try {
        assert.equal(getWebBrandOverride('es', 'pulse_no_uplink'), null);
        assert.equal(getWebBrandOverride('custom', 'pulse_no_uplink'), null);
        assert.equal(getWebBrandOverride('en', 'does_not_exist'), null);
        assert.equal(getWebBrandOverride('en', '__proto__'), null);
        assert.equal(getWebBrandOverride('en', 'toString'), null);
    } finally {
        setWebBrandMode(false);
    }
});

test('every en override value is a non-empty string', () => {
    const en = WEB_BRAND_OVERRIDES.en;
    assert.ok(en && typeof en === 'object');
    const keys = Object.keys(en);
    assert.ok(keys.length >= 9, `expected at least 9 initial overrides, got ${keys.length}`);
    for (const key of keys) {
        assert.equal(typeof en[key], 'string', `${key} must be a string`);
        assert.ok(en[key].trim().length > 0, `${key} must not be blank`);
    }
});

test('no en override mentions the Layla host brand in user-visible copy', () => {
    // Master's ruling: `LAYLA` stays only in the export-format label (interop
    // name), which lives in App.jsx — never in web brand copy.
    const en = WEB_BRAND_OVERRIDES.en;
    for (const [key, value] of Object.entries(en)) {
        assert.ok(!/layla/i.test(value), `override "${key}" leaks host brand text: ${value}`);
    }
});

test('override keys exist in the enTemplate surface they replace', async () => {
    // LanguageContext imports React, so we assert against the source text of
    // enTemplate instead of importing the component module (node:test is zero-dep).
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(here, '..', 'src', 'context', 'LanguageContext.jsx'), 'utf8');
    for (const key of Object.keys(WEB_BRAND_OVERRIDES.en)) {
        assert.ok(
            new RegExp(`^\\s*${key}:\\s`, 'm').test(src),
            `override key "${key}" has no matching enTemplate entry`
        );
    }
});
