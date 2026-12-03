"use strict";

const assert = require("assert");
const path = require("path");
const { describe, test } = require("./lib/harness");
const { createEnvironment } = require("./lib/env");

const SAMPLE = require(path.join(__dirname, "sample_amplitude_data.json"));
const FRAME = 1 / SAMPLE.frameRate;

function setup() {
    const env = createEnvironment();
    const BS = env.load(["utils.jsx", "beat_detector.jsx"]);
    return { d: BS.beatDetector, env };
}

function sample() {
    return {
        times: SAMPLE.keyframes.map((k) => k.time),
        values: SAMPLE.keyframes.map((k) => k.value)
    };
}

/** Frame-based signal helper: values[i] at i / fps. */
function signal(values, fps) {
    const f = fps || 30;
    return { times: values.map((v, i) => i / f), values };
}

function times(res) { return Array.from(res.beats).map((b) => b.time); }

/** Every expected time has a detected beat within `tol` seconds. */
function assertContains(res, expected, tol) {
    const got = times(res);
    expected.forEach((t) => {
        assert.ok(got.some((x) => Math.abs(x - t) <= tol), "missing beat at " + t + " (got " + got.join(", ") + ")");
    });
}

function assertSpacing(res, minMs) {
    const got = times(res);
    for (let i = 1; i < got.length; i++) {
        assert.ok(got[i] - got[i - 1] >= minMs / 1000 - 1e-9,
            "beats " + got[i - 1] + " and " + got[i] + " are closer than " + minMs + " ms");
    }
}

describe("beat_detector: sample amplitude data (synthetic 120 BPM)", () => {
    test("default settings find exactly the expected kicks, frame-accurate", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, {});
        assert.ok(res.ok, res.error);
        assert.strictEqual(res.count, SAMPLE.expectedBeats.length);
        assertContains(res, SAMPLE.expectedBeats, 1e-6);
    });

    test("does not classify every keyframe as a beat", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, { sensitivity: 100, threshold: 0, minSpacing: 50, smoothing: 0 });
        assert.ok(res.count > 0);
        assert.ok(res.count < s.values.length / 4, "too many beats: " + res.count);
    });

    test("off-beat hi-hats are ignored at default sensitivity", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, { minSpacing: 50 });
        const hats = SAMPLE.expectedBeats.map((t) => t + 8 * FRAME);
        hats.forEach((h) => assert.ok(!times(res).some((x) => Math.abs(x - h) < 1e-6), "hi-hat detected at " + h));
    });

    test("high sensitivity, low threshold and short spacing also pick up the hi-hats", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, { sensitivity: 100, threshold: 0, minSpacing: 50 });
        assertContains(res, SAMPLE.expectedBeats, 1e-6);
        assert.ok(res.count >= 38, "expected kicks + most hi-hats, got " + res.count);
    });

    test("tempo estimate is ~120 BPM", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, {});
        assert.ok(Math.abs(res.tempo.bpm - 120) < 0.5, String(res.tempo.bpm));
    });

    test("beats are sorted and use the input keyframe times unchanged", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, {});
        const got = times(res);
        for (let i = 1; i < got.length; i++) { assert.ok(got[i] > got[i - 1]); }
        Array.from(res.beats).forEach((b) => {
            assert.strictEqual(b.time, s.times[b.keyIndex]);
            assert.strictEqual(b.value, s.values[b.keyIndex]);
            assert.ok(b.strength >= 0 && b.strength <= 1);
        });
    });
});

