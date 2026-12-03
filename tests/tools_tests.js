"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { describe, test } = require("./lib/harness");
const { createEnvironment, ROOT } = require("./lib/env");
const detectFile = require("../tools/detect_file");

const SAMPLE = require(path.join(__dirname, "sample_amplitude_data.json"));
const EXPORT_TOOL = path.join(ROOT, "tools", "export_amplitude.jsx");

/** Loads the export tool without running it, with a comp holding the sample layer. */
function exportEnv(opts) {
    const o = opts || {};
    const env = createEnvironment();
    const comp = env.app.project.addItem(new env.ae.CompItem({ name: o.compName || "Song \"A\"", frameRate: 30, duration: 12 }));
    env.app.project.activeItem = comp;
    const layer = comp.addLayer(env.ae.amplitudeLayer(SAMPLE.keyframes.map((k) => ({ time: k.time, value: k.value }))));
    layer.selected = o.selected !== false;
    env.global.BEATSYNC_EXPORT_NO_RUN = true;
    env.runScript(EXPORT_TOOL);
    return { env, comp, layer, tool: env.global.BeatSync.exportTool, BS: env.global.BeatSync };
}

/** Gives the mock File the write API and a save dialog answering `target`. */
function mockFileWrites(env, target, canWrite) {
    const F = env.sandbox.File;
    F.saveDialog = () => (target === null ? null : new F(target));
    F.prototype.open = function () { if (canWrite === false) { return false; } this._buf = ""; return true; };
    F.prototype.write = function (t) { this._buf += t; return true; };
    F.prototype.close = function () { if (this._buf !== undefined) { fs.writeFileSync(this.fsName, this._buf); } return true; };
}

describe("tools: export_amplitude.jsx", () => {
    test("JSON strings are escaped, including non-ASCII", () => {
        const { tool } = exportEnv();
        assert.strictEqual(tool.quote("a\"b\\c\ndé"), "\"a\\\"b\\\\c\\nd\\u00e9\"");
        assert.strictEqual(JSON.parse(tool.quote("x\ty\u0001")), "x\ty\u0001");
    });

    test("exported data round-trips and detects the same beats", () => {
        const { tool, comp, layer, BS } = exportEnv();
        const data = BS.audioReader.read(comp, layer);
        const parsed = JSON.parse(tool.toJSON(data));
        assert.strictEqual(parsed.synthetic, false);
        assert.strictEqual(parsed.source.comp, "Song \"A\"");
        assert.strictEqual(parsed.frameRate, 30);
        assert.strictEqual(parsed.keyframes.length, SAMPLE.keyframes.length);
        parsed.keyframes.forEach((k, i) => {
            assert.ok(Math.abs(k.time - SAMPLE.keyframes[i].time) < 1e-6);
            assert.ok(Math.abs(k.value - SAMPLE.keyframes[i].value) < 1e-4);
        });
        const a = detectFile.analyse(parsed, {});
        assert.deepStrictEqual(a.times, detectFile.analyse(SAMPLE, {}).times);
    });

    test("run() saves the file, adding .json", () => {
        const { env, tool } = exportEnv();
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "beatsync-export-"));
        try {
            mockFileWrites(env, path.join(dir, "clip"));
            const saved = tool.run();
            assert.ok(saved);
            const parsed = JSON.parse(fs.readFileSync(path.join(dir, "clip.json"), "utf8"));
            assert.strictEqual(parsed.keyframes.length, SAMPLE.keyframes.length);
            assert.ok(/Saved 360 keyframes/.test(env.alerts[0].message));
            assert.strictEqual(env.app.undoGroups.length, 0, "the project is not modified");
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    test("run() explains a write failure, a cancel and a missing selection", () => {
        let r = exportEnv();
        mockFileWrites(r.env, path.join(os.tmpdir(), "never-written.json"), false);
        assert.strictEqual(r.tool.run(), null);
        assert.ok(/Allow Scripts to Write Files and Access Network/.test(r.env.alerts[0].message));

        r = exportEnv();
        mockFileWrites(r.env, null);
        assert.strictEqual(r.tool.run(), null);
        assert.strictEqual(r.env.alerts.length, 0, "cancel is silent");

        r = exportEnv({ selected: false });
        mockFileWrites(r.env, null);
        assert.strictEqual(r.tool.run(), null);
        assert.ok(/Select exactly one Audio Amplitude layer/.test(r.env.alerts[0].message));
    });
});

describe("tools: detect_file.js", () => {
    test("scores matches within tolerance, one-to-one", () => {
        const s = detectFile.score([1, 2.02, 3, 3.5], [1, 2, 3.04, 4], 0.034);
        assert.strictEqual(s.matched, 2);
        assert.deepStrictEqual(s.missed, [3.04, 4]);
        assert.deepStrictEqual(s.extra, [3, 3.5]);
        assert.strictEqual(s.precision, 0.5);
        assert.strictEqual(s.recall, 0.5);
        assert.strictEqual(detectFile.score([], [], 0.03).f1, 0);
    });

    test("the synthetic sample scores perfectly with default settings", () => {
        const a = detectFile.analyse(SAMPLE, {});
        assert.strictEqual(a.score.f1, 1);
    });

    test("argument parsing", () => {
        const a = detectFile.parseArgs(["x.json", "--minSpacing", "400", "--list"]);
        assert.strictEqual(a.file, "x.json");
        assert.strictEqual(a.options.minSpacing, 400);
        assert.strictEqual(a.list, true);
        assert.throws(() => detectFile.parseArgs(["x.json", "--bogus", "1"]), /Unknown option/);
        assert.throws(() => detectFile.parseArgs(["x.json", "--threshold", "abc"]), /needs a number/);
        assert.throws(() => detectFile.parseArgs([]), /Usage/);
    });
});

describe("fixtures: real music (tests/fixtures/*.json)", () => {
    const dir = path.join(__dirname, "fixtures");
    const files = fs.readdirSync(dir).filter((f) => /\.json$/.test(f)).sort();
    files.forEach((f) => {
        const fixture = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
        if (!fixture.expectedBeats || fixture.expectedBeats.length === 0) { return; }
        test(f + " meets its F1 target", () => {
            const a = detectFile.analyse(fixture, fixture.settings || {});
            assert.ok(a.result.ok, a.result.error);
            const min = fixture.minF1 || 0.9;
            assert.ok(a.score.f1 >= min, "F1 " + a.score.f1.toFixed(3) + " < " + min +
                "; missed " + a.score.missed.join(", ") + "; extra " + a.score.extra.join(", "));
        });
    });
    test("fixture folder is documented", () => {
        assert.ok(fs.existsSync(path.join(dir, "README.md")));
    });
});
