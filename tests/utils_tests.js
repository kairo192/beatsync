"use strict";

const assert = require("assert");
const { describe, test } = require("./lib/harness");
const { createEnvironment, MODULES } = require("./lib/env");

function setup() {
    const env = createEnvironment();
    const BS = env.load(MODULES.slice(0, 1)); // utils only
    return { env, BS, u: BS.utils };
}

describe("utils: language helpers", () => {
    test("trimString removes surrounding whitespace", () => {
        const { u } = setup();
        assert.strictEqual(u.trimString("  Both Channels \t"), "Both Channels");
    });

    test("parseNumber accepts dot and comma decimals, rejects garbage", () => {
        const { u } = setup();
        assert.strictEqual(u.parseNumber("0.5"), 0.5);
        assert.strictEqual(u.parseNumber(" 0,5 "), 0.5);
        assert.strictEqual(u.parseNumber("-12"), -12);
        assert.strictEqual(u.parseNumber(".25"), 0.25);
        assert.ok(isNaN(u.parseNumber("")));
        assert.ok(isNaN(u.parseNumber("abc")));
        assert.ok(isNaN(u.parseNumber("12abc")));
        assert.ok(isNaN(u.parseNumber("1e5")));
    });

    test("isFiniteNumber rejects NaN, Infinity and strings", () => {
        const { u } = setup();
        assert.ok(u.isFiniteNumber(0));
        assert.ok(!u.isFiniteNumber(NaN));
        assert.ok(!u.isFiniteNumber(Infinity));
        assert.ok(!u.isFiniteNumber("3"));
    });

    test("clamp and roundTo", () => {
        const { u } = setup();
        assert.strictEqual(u.clamp(5, 0, 3), 3);
        assert.strictEqual(u.clamp(-1, 0, 3), 0);
        assert.strictEqual(u.roundTo(1.23456, 2), 1.23);
    });

    test("indexOf works on arrays without Array.prototype.indexOf semantics drift", () => {
        const { u } = setup();
        assert.strictEqual(u.indexOf(["a", "b"], "b"), 1);
        assert.strictEqual(u.indexOf(["a", "b"], "c"), -1);
    });

    test("formatSeconds", () => {
        const { u } = setup();
        assert.strictEqual(u.formatSeconds(83.4567), "1:23.457");
        assert.strictEqual(u.formatSeconds(0), "0:00.000");
        assert.strictEqual(u.formatSeconds(-1.5), "-0:01.500");
        assert.strictEqual(u.formatSeconds(NaN), "--");
    });

    test("formatCompTime adds the comp's start timecode for display", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({ frameRate: 25, displayStartTime: 3600 });
        assert.strictEqual(u.formatCompTime(1, comp), "1:00:01:00");
    });

    test("errorMessage includes the line number when present", () => {
        const { u } = setup();
        assert.strictEqual(u.errorMessage({ message: "boom", line: 12 }), "boom (line 12)");
        assert.strictEqual(u.errorMessage("plain"), "plain");
    });
});