describe("beat_detector: parameters", () => {
    test("minimum spacing is always respected and the stronger peak wins", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, { minSpacing: 600 });
        assertSpacing(res, 600);
        // Accented kicks (every 4th beat, 38+ vs 28+) must survive.
        const accents = SAMPLE.expectedBeats.filter((t, i) => i % 4 === 0);
        assertContains(res, accents, 1e-6);
        assert.ok(res.rejectedBySpacing > 0);
    });

    test("spacing exactly equal to the minimum is allowed", () => {
        const { d } = setup();
        const v = new Array(60).fill(0);
        [5, 20, 35, 50].forEach((i) => { v[i] = 10; });          // every 0.5 s at 30 fps
        const s = signal(v);
        const res = d.detect(s.times, s.values, { minSpacing: 500, smoothing: 0 });
        assert.strictEqual(res.count, 4);
    });

    test("global mode: threshold 100 keeps at most the single loudest peak", () => {
        const { d } = setup();
        const s = sample();
        const res = d.detect(s.times, s.values, { threshold: 100, adaptive: 0 });
        assert.ok(res.count <= 1);
        assert.ok(res.rejectedByThreshold > 0);
    });

    test("raising the threshold never adds beats", () => {
        const { d } = setup();
        const s = sample();
        let prev = Infinity;
        [0, 20, 40, 60, 80, 100].forEach((t) => {
            const c = d.detect(s.times, s.values, { threshold: t, sensitivity: 100, minSpacing: 50 }).count;
            assert.ok(c <= prev, "threshold " + t + " gave " + c + " > " + prev);
            prev = c;
        });
    });

    test("raising sensitivity never removes beats (spacing disabled as a factor)", () => {
        const { d } = setup();
        const s = sample();
        let prev = -1;
        [0, 25, 50, 75, 100].forEach((sens) => {
            const c = d.detect(s.times, s.values, { sensitivity: sens, threshold: 0, minSpacing: 50 }).count;
            assert.ok(c >= prev, "sensitivity " + sens + " gave " + c + " < " + prev);
            prev = c;
        });
    });

    test("sensitivity rejects small bumps that pass the threshold", () => {
        const { d } = setup();
        // Loud sustained level (50) with a small ripple (+2 every 10 frames),
        // plus one real kick (100). Ripples pass the threshold but barely rise.
        const v = [];
        for (let i = 0; i < 90; i++) { v.push(50 + (i % 10 === 0 ? 2 : 0)); }
        v[45] = 100; v[46] = 70; v[47] = 55;
        const s = signal(v);
        const low = d.detect(s.times, s.values, { sensitivity: 50, threshold: 0, smoothing: 0 });
        assert.deepStrictEqual(times(low), [s.times[45]]);
        assert.ok(low.rejectedBySensitivity > 0);
        const high = d.detect(s.times, s.values, { sensitivity: 100, threshold: 0, smoothing: 0 });
        assert.ok(high.count > 1, String(high.count));
    });

    test("out-of-range and string options are clamped and defaulted", () => {
        const { d } = setup();
        const o = d.normalizeOptions({ sensitivity: 500, threshold: -3, minSpacing: "abc", smoothing: "2,6" });
        assert.strictEqual(o.sensitivity, 100);
        assert.strictEqual(o.threshold, 0);
        assert.strictEqual(o.minSpacing, 250);
        assert.strictEqual(o.smoothing, 3);
        const r = d.detect(sample().times, sample().values, { minSpacing: 1 });
        assert.strictEqual(r.options.minSpacing, 50);
    });

    test("requiredRise decreases linearly with sensitivity", () => {
        const { d } = setup();
        assert.ok(Math.abs(d.requiredRise(0) - 0.5) < 1e-12);
        assert.ok(Math.abs(d.requiredRise(100) - 0.02) < 1e-12);
        assert.ok(d.requiredRise(50) < d.requiredRise(49));
    });
});

