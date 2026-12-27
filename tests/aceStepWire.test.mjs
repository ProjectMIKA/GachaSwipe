import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    QUALITY_TIERS,
    mapQualityTier,
    buildAceCaption,
    scanAceConflicts,
    buildAceMeta,
    buildAceLmPayload,
    mergeContinuationTake,
    unwrapAceAudio,
    normalizeAceLyrics,
    captionToTags,
} from '../src/utils/aceStepWire.js';

test('mapQualityTier: solver euler PINNED on every tier, steps tier-mapped', () => {
    assert.deepEqual(mapQualityTier('turbo'), { solver: 'euler', inference_steps: 8 });
    assert.deepEqual(mapQualityTier('balanced'), { solver: 'euler', inference_steps: 27 });
    assert.deepEqual(mapQualityTier('max'), { solver: 'euler', inference_steps: 60, guidance_scale: 15 });
    assert.deepEqual(mapQualityTier(undefined), { solver: 'euler', inference_steps: 27 });
    assert.deepEqual(mapQualityTier('yolo'), { solver: 'euler', inference_steps: 27 });
    assert.ok(QUALITY_TIERS.includes('balanced'));
});

test('scanAceConflicts: detect-only — reports fighters, never mutates', () => {
    assert.deepEqual(scanAceConflicts('ambient, ethereal pads, hardstyle kicks'), ['hardstyle kicks']);
    assert.deepEqual(scanAceConflicts('dark trap-pop, haunting, dramatic'), []);
    assert.deepEqual(scanAceConflicts(''), []);
    assert.deepEqual(scanAceConflicts(null), []);
});

test('buildAceCaption: PASS-THROUGH — curated tags verbatim, BPM tag survives', () => {
    const { caption, conflicts } = buildAceCaption('dark trap-pop, staccato violins, female duet, 140 BPM, haunting');
    assert.equal(caption, 'dark trap-pop, staccato violins, female duet, 140 BPM, haunting');
    assert.deepEqual(conflicts, []);
});

test('buildAceCaption: optional Qwen-style description prepends, conflicts still detected', () => {
    const { caption, conflicts } = buildAceCaption('ambient, hardstyle kicks', 'A dark symphonic trap-pop song');
    assert.equal(caption, 'A dark symphonic trap-pop song, ambient, hardstyle kicks');
    assert.deepEqual(conflicts, ['hardstyle kicks']);
});

test('buildAceMeta: valid fields kept, invalid fields ABSENT (fail-closed)', () => {
    assert.deepEqual(buildAceMeta({ bpm: 140, keyscale: 'Am', timesignature: '4/4', vocalLanguage: 'en' }), {
        bpm: 140, keyscale: 'Am', timesignature: '4/4', vocal_language: 'en',
    });
    assert.deepEqual(buildAceMeta({ bpm: 9999, keyscale: 'Z#12', timesignature: '44', vocalLanguage: 'klingon' }), {});
    assert.deepEqual(buildAceMeta(null), {});
    assert.equal(buildAceMeta({ keyscale: 'c#' }).keyscale, 'C#');
    assert.equal(buildAceMeta({ keyscale: 'Ebmaj' }).keyscale, 'Eb');
    assert.equal(buildAceMeta({ keyscale: 'd minor' }).keyscale, undefined);
});

test('buildAceLmPayload: canonical shape — pinned sampler, passthrough caption, structured meta', () => {
    const p = buildAceLmPayload({
        caption: 'dark symphonic trap-pop, female duet, 140 BPM, haunting',
        lyrics: '[Chorus]\nla la',
        duration: 9999,
        seed: 12345,
        outputFormat: 'mp3',
        qualityTier: 'max',
        meta: { bpm: 140 },
        multiTake: true,
        reference: { audio_ref: 'REFB64', conditioning_strength: 0.6 },
    });
    assert.equal(p.caption, 'dark symphonic trap-pop, female duet, 140 BPM, haunting'); // VERBATIM
    assert.equal(p.lm_negative_prompt, undefined); // no conflicts = no negative prompt
    assert.equal(p.lyrics, '[Chorus]\nla la');
    assert.equal(p.duration, 240); // clamped to documented 240s ceiling
    assert.equal(p.lm_batch_size, 3);
    assert.equal(p.seed, 12345);
    assert.equal(p.output_format, 'mp3');
    assert.equal(p.bpm, 140);
    assert.equal(p.solver, 'euler'); // PINNED
    assert.equal(p.inference_steps, 60);
    assert.equal(p.guidance_scale, 15);
    assert.equal(p.use_cot_caption, true);
    assert.equal(p.audio_ref, 'REFB64');
    assert.equal(p.conditioning_strength, 0.6);
});

