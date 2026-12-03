"use strict";

const assert = require("assert");
const { describe, test } = require("./lib/harness");
const { createEnvironment } = require("./lib/env");

const FD = 1 / 30;

function setup(compOpts) {
    const env = createEnvironment();
    const BS = env.load(["utils.jsx", "animation_engine.jsx"]);
    const comp = env.app.project.addItem(new env.ae.CompItem(Object.assign({
        name: "Music Comp", frameRate: 30, duration: 10, width: 1920, height: 1080
    }, compOpts || {})));
    return { env, BS, e: BS.animationEngine, comp, ae: env.ae };
}

function addLayer(ctx, opts) {
    return ctx.comp.addLayer(new ctx.ae.Layer(Object.assign({ name: "Logo" }, opts || {})));
}

function beatsAt(times, strength) {
    return times.map((t) => ({ time: t, strength: strength === undefined ? 1 : strength }));
}

function close(a, b, msg) {
    assert.ok(Math.abs(a - b) < 1e-9, (msg || "") + " expected " + b + ", got " + a);
}

function closeArr(a, b, msg) {
    assert.strictEqual(a.length, b.length, msg);
    a.forEach((x, i) => close(x, b[i], msg + "[" + i + "]"));
}

function keyTimes(prop) { return prop.keys.map((k) => k.time); }

function generate(ctx, layers, beats, options) {
    const plan = ctx.e.plan(ctx.comp, layers, beats, options);
    assert.strictEqual(plan.ok, true, plan.error);
    const out = ctx.e.apply(plan);
    return { plan, out };
}

describe("animation: timing", () => {
    test("pulse keys: one frame before, on the beat, release up to 6 frames", () => {
        const ctx = setup();
        const s = ctx.e.schedule(ctx.comp, beatsAt([1, 1.5, 2]), 0, 1000);
        assert.strictEqual(s.pulses.length, 3);
        close(s.pulses[0].pre, 1 - FD, "pre");
        close(s.pulses[0].peak, 1, "peak");
        close(s.pulses[0].release, 1 + 6 * FD, "release (gap 15 frames, capped at 6)");
        close(s.pulses[2].release, 2 + 6 * FD, "last release");
    });

    test("release shrinks for close beats and always ends before the next beat", () => {
        const ctx = setup();
        const s = ctx.e.schedule(ctx.comp, beatsAt([1, 1 + 3 * FD, 1 + 5 * FD, 1 + 6 * FD]), 0, 1000);
        // gaps: 3 frames -> 2, 2 frames -> 1, 1 frame -> too close
        assert.strictEqual(s.pulses.length, 3);
        assert.strictEqual(s.tooClose, 1);
        close(s.pulses[0].release, 1 + 2 * FD, "3-frame gap");
        close(s.pulses[1].release, 1 + 4 * FD, "2-frame gap");
        for (let i = 0; i + 1 < s.pulses.length; i++) {
            assert.ok(s.pulses[i].release < s.pulses[i + 1].peak - FD / 2);
        }
    });

    test("release never reaches the next beat, whatever the release share", () => {
        const ctx = setup();
        ctx.e.RELEASE_SHARE = 1;
        const s = ctx.e.schedule(ctx.comp, beatsAt([1, 1 + 2 * FD, 1 + 5 * FD]), 0, 1000);
        close(s.pulses[0].release, 1 + FD, "2-frame gap");
        close(s.pulses[1].release, 1 + 4 * FD, "3-frame gap");
    });

    test("stays inside the composition and the layer's in/out points", () => {
        const ctx = setup({ duration: 3 });
        const last = 89 * FD;
        let s = ctx.e.schedule(ctx.comp, beatsAt([-0.5, 0, 2.9, 3.5]), 0, 1000);
        assert.deepStrictEqual(Array.from(s.pulses).map((p) => Math.round(p.peak / FD)), [0, 87]);
        close(s.pulses[1].release, last, "release clamped to the last frame");
        assert.strictEqual(s.outside, 2);
        // A beat on the last frame has no room to return to rest.
        s = ctx.e.schedule(ctx.comp, beatsAt([last]), 0, 1000);
        assert.strictEqual(s.pulses.length, 0);
        assert.strictEqual(s.outside, 1);
        s = ctx.e.schedule(ctx.comp, beatsAt([0.5, 1, 1.5, 2]), 0.9, 1.6);
        assert.deepStrictEqual(Array.from(s.pulses).map((p) => p.peak), [1, 1.5]);
    });

    test("unsorted beats are handled in time order", () => {
        const ctx = setup();
        const s = ctx.e.schedule(ctx.comp, [{ time: 2, strength: 0 }, { time: 1, strength: 1 }], 0, 1000);
        assert.deepStrictEqual(Array.from(s.pulses).map((p) => p.peak), [1, 2]);
        close(s.pulses[0].factor, 1, "strength follows its beat");
        close(s.pulses[0].release, 1 + 6 * FD, "release");
    });

    test("beat strength maps to 40-100% of the pulse", () => {
        const { e } = setup();
        close(e.strengthFactor(0), 0.4);
        close(e.strengthFactor(1), 1);
        close(e.strengthFactor(0.5), 0.7);
        close(e.strengthFactor(9), 1);
        close(e.strengthFactor(undefined), 1);
    });
});