describe("beat_detector: smoothing and peak shapes", () => {
    test("smooth() is a centred, edge-truncated moving average", () => {
        const { d } = setup();
        assert.deepStrictEqual(Array.from(d.smooth([0, 3, 6, 9], 1)), [1.5, 3, 6, 7.5]);
        assert.deepStrictEqual(Array.from(d.smooth([1, 2, 3], 0)), [1, 2, 3]);
    });

    test("smoothing merges a jittery double spike; timing comes from the raw maximum", () => {
        const { d } = setup();
        const v = new Array(60).fill(1);
        v[30] = 20; v[31] = 4; v[32] = 22; // jittery transient, raw max at 32
        const s = signal(v);
        const raw = d.detect(s.times, s.values, { smoothing: 0, minSpacing: 50, sensitivity: 100, threshold: 0 });
        assert.strictEqual(raw.count, 2);
        const smooth = d.detect(s.times, s.values, { smoothing: 2, minSpacing: 50, sensitivity: 100, threshold: 0 });
        assert.strictEqual(smooth.count, 1);
        assert.strictEqual(smooth.beats[0].keyIndex, 32);
    });

    test("a plateau counts once, at its first sample", () => {
        const { d } = setup();
        const v = new Array(30).fill(0);
        v[10] = 9; v[11] = 9; v[12] = 9;
        const s = signal(v);
        const res = d.detect(s.times, s.values, { smoothing: 0 });
        assert.strictEqual(res.count, 1);
        assert.strictEqual(res.beats[0].keyIndex, 10);
    });

    test("a plateau that keeps rising is not a peak", () => {
        const { d } = setup();
        const s = signal([0, 0, 5, 5, 9, 1, 0, 0]);
        const res = d.detect(s.times, s.values, { smoothing: 0, threshold: 0, sensitivity: 100 });
        assert.strictEqual(res.count, 1);
        assert.strictEqual(res.beats[0].keyIndex, 4);
    });

    test("first and last samples are never beats; a monotonic ramp has none", () => {
        const { d } = setup();
        const up = signal([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        assert.strictEqual(d.detect(up.times, up.values, { smoothing: 0, threshold: 0, sensitivity: 100 }).count, 0);
        const edges = signal([9, 0, 0, 0, 0, 0, 9]);
        assert.strictEqual(d.detect(edges.times, edges.values, { smoothing: 0, threshold: 0, sensitivity: 100 }).count, 0);
    });

    test("flat signal returns no beats and flags it", () => {
        const { d } = setup();
        const s = signal(new Array(50).fill(7));
        const res = d.detect(s.times, s.values, {});
        assert.ok(res.ok);
        assert.strictEqual(res.count, 0);
        assert.strictEqual(res.flat, true);
    });

    test("low-level noise alone produces no beats at default settings", () => {
        const { d } = setup();
        let seed = 7;
        const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const v = [];
        for (let i = 0; i < 300; i++) { v.push(5 + rand()); }
        const s = signal(v);
        // Normalisation stretches noise to 0-1; the contrast test must reject it.
        const res = d.detect(s.times, s.values, {});
        assert.strictEqual(res.count, 0, "noise produced " + res.count + " beats");
    });

    test("spacing uses real time, so non-uniform keyframe times are handled", () => {
        const { d } = setup();
        const t = [0, 0.1, 0.2, 0.3, 0.35, 0.4, 1.0, 1.1, 1.2];
        const v = [0, 0, 10, 0, 9, 0, 0, 10, 0];
        const res = d.detect(t, v, { smoothing: 0, minSpacing: 200, threshold: 0, sensitivity: 100 });
        assert.deepStrictEqual(times(res), [0.2, 1.1]);
    });
});

describe("beat_detector: input validation", () => {
    test("rejects mismatched, short, non-numeric or unordered input", () => {
        const { d } = setup();
        assert.ok(/matching/.test(d.detect([0, 1], [1], {}).error));
        assert.ok(/at least 3/.test(d.detect([0, 1], [1, 2], {}).error));
        assert.ok(/not a valid number/.test(d.detect([0, 1, 2], [1, NaN, 2], {}).error));
        assert.ok(/must increase/.test(d.detect([0, 2, 1], [1, 2, 3], {}).error));
        assert.ok(!d.detect(null, null).ok);
    });

    test("summarize describes the result in one line", () => {
        const { d } = setup();
        const s = sample();
        const line = d.summarize(d.detect(s.times, s.values, {}), null);
        assert.ok(/^22 beats \| first 0:01\.000 \| last 0:11\.500 \| ~120 BPM$/.test(line), line);
        assert.strictEqual(d.summarize(d.detect([0, 1, 2], [1, 1, 1], {}), null), "No beats detected.");
    });
});

/* ---------------------------------------------------------------------- */
/* Adaptive (local) loudness                                               */
/* ---------------------------------------------------------------------- */

function prng(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * 16 s at 30 fps, 120 BPM: a quiet verse (kicks about a quarter as loud)
 * until 8 s, then a loud chorus. Off-beat hi-hats throughout.
 */
function dynamicTrack() {
    const r = prng(7);
    const fps = 30;
    const n = 16 * fps;
    const v = new Array(n).fill(0);
    const beats = [];
    for (let i = 0; i < n; i++) {
        const t = i / fps;
        v[i] = (t < 8 ? 1.5 : 8) + r() * (t < 8 ? 0.6 : 2);
    }
    for (let b = 0; 0.5 + b * 0.5 < 16 - 0.2; b++) {
        const t = 0.5 + b * 0.5;
        const f = Math.round(t * fps);
        const loud = t >= 8;
        beats.push(f / fps);
        const peak = (loud ? 30 : 7) + r() * (loud ? 4 : 1.5);
        for (let k = 0; k < 10 && f + k < n; k++) { v[f + k] += peak * Math.exp(-k / 2.2); }
        if (f + 8 < n) { v[f + 8] += (loud ? 4 : 1) + r() * 1.5; }
    }
    return { times: v.map((x, i) => i / fps), values: v, beats };
}

describe("beat_detector: adaptive loudness", () => {
    test("adaptive is on by default and can be switched off", () => {
        const { d } = setup();
        assert.strictEqual(d.normalizeOptions({}).adaptive, 1);
        assert.strictEqual(d.normalizeOptions({ adaptive: 0 }).adaptive, 0);
        assert.strictEqual(d.normalizeOptions({ adaptive: 7 }).adaptive, 1);
    });

    test("a quiet verse keeps its beats next to a loud chorus", () => {
        const { d } = setup();
        const tr = dynamicTrack();
        const quietExpected = tr.beats.filter((t) => t < 8);
        const adaptive = d.detect(tr.times, tr.values, {});
        const global = d.detect(tr.times, tr.values, { adaptive: 0 });
        const inVerse = (res) => times(res).filter((t) => t < 8);
        assert.strictEqual(inVerse(global).length, 0, "global mode loses the verse (the problem being fixed)");
        assert.ok(inVerse(adaptive).length >= 12, "verse beats found: " + inVerse(adaptive).length + "/" + quietExpected.length);
        // No false beats: every detected beat is a real kick (within one frame).
        times(adaptive).forEach((t) => assert.ok(tr.beats.some((b) => Math.abs(b - t) <= 1 / 30 + 1e-6), "extra beat at " + t));
        // The chorus is unaffected.
        assert.deepStrictEqual(times(adaptive).filter((t) => t >= 8), times(global).filter((t) => t >= 8));
    });

    test("strength stays relative to the whole track", () => {
        const { d } = setup();
        const tr = dynamicTrack();
        const res = d.detect(tr.times, tr.values, {});
        Array.from(res.beats).forEach((b) => {
            if (b.time < 7.5) { assert.ok(b.strength < 0.4, "verse beat strength " + b.strength); }
            if (b.time >= 8) { assert.ok(b.strength > 0.6, "chorus beat strength " + b.strength); }
        });
    });

    test("near-silence before the music produces no beats", () => {
        const { d } = setup();
        const r = prng(9);
        const s0 = sample();
        const times0 = [];
        const values0 = [];
        for (let i = 0; i < 300; i++) { times0.push(i / 30); values0.push(0.3 + r() * 0.4); }
        const res = d.detect(times0.concat(s0.times.map((t) => t + 10)), values0.concat(s0.values), {});
        assert.strictEqual(times(res).filter((t) => t < 10).length, 0);
        assert.strictEqual(times(res).filter((t) => t >= 10).length, SAMPLE.expectedBeats.length);
    });

    test("the sample track gives the same beats in both modes", () => {
        const { d } = setup();
        const s0 = sample();
        assert.deepStrictEqual(times(d.detect(s0.times, s0.values, {})), times(d.detect(s0.times, s0.values, { adaptive: 0 })));
    });

    test("localRange matches a direct computation", () => {
        const { d } = setup();
        const r = prng(11);
        const s0 = Array.from({ length: 200 }, () => Math.floor(r() * 50));
        [1, 3, 17, 500].forEach((w) => {
            const res = d.localRange(s0, w, 10);
            for (let i = 0; i < s0.length; i++) {
                const win = s0.slice(Math.max(0, i - w), Math.min(s0.length, i + w + 1));
                const lo = Math.min(...win);
                assert.strictEqual(res.lo[i], lo, "lo w=" + w + " i=" + i);
                assert.strictEqual(res.span[i], Math.max(Math.max(...win) - lo, 10), "span w=" + w + " i=" + i);
            }
        });
    });
});
