"use strict";

const assert = require("assert");
const path = require("path");
const { describe, test } = require("./lib/harness");
const { createEnvironment, MODULES } = require("./lib/env");

const SAMPLE = require(path.join(__dirname, "sample_amplitude_data.json"));

function setup(compOpts) {
    const env = createEnvironment();
    const BS = env.load(MODULES.slice(0, 2)); // utils + audio_reader
    const comp = env.app.project.addItem(new env.ae.CompItem(Object.assign({
        name: "Music Comp", frameRate: SAMPLE.frameRate, duration: SAMPLE.duration
    }, compOpts || {})));
    env.app.project.activeItem = comp;
    return { env, BS, r: BS.audioReader, comp, ae: env.ae };
}

function sampleKeys() {
    return SAMPLE.keyframes.map((k) => ({ time: k.time, value: k.value }));
}

describe("audio_reader: finding the Both Channels slider", () => {
    test("finds the slider by its English name", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys()));
        const found = r.findBothChannels(layer, false);
        assert.ok(found.ok);
        assert.strictEqual(found.method, "name");
        assert.strictEqual(found.slider.name, "Both Channels");
        assert.strictEqual(found.warnings.length, 0);
    });

    test("falls back to the third slider when names are localized", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys(), {
            layerName: "Audioamplitude",
            names: ["Linker Kanal", "Rechter Kanal", "Beide Kanäle"]
        }));
        const found = r.findBothChannels(layer, false);
        assert.ok(found.ok);
        assert.strictEqual(found.method, "position");
        assert.strictEqual(found.slider.name, "Beide Kanäle");
        assert.strictEqual(found.warnings.length, 1);
        assert.ok(r.isAmplitudeLayer(layer));
    });

    test("a single keyframed slider is only accepted when explicitly chosen", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(new ae.Layer({
            name: "My Amp", effects: [ae.sliderEffect("Amp", sampleKeys())]
        }));
        assert.ok(!r.findBothChannels(layer, false).ok);
        assert.ok(!r.isAmplitudeLayer(layer));
        const loose = r.findBothChannels(layer, true);
        assert.ok(loose.ok);
        assert.strictEqual(loose.method, "single");
        assert.strictEqual(r.describeLayerProblem(layer), null);
    });

    test("ambiguous sliders produce an explanation listing them", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(new ae.Layer({
            name: "Rig", effects: [ae.sliderEffect("Bounce", sampleKeys()), ae.sliderEffect("Wiggle", sampleKeys())]
        }));
        const found = r.findBothChannels(layer, true);
        assert.ok(!found.ok);
        const msg = r.describeLayerProblem(layer);
        assert.ok(/"Bounce"/.test(msg) && /"Wiggle"/.test(msg) && /Both Channels/.test(msg), msg);
    });

    test("an unkeyed slider named Both Channels is not auto-detected", () => {
        const { r, comp, ae } = setup();
        const rig = comp.addLayer(new ae.Layer({ name: "Rig", effects: [ae.sliderEffect("Both Channels", [])] }));
        assert.ok(!r.isAmplitudeLayer(rig));
        assert.strictEqual(r.listAmplitudeLayers(comp).length, 0);
        // Explicitly chosen, it is accepted so read() can say "no keyframes".
        assert.ok(r.findBothChannels(rig, true).ok);
        assert.ok(/no keyframes/.test(r.read(comp, rig).error));
    });

    test("a keyframed Both Channels wins over an earlier unkeyed one", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(new ae.Layer({ name: "Audio Amplitude", effects: [
            ae.sliderEffect("Both Channels", []), ae.sliderEffect("Both Channels", sampleKeys())
        ] }));
        assert.ok(r.isAmplitudeLayer(layer));
        const found = r.findBothChannels(layer, true);
        assert.ok(found.ok);
        assert.strictEqual(found.slider.index, 2);
        const data = r.read(comp, layer);
        assert.ok(data.ok, data.error);
        assert.strictEqual(data.count, SAMPLE.keyframes.length);
    });

    test("sliders without any keyframes point to Convert Audio to Keyframes, not renaming", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(new ae.Layer({ name: "Null 1", effects: [ae.sliderEffect("Slider Control", [])] }));
        const msg = r.describeLayerProblem(layer);
        assert.ok(/none of them has keyframes/.test(msg) && /Convert Audio to Keyframes/.test(msg), msg);
        assert.ok(!/Rename/.test(msg), msg);
    });

    test("non-slider effects are ignored", () => {
        const { r, comp, ae } = setup();
        const blur = new ae.PropertyGroup("Gaussian Blur", "ADBE Gaussian Blur 2", []);
        const layer = comp.addLayer(new ae.Layer({ name: "Blurred", effects: [blur] }));
        assert.strictEqual(r.findSliderEffects(layer).length, 0);
        assert.ok(/not an Audio Amplitude layer/.test(r.describeLayerProblem(layer)));
    });

    test("an audio layer without amplitude data explains Convert Audio to Keyframes", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(new ae.Layer({ name: "song.wav", hasAudio: true }));
        const msg = r.describeLayerProblem(layer);
        assert.ok(/Convert Audio to Keyframes/.test(msg), msg);
        assert.ok(/song\.wav/.test(msg));
    });

    test("layers without an Effects group (camera/light) are handled", () => {
        const { r, comp, ae } = setup();
        const cam = comp.addLayer(new ae.Layer({ name: "Camera 1", noEffects: true }));
        assert.ok(!r.isAmplitudeLayer(cam));
        assert.ok(/not an Audio Amplitude layer/.test(r.describeLayerProblem(cam)));
    });

    test("deleted layers are reported, not thrown", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys()));
        comp.removeLayer(layer);
        assert.ok(!r.isAmplitudeLayer(layer));
        assert.ok(/no longer exists/.test(r.describeLayerProblem(layer)));
    });

    test("listAmplitudeLayers and listAudioLayerNames scan the comp", () => {
        const { r, comp, ae } = setup();
        comp.addLayer(new ae.Layer({ name: "Title" }));
        comp.addLayer(new ae.Layer({ name: "song.wav", hasAudio: true }));
        comp.addLayer(ae.amplitudeLayer(sampleKeys()), true);
        const list = r.listAmplitudeLayers(comp);
        assert.strictEqual(list.length, 1);
        assert.strictEqual(list[0].name, "Audio Amplitude");
        assert.strictEqual(list[0].index, 1);
        assert.deepStrictEqual(Array.from(r.listAudioLayerNames(comp)), ["song.wav"]);
    });
});