describe("animation: beat selection", () => {
    const B = [0.2, 1, 0.5, 0.9, 0.1, 0.6].map((st, i) => ({ time: i, strength: st }));
    const t = (list) => Array.from(list).map((b) => b.time);

    test("every beat, every 2nd and every 4th count from the first beat", () => {
        const { e } = setup();
        assert.deepStrictEqual(t(e.selectBeats(B, "all")), [0, 1, 2, 3, 4, 5]);
        assert.deepStrictEqual(t(e.selectBeats(B, "every2")), [0, 2, 4]);
        assert.deepStrictEqual(t(e.selectBeats(B, "every4")), [0, 4]);
        assert.deepStrictEqual(t(e.selectBeats(B.slice().reverse(), "every2")), [0, 2, 4], "time order first");
    });

    test("strongest half keeps beats at or above the median strength", () => {
        const { e } = setup();
        assert.deepStrictEqual(t(e.selectBeats(B, "strong")), [1, 3, 5]);
        const ties = [0.5, 0.5, 0.5].map((st, i) => ({ time: i, strength: st }));
        assert.strictEqual(e.selectBeats(ties, "strong").length, 3);
    });

    test("unknown modes mean every beat; the plan reports what was used", () => {
        const ctx = setup();
        assert.strictEqual(ctx.e.normalizeOptions({ pulseOn: "bogus" }).pulseOn, "all");
        const layer = addLayer(ctx);
        const plan = ctx.e.plan(ctx.comp, [layer], beatsAt([1, 2, 3, 4]), { scale: true, intensity: 50, pulseOn: "every2" });
        assert.strictEqual(plan.beatsUsed, 2);
        assert.strictEqual(plan.pulses, 2);
        // Sparser beats leave room for the full release.
        close(plan.jobs[0].times[2], 1 + 6 * FD, "release");
    });
});

describe("animation: validation", () => {
    test("rejects missing targets, zero intensity, missing beats or layers", () => {
        const ctx = setup();
        const layer = addLayer(ctx);
        const b = beatsAt([1]);
        const cases = [
            [[layer], b, { intensity: 50 }, /Choose at least one/],
            [[layer], b, { scale: true, intensity: 0 }, /Intensity is 0/],
            [[layer], b, { scale: true, intensity: "abc" }, /Intensity is 0/],
            [[layer], [], { scale: true, intensity: 50 }, /no beats/],
            [[layer], [{ time: NaN }], { scale: true, intensity: 50 }, /no valid time/],
            [[], b, { scale: true, intensity: 50 }, /Select the layers/]
        ];
        cases.forEach(([layers, beats, opts, re]) => {
            const plan = ctx.e.plan(ctx.comp, layers, beats, opts);
            assert.strictEqual(plan.ok, false);
            assert.ok(re.test(plan.error), plan.error);
        });
        assert.strictEqual(layer.tp("ADBE Scale").numKeys, 0);
    });

    test("planning writes nothing", () => {
        const ctx = setup();
        const layer = addLayer(ctx);
        const plan = ctx.e.plan(ctx.comp, [layer], beatsAt([1, 2]), { scale: true, opacity: true, position: true, intensity: 50 });
        assert.strictEqual(plan.jobs.length, 3);
        assert.strictEqual(plan.keys, 18);
        ["ADBE Scale", "ADBE Opacity", "ADBE Position"].forEach((m) => assert.strictEqual(layer.tp(m).numKeys, 0, m));
    });
});