describe("utils: After Effects helpers", () => {
    test("getActiveComp reports a missing composition", () => {
        const { env, u } = setup();
        env.app.project.activeItem = null;
        const res = u.getActiveComp();
        assert.strictEqual(res.comp, null);
        assert.ok(/No active composition/.test(res.error));
    });

    test("getActiveComp rejects non-composition items", () => {
        const { env, u } = setup();
        env.app.project.activeItem = new env.ae.FootageItem("song.wav");
        const res = u.getActiveComp();
        assert.strictEqual(res.comp, null);
        assert.ok(/not a composition/.test(res.error));
    });

    test("getActiveComp returns the active comp", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({ name: "Main" });
        env.app.project.activeItem = comp;
        assert.strictEqual(u.getActiveComp().comp, comp);
    });

    test("findCompById", () => {
        const { env, u } = setup();
        const comp = env.app.project.addItem(new env.ae.CompItem({ name: "A" }));
        env.app.project.addItem(new env.ae.FootageItem("x"));
        assert.strictEqual(u.findCompById(comp.id), comp);
        assert.strictEqual(u.findCompById(-5), null);
    });

    test("isValidRef detects deleted layers", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({});
        const layer = comp.addLayer(new env.ae.Layer({ name: "L" }));
        assert.ok(u.isValidRef(layer));
        comp.removeLayer(layer);
        assert.ok(!u.isValidRef(layer));
        assert.ok(!u.isValidRef(null));
    });

    test("resolveLayer follows a layer after reordering (by id)", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({});
        const a = comp.addLayer(new env.ae.Layer({ name: "A" }));
        comp.addLayer(new env.ae.Layer({ name: "B" }));
        const desc = u.describeLayer(a);
        comp.moveLayer(a, 2);
        assert.strictEqual(u.resolveLayer(comp, desc), a);
    });

    test("resolveLayer falls back to the name when Layer.id is unavailable", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({});
        const a = comp.addLayer(new env.ae.Layer({ name: "A", id: undefined }));
        comp.addLayer(new env.ae.Layer({ name: "B" }), true);
        a.__target.id = undefined;
        const desc = { index: 1, name: "A", id: null }; // stale index
        assert.strictEqual(u.resolveLayer(comp, desc), a);
    });

    test("resolveLayer does not substitute a same-named layer when the id is gone", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({});
        const a = comp.addLayer(new env.ae.Layer({ name: "Audio Amplitude" }));
        comp.addLayer(new env.ae.Layer({ name: "Audio Amplitude" }));
        const desc = u.describeLayer(a); // index 1
        comp.removeLayer(a);             // the other one is now index 1
        assert.strictEqual(u.resolveLayer(comp, desc), null);
    });

    test("without Layer.id, the name fallback refuses ambiguous duplicate names", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({});
        const a = comp.addLayer(new env.ae.Layer({ name: "Audio Amplitude" }));
        const solid = comp.addLayer(new env.ae.Layer({ name: "Solid" }));
        const b = comp.addLayer(new env.ae.Layer({ name: "Audio Amplitude" }));
        [a, solid, b].forEach((l) => { l.__target.id = undefined; });
        const desc = u.describeLayer(b);           // index 3, no id
        comp.moveLayer(solid, 3);                  // b is now index 2, index 3 is Solid
        assert.strictEqual(u.resolveLayer(comp, desc), null);
        // Unchanged positions still resolve, and unique names still use the fallback.
        assert.strictEqual(u.resolveLayer(comp, u.describeLayer(b)), b);
        const sDesc = { index: 1, name: "Solid", id: null };
        assert.strictEqual(u.resolveLayer(comp, sDesc), solid);
    });

    test("formatDuration ignores the comp's start timecode", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({ frameRate: 25, displayStartTime: 3600 });
        assert.strictEqual(u.formatDuration(30, comp), "0:00:30:00");
    });

    test("resolveLayer returns null for deleted layers", () => {
        const { env, u } = setup();
        const comp = new env.ae.CompItem({});
        const a = comp.addLayer(new env.ae.Layer({ name: "A" }));
        const desc = u.describeLayer(a);
        comp.removeLayer(a);
        assert.strictEqual(u.resolveLayer(comp, desc), null);
    });

    test("withUndo closes the undo group even when the operation throws", () => {
        const { env, u } = setup();
        assert.throws(() => u.withUndo("Test", () => { throw new Error("fail"); }), /fail/);
        assert.strictEqual(env.app.undoDepth, 0);
        assert.strictEqual(env.app.undoGroups[0], "BeatSync: Test");
        assert.strictEqual(u.withUndo("Ok", () => 42), 42);
        assert.strictEqual(env.app.undoDepth, 0);
    });

    test("preferences round-trip as strings and are validated on read", () => {
        const { env, u } = setup();
        u.setPref("sensitivity", 70);
        assert.strictEqual(env.app.settings.store["BeatSync/sensitivity"], "70");
        assert.strictEqual(u.getNumberPref("sensitivity", 50, 0, 100), 70);
        u.setPref("sensitivity", "garbage");
        assert.strictEqual(u.getNumberPref("sensitivity", 50, 0, 100), 50);
        u.setPref("sensitivity", 500);
        assert.strictEqual(u.getNumberPref("sensitivity", 50, 0, 100), 100);
        u.setPref("flag", false);
        assert.strictEqual(u.getBoolPref("flag", true), false);
        assert.strictEqual(u.getBoolPref("missing", true), true);
    });
});