test('buildAceLmPayload: conflicts detected on hostile caption become negative prompt', () => {
    const p = buildAceLmPayload({ caption: 'ambient, hardstyle kicks', duration: 60, seed: 1 });
    assert.ok(p.caption.includes('ambient'));
    assert.ok(p.caption.includes('hardstyle')); // STILL THERE — detect only
    assert.equal(p.lm_negative_prompt, 'hardstyle kicks');
    assert.equal(p.solver, 'euler');
    assert.equal(p.inference_steps, 27);
});

test('buildAceLmPayload: single take batch of 1, no reference fields when absent', () => {
    const p = buildAceLmPayload({ caption: 'synthwave', duration: 60, seed: 1 });
    assert.equal(p.lm_batch_size, 1);
    assert.equal(p.audio_ref, undefined);
    assert.equal(p.lyrics, undefined);
});

test('mergeContinuationTake: welds audio_codes, inherits absent metadata, take wins on conflict', () => {
    const cont = { audio_codes: '3101,11837', keyscale: 'Am', timesignature: '4/4', bpm: 140, vocal_language: 'en' };
    const take = { caption: 'new vibe', lyrics: 'x', duration: 45, seed: 7, keyscale: 'Dm' };
    const merged = mergeContinuationTake(cont, take);
    assert.equal(merged.audio_codes, '3101,11837');
    assert.equal(merged.keyscale, 'Dm');
    assert.equal(merged.timesignature, '4/4');
    assert.equal(merged.bpm, 140);
    assert.equal(merged.vocal_language, 'en');
    assert.equal(merged.caption, 'new vibe');
});

test('mergeContinuationTake: no DNA or empty codes = take unchanged (legacy fresh render)', () => {
    const take = { caption: 'x', seed: 1 };
    assert.equal(mergeContinuationTake(null, take), take);
    assert.equal(mergeContinuationTake({}, take), take);
    assert.equal(mergeContinuationTake({ audio_codes: '' }, take), take);
    assert.equal(mergeContinuationTake(null, null), null);
});

test('unwrapAceAudio: handles string, nested result, strips prefix, null on garbage', () => {
    const b64 = 'A'.repeat(200);
    assert.equal(unwrapAceAudio(b64), b64);
    assert.equal(unwrapAceAudio('data:audio/wav;base64,' + b64), b64);
    assert.equal(unwrapAceAudio({ audio_data_base64: 'data:audio/mp3;base64,' + b64 }), b64);
    assert.equal(unwrapAceAudio({ data: { audio_data_base64: b64 } }), b64);
    assert.equal(unwrapAceAudio(null), null);
    assert.equal(unwrapAceAudio({ audio_data_base64: 'short' }), null);
});

test('normalizeAceLyrics: strips fences, collapses gaps, counts sections', () => {
    const { lyrics, sectionCount } = normalizeAceLyrics('```\n[Verse]\nhello\n\n\n\n[Chorus]\nbye\n```');
    assert.equal(lyrics, '[Verse]\nhello\n\n[Chorus]\nbye');
    assert.equal(sectionCount, 2);
});

test('captionToTags: splits, trims, dedupes case-insensitively', () => {
    assert.deepEqual(captionToTags('dark trap-pop, Haunting, dark trap-pop, , whisper vocals'),
        ['dark trap-pop', 'Haunting', 'whisper vocals']);
    assert.deepEqual(captionToTags(''), []);
});