describe("animation: values", () => {
    test("scale pulses every component on top of the current value", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { transform: { scale: [80, 50, 100] } });
        const { out } = generate(ctx, [layer], beatsAt([1, 2]), { scale: true, intensity: 50 });
        assert.strictEqual(out.ok, true);
        assert.strictEqual(out.pulses, 2);
        const prop = layer.tp("ADBE Scale");
        assert.strictEqual(prop.numKeys, 6);
        closeArr(prop.keys[0].value, [80, 50, 100], "rest");
        closeArr(prop.keys[1].value, [92, 57.5, 115], "peak: +15% at intensity 50");
        closeArr(prop.keys[2].value, [80, 50, 100], "release");
    });

    test("intensity and beat strength scale the pulse", () => {
        const ctx = setup();
        const a = addLayer(ctx, { name: "A" });
        const b = addLayer(ctx, { name: "B" });
        generate(ctx, [a], beatsAt([1], 1), { scale: true, intensity: 100 });
        generate(ctx, [b], beatsAt([1], 0), { scale: true, intensity: 100 });
        close(a.tp("ADBE Scale").keys[1].value[0], 130, "full");
        close(b.tp("ADBE Scale").keys[1].value[0], 100 * (1 + 0.3 * 0.4), "quiet beat");
    });

    test("opacity rests lower and flashes back to the layer's opacity on the beat", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { transform: { opacity: 80 } });
        generate(ctx, [layer], [{ time: 1, strength: 1 }, { time: 2, strength: 0 }], { opacity: true, intensity: 50 });
        const v = layer.tp("ADBE Opacity").keys.map((k) => k.value);
        close(v[0], 56, "rest = 80 x (1 - 0.3)");
        close(v[1], 80, "full-strength beat");
        close(v[2], 56, "release");
        close(v[4], 56 + 24 * 0.4, "quiet beat");
        v.forEach((x) => assert.ok(x <= 80 && x >= 0));
    });

    test("position lifts Y only, and straightens the motion path", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { transform: { position: [400, 300, 0] } });
        const { out } = generate(ctx, [layer], beatsAt([1, 2]), { position: true, intensity: 50 });
        assert.strictEqual(out.warnings.length, 0);
        const prop = layer.tp("ADBE Position");
        closeArr(prop.keys[1].value, [400, 300 - 0.05 * 0.5 * 1080, 0], "peak");
        closeArr(prop.keys[2].value, [400, 300, 0], "release");
        assert.strictEqual(Object.keys(prop.spatialTangents).length, 6);
        Object.values(prop.spatialTangents).forEach((t) => {
            assert.deepStrictEqual(Array.from(t.in), [0, 0, 0]);
            assert.deepStrictEqual(Array.from(t.out), [0, 0, 0]);
        });
    });

    test("separated dimensions: animates Y Position and leaves Position alone", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { transform: { position: [400, 300, 0], separated: true } });
        const { out } = generate(ctx, [layer], beatsAt([1]), { position: true, intensity: 50 });
        assert.strictEqual(out.ok, true);
        assert.strictEqual(layer.tp("ADBE Position").numKeys, 0);
        const y = layer.tp("ADBE Position_1");
        assert.deepStrictEqual(y.keys.map((k) => k.value), [300, 300 - 27, 300]);
    });

    test("all keys stay inside the composition", () => {
        const ctx = setup({ duration: 2 });
        const layer = addLayer(ctx);
        const beats = beatsAt([0, 0.5, 1, 1.5, 1.95, 2.5]);
        generate(ctx, [layer], beats, { scale: true, opacity: true, position: true, intensity: 100 });
        ["ADBE Scale", "ADBE Opacity", "ADBE Position"].forEach((m) => {
            const t = keyTimes(layer.tp(m));
            assert.ok(t.length > 0);
            t.forEach((x) => assert.ok(x >= 0 && x < 2, m + " key at " + x));
        });
        // A beat at 0 has no room for the pre key.
        close(keyTimes(layer.tp("ADBE Scale"))[0], 0, "first key");
    });
});

