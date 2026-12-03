#!/usr/bin/env node
/*
 * Runs BeatSync's real beat detector (src/beat_detector.jsx) on an amplitude
 * JSON file, outside After Effects. Use it to tune detection on real music
 * exported with tools/export_amplitude.jsx.
 *
 *   node tools/detect_file.js <file.json> [--sensitivity N] [--threshold N]
 *                             [--minSpacing MS] [--smoothing N] [--adaptive 0|1] [--list]
 *
 * When the file has non-empty "expectedBeats", the result is scored: a
 * detected beat matches an expected one within one frame.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { createEnvironment } = require("../tests/lib/env");

const OPTION_KEYS = ["sensitivity", "threshold", "minSpacing", "smoothing", "adaptive"];

function loadDetector() {
    return createEnvironment().load(["utils.jsx", "beat_detector.jsx"]).beatDetector;
}

/**
 * Greedy one-to-one matching in time order.
 * Returns { matched, missed: [t], extra: [t], precision, recall, f1 }.
 */
function score(detected, expected, tolerance) {
    let i = 0;
    let j = 0;
    let matched = 0;
    const missed = [];
    const extra = [];
    while (i < detected.length && j < expected.length) {
        const d = detected[i];
        const e = expected[j];
        if (Math.abs(d - e) <= tolerance) { matched++; i++; j++; }
        else if (d < e) { extra.push(d); i++; }
        else { missed.push(e); j++; }
    }
    while (i < detected.length) { extra.push(detected[i++]); }
    while (j < expected.length) { missed.push(expected[j++]); }
    const precision = detected.length ? matched / detected.length : 0;
    const recall = expected.length ? matched / expected.length : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return { matched, missed, extra, precision, recall, f1 };
}

/** Detects beats in a parsed fixture. Returns { result, times, score|null }. */
function analyse(fixture, options) {
    const detector = loadDetector();
    const times = fixture.keyframes.map((k) => k.time);
    const values = fixture.keyframes.map((k) => k.value);
    const result = detector.detect(times, values, options || {});
    if (!result.ok) { return { result, times: [], score: null }; }
    const beatTimes = Array.from(result.beats).map((b) => b.time);
    const expected = fixture.expectedBeats || [];
    const tol = 1 / (fixture.frameRate || 30) + 1e-6;
    return { result, times: beatTimes, score: expected.length ? score(beatTimes, expected, tol) : null };
}

function parseArgs(argv) {
    const out = { file: null, options: {}, list: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--list") { out.list = true; continue; }
        if (a.indexOf("--") === 0) {
            const key = a.slice(2);
            if (OPTION_KEYS.indexOf(key) < 0) { throw new Error("Unknown option " + a); }
            const v = Number(argv[++i]);
            if (!isFinite(v)) { throw new Error(a + " needs a number"); }
            out.options[key] = v;
            continue;
        }
        out.file = a;
    }
    if (!out.file) { throw new Error("Usage: node tools/detect_file.js <file.json> [--sensitivity N] [--threshold N] [--minSpacing MS] [--smoothing N] [--adaptive 0|1] [--list]"); }
    return out;
}

function main() {
    let args;
    try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
    const fixture = JSON.parse(fs.readFileSync(path.resolve(args.file), "utf8"));
    const { result, times, score: s } = analyse(fixture, args.options);
    if (!result.ok) { console.error("Detection failed: " + result.error); process.exit(1); }
    const o = result.options;
    console.log(path.basename(args.file) + ": " + fixture.keyframes.length + " keyframes");
    console.log("settings: sensitivity " + o.sensitivity + ", threshold " + o.threshold +
        ", minSpacing " + o.minSpacing + " ms, smoothing " + o.smoothing + ", adaptive " + (o.adaptive ? "on" : "off"));
    console.log(result.count + " beats" + (result.tempo ? ", ~" + Math.round(result.tempo.bpm) + " BPM" : "") +
        " (" + result.candidates + " peaks examined; rejected: " + result.rejectedByThreshold + " threshold, " +
        result.rejectedBySensitivity + " sensitivity, " + result.rejectedBySpacing + " spacing)");
    if (args.list) { console.log(times.map((t) => t.toFixed(3)).join("\n")); }
    if (s) {
        console.log("vs expectedBeats: " + s.matched + " matched, " + s.missed.length + " missed, " +
            s.extra.length + " extra | precision " + s.precision.toFixed(3) + ", recall " +
            s.recall.toFixed(3) + ", F1 " + s.f1.toFixed(3));
        if (s.missed.length) { console.log("missed: " + s.missed.map((t) => t.toFixed(3)).join(", ")); }
        if (s.extra.length) { console.log("extra:  " + s.extra.map((t) => t.toFixed(3)).join(", ")); }
    }
}

if (require.main === module) { main(); }

module.exports = { analyse, score, parseArgs };