describe("audio_reader: reading keyframes", () => {
    test("reads every keyframe of the sample data with correct times and values", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys()));
        const data = r.read(comp, layer);
        assert.ok(data.ok, data.error);
        assert.strictEqual(data.count, SAMPLE.keyframes.length);
        assert.strictEqual(data.numKeys, SAMPLE.keyframes.length);
        SAMPLE.keyframes.forEach((k, i) => {
            assert.strictEqual(data.times[i], k.time);
            assert.strictEqual(data.values[i], k.value);
        });
        const max = Math.max.apply(null, SAMPLE.keyframes.map((k) => k.value));
        const min = Math.min.apply(null, SAMPLE.keyframes.map((k) => k.value));
        assert.strictEqual(data.max, max);
        assert.strictEqual(data.min, min);
        assert.ok(Math.abs(data.keyInterval - 1 / 30) < 1e-5);
        assert.strictEqual(data.effectName, "Both Channels");
        assert.strictEqual(data.method, "name");
        assert.strictEqual(data.compId, comp.id);
        assert.strictEqual(data.warnings.length, 0, data.warnings.join("\n"));
    });

    test("reads the Both Channels values, not Left/Right", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys()));
        const data = r.read(comp, layer);
        // mock Left = 0.9x, Right = 1.1x of Both
        assert.strictEqual(data.values[50], SAMPLE.keyframes[50].value);
    });

    test("zero keyframes is an explicit error that points to Convert Audio to Keyframes", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(new ae.Layer({ name: "Audio Amplitude", effects: [
            ae.sliderEffect("Left Channel", []), ae.sliderEffect("Right Channel", []),
            ae.sliderEffect("Both Channels", [])
        ] }));
        const data = r.read(comp, layer);
        assert.ok(!data.ok);
        assert.ok(/no keyframes/.test(data.error) && /Convert Audio to Keyframes/.test(data.error), data.error);
    });

    test("too few keyframes is an error", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer([{ time: 0, value: 1 }, { time: 1 / 30, value: 5 }]));
        const data = r.read(comp, layer);
        assert.ok(!data.ok);
        assert.ok(/only has 2 keyframe/.test(data.error), data.error);
    });

    test("keyframes outside the comp are dropped with a warning", () => {
        const { r, comp, ae } = setup({ duration: 5 });
        // Amplitude layer shifted 1 s earlier: keys from -1 s to 11 s.
        const keys = sampleKeys().map((k) => ({ time: k.time - 1, value: k.value }));
        const layer = comp.addLayer(ae.amplitudeLayer(keys));
        const data = r.read(comp, layer);
        assert.ok(data.ok, data.error);
        assert.ok(data.times[0] >= 0);
        assert.ok(data.times[data.times.length - 1] < 5);
        assert.strictEqual(data.count, 150); // 0 .. 4.9667 s at 30 fps
        assert.ok(data.skippedOutside > 0);
        assert.ok(data.warnings.some((w) => /outside the composition/.test(w)));
    });

    test("all keyframes outside the comp is an error", () => {
        const { r, comp, ae } = setup({ duration: 5 });
        const keys = sampleKeys().map((k) => ({ time: k.time + 20, value: k.value }));
        const layer = comp.addLayer(ae.amplitudeLayer(keys));
        const data = r.read(comp, layer);
        assert.ok(!data.ok);
        assert.ok(/inside the composition/.test(data.error), data.error);
    });

    test("flat amplitude (silence) is an error", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(ae.framesToKeys(new Array(90).fill(0), 30)));
        const data = r.read(comp, layer);
        assert.ok(!data.ok);
        assert.ok(/identical/.test(data.error), data.error);
    });

    test("an expression on the slider produces a warning", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys(), {
            bothExtra: { expression: "value * 2", expressionEnabled: true }
        }));
        const data = r.read(comp, layer);
        assert.ok(data.ok);
        assert.ok(data.warnings.some((w) => /expression/.test(w)));
    });

    test("keyframe spacing that does not match the comp frame rate is reported", () => {
        const { r, comp, ae } = setup({ frameRate: 30 });
        const values = SAMPLE.keyframes.slice(0, 200).map((k) => k.value);
        const layer = comp.addLayer(ae.amplitudeLayer(ae.framesToKeys(values, 24)));
        const data = r.read(comp, layer);
        assert.ok(data.ok, data.error);
        assert.ok(Math.abs(data.keyInterval - 1 / 24) < 1e-9);
        assert.ok(data.warnings.some((w) => /different frame rate/.test(w)));
    });

    test("gaps between keyframes are reported", () => {
        const { r, comp, ae } = setup();
        const keys = sampleKeys().filter((k, i) => i < 100 || i > 120);
        const layer = comp.addLayer(ae.amplitudeLayer(keys));
        const data = r.read(comp, layer);
        assert.ok(data.ok);
        assert.ok(data.warnings.some((w) => /1 gap/.test(w)));
    });

    test("non-numeric keyframe values are skipped with a warning", () => {
        const { r, comp, ae } = setup();
        const keys = sampleKeys();
        keys[10].value = NaN;
        const layer = comp.addLayer(ae.amplitudeLayer(keys));
        const data = r.read(comp, layer);
        assert.ok(data.ok);
        assert.strictEqual(data.skippedInvalid, 1);
        assert.strictEqual(data.count, keys.length - 1);
        assert.ok(data.warnings.some((w) => /invalid/.test(w)));
    });

    test("localized layer reads with a position-based warning", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys(), {
            names: ["Canal gauche", "Canal droit", "Deux canaux"]
        }));
        const data = r.read(comp, layer);
        assert.ok(data.ok);
        assert.strictEqual(data.effectName, "Deux canaux");
        assert.strictEqual(data.method, "position");
        assert.ok(data.warnings.some((w) => /third slider/.test(w)));
    });

    test("invalid comp or layer references return errors instead of throwing", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys()));
        comp.removeLayer(layer);
        const data = r.read(comp, layer);
        assert.ok(!data.ok);
        assert.ok(/no longer exists/.test(data.error));
        assert.ok(!r.read(null, layer).ok);
    });

    test("an audio layer passed to read() explains how to generate amplitude data", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(new ae.Layer({ name: "song.wav", hasAudio: true }));
        const data = r.read(comp, layer);
        assert.ok(!data.ok);
        assert.ok(/Convert Audio to Keyframes/.test(data.error));
    });

    test("progress callback reaches 100% and errors in it are ignored", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys()));
        const seen = [];
        const data = r.read(comp, layer, { onProgress: (f) => { seen.push(f); throw new Error("UI gone"); } });
        assert.ok(data.ok);
        assert.strictEqual(seen[seen.length - 1], 1);
    });

    test("summarize produces a one-line description", () => {
        const { r, comp, ae } = setup();
        const layer = comp.addLayer(ae.amplitudeLayer(sampleKeys()));
        const data = r.read(comp, layer);
        const s = r.summarize(data, comp);
        assert.ok(/^360 amplitude keys/.test(s), s);
        assert.ok(!/\n/.test(s));
    });
});