describe("animation: easing", () => {
    test("only release keys are eased: Bezier in with zero speed, linear out", () => {
        const ctx = setup();
        const layer = addLayer(ctx);
        generate(ctx, [layer], beatsAt([1, 2]), { scale: true, opacity: true, position: true, intensity: 50 });
        const KIT = ctx.ae.KeyframeInterpolationType;
        [["ADBE Scale", 3], ["ADBE Opacity", 1], ["ADBE Position", 1]].forEach(([m, dims]) => {
            const prop = layer.tp(m);
            const eased = Object.keys(prop.temporalEase).map(Number).sort((a, b) => a - b);
            assert.deepStrictEqual(eased.map((t) => Math.round(t / FD)), [36, 66], m + " release frames");
            eased.forEach((t) => {
                const e = prop.temporalEase[t];
                assert.strictEqual(e.in.length, dims, m);
                assert.strictEqual(e.in[0].speed, 0);
                assert.strictEqual(e.in[0].influence, 75);
                assert.deepStrictEqual(prop.interpolation[t], { in: KIT.BEZIER, out: KIT.LINEAR });
            });
        });
    });

    test("falls back to the ease size After Effects accepts", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { transform: { scaleEaseDims: 2 } });
        const { out } = generate(ctx, [layer], beatsAt([1, 2, 3]), { scale: true, intensity: 50 });
        assert.strictEqual(out.warnings.length, 0);
        const prop = layer.tp("ADBE Scale");
        assert.strictEqual(Object.keys(prop.temporalEase).length, 3);
        assert.strictEqual(prop.easeCalls, 3, "the working size is remembered after the first key");
    });

    test("easing failure leaves linear pulses and a warning", () => {
        const ctx = setup();
        const layer = addLayer(ctx);
        layer.tp("ADBE Opacity").failEase = true;
        const { out } = generate(ctx, [layer], beatsAt([1]), { opacity: true, intensity: 50 });
        assert.strictEqual(out.ok, true);
        assert.strictEqual(layer.tp("ADBE Opacity").numKeys, 3);
        assert.ok(/Opacity pulses on "Logo" settle linearly/.test(out.warnings[0]), out.warnings[0]);
    });

    test("can be switched off", () => {
        const ctx = setup();
        ctx.e.SMOOTH_RELEASE = false;
        const layer = addLayer(ctx);
        generate(ctx, [layer], beatsAt([1]), { scale: true, intensity: 50 });
        assert.strictEqual(Object.keys(layer.tp("ADBE Scale").temporalEase).length, 0);
    });
});

describe("animation: existing animation", () => {
    test("follows existing keyframes and leaves them unchanged", () => {
        const ctx = setup();
        const layer = addLayer(ctx, {
            transform: { keys: { scale: [{ time: 0, value: [100, 100, 100] }, { time: 10, value: [200, 200, 200] }] } }
        });
        const { plan } = generate(ctx, [layer], beatsAt([5]), { scale: true, intensity: 50 });
        assert.strictEqual(plan.propsWithKeys, 1);
        const k = layer.tp("ADBE Scale").keys;
        assert.strictEqual(k.length, 5);
        closeArr(k[0].value, [100, 100, 100], "existing key 1");
        closeArr(k[4].value, [200, 200, 200], "existing key 2");
        close(k[1].value[0], 100 + 100 * (5 - FD) / 10, "pre follows the ramp");
        close(k[2].value[0], 150 * 1.15, "peak on top of the ramp");
        close(k[3].value[0], 100 + 100 * (5 + 6 * FD) / 10, "release follows the ramp");
    });

    test("a beat whose pulse would touch an existing keyframe is skipped", () => {
        const ctx = setup();
        const layer = addLayer(ctx, {
            transform: { keys: { opacity: [{ time: 1 + 3 * FD, value: 55 }, { time: 2 - FD, value: 66 }] } }
        });
        const { plan } = generate(ctx, [layer], beatsAt([1, 2, 3]), { opacity: true, intensity: 50 });
        assert.strictEqual(plan.collisions, 2);
        assert.strictEqual(plan.pulses, 1);
        const keys = layer.tp("ADBE Opacity").keys;
        assert.strictEqual(keys.length, 5);
        assert.deepStrictEqual(keys.slice(0, 2).map((k) => k.value), [55, 66]);
    });

    test("generating twice adds nothing the second time", () => {
        const ctx = setup();
        const layer = addLayer(ctx);
        const b = beatsAt([1, 2, 3]);
        generate(ctx, [layer], b, { scale: true, intensity: 50 });
        const before = JSON.stringify(layer.tp("ADBE Scale").keys);
        const plan = ctx.e.plan(ctx.comp, [layer], b, { scale: true, intensity: 50 });
        assert.strictEqual(plan.pulses, 0);
        assert.strictEqual(plan.collisions, 3);
        assert.deepStrictEqual(Array.from(plan.skippedLayers).map((s) => s.reason), ["already has keyframes on every beat"]);
        ctx.e.apply(plan);
        assert.strictEqual(JSON.stringify(layer.tp("ADBE Scale").keys), before);
    });

    test("an expression on the property is reported", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { transform: { expressions: { scale: "wiggle(2, 10)" } } });
        const plan = ctx.e.plan(ctx.comp, [layer], beatsAt([1]), { scale: true, intensity: 50 });
        assert.ok(plan.notes.some((n) => /expression/.test(n)), plan.notes.join());
        assert.strictEqual(plan.pulses, 1);
    });
});

describe("animation: layers that cannot be animated", () => {
    test("locked, audio-only, transform-less and deleted layers are skipped with a reason", () => {
        const ctx = setup();
        const ok = addLayer(ctx, { name: "OK" });
        const locked = addLayer(ctx, { name: "Locked", locked: true });
        const audio = addLayer(ctx, { name: "Song", hasVideo: false });
        const light = addLayer(ctx, { name: "Light", noTransform: true });
        const gone = addLayer(ctx, { name: "Gone" });
        ctx.comp.removeLayer(gone);
        const { plan, out } = generate(ctx, [ok, locked, audio, light, gone], beatsAt([1]), { scale: true, intensity: 50 });
        assert.deepStrictEqual(Array.from(plan.skippedLayers).map((s) => s.name + " " + s.reason), [
            "Locked is locked",
            "Song has no video (audio-only layer)",
            "Light has no Transform properties",
            "(deleted layer) no longer exists"
        ]);
        assert.strictEqual(out.layers, 1);
        assert.strictEqual(locked.tp("ADBE Scale").numKeys, 0);
    });

    test("a missing property is noted and the others are still animated", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { name: "Cam", transform: { noScale: true } });
        const { plan } = generate(ctx, [layer], beatsAt([1]), { scale: true, position: true, intensity: 50 });
        assert.ok(plan.notes.some((n) => /"Cam" has no Scale property/.test(n)), plan.notes.join());
        assert.strictEqual(layer.tp("ADBE Position").numKeys, 3);
    });

    test("a layer whose in/out range has no beats is reported", () => {
        const ctx = setup();
        const layer = addLayer(ctx, { inPoint: 5, outPoint: 6 });
        const plan = ctx.e.plan(ctx.comp, [layer], beatsAt([1, 2]), { scale: true, intensity: 50 });
        assert.strictEqual(plan.jobs.length, 0);
        assert.ok(/no beats between its in and out points/.test(plan.skippedLayers[0].reason));
    });
});

describe("animation: write errors", () => {
    test("a failed write reports what was written and points to Undo", () => {
        const ctx = setup();
        const a = addLayer(ctx, { name: "A" });
        const b = addLayer(ctx, { name: "B" });
        const plan = ctx.e.plan(ctx.comp, [a, b], beatsAt([1]), { scale: true, intensity: 50 });
        b.tp("ADBE Scale").failWrites = true;
        const out = ctx.e.apply(plan);
        assert.strictEqual(out.ok, false);
        assert.ok(/Scale of "B"/.test(out.error), out.error);
        assert.ok(/3 keyframes were added; use Edit > Undo/.test(out.error), out.error);
    });

    test("failing to straighten the motion path is only a warning", () => {
        const ctx = setup();
        const layer = addLayer(ctx);
        layer.tp("ADBE Position").failTangents = true;
        const { out } = generate(ctx, [layer], beatsAt([1]), { position: true, intensity: 50 });
        assert.strictEqual(out.ok, true);
        assert.ok(/motion path of "Logo" may curve/.test(out.warnings[0]), out.warnings[0]);
        assert.strictEqual(layer.tp("ADBE Position").numKeys, 3);
    });

    test("same-named layers are counted separately", () => {
        const ctx = setup();
        const a = addLayer(ctx, { name: "Dup" });
        const b = addLayer(ctx, { name: "Dup" });
        const { out } = generate(ctx, [a, b], beatsAt([1]), { scale: true, intensity: 50 });
        assert.strictEqual(out.layers, 2);
    });
});
