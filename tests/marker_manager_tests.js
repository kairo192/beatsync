"use strict";

const assert = require("assert");
const { describe, test } = require("./lib/harness");
const { createEnvironment } = require("./lib/env");

function setup(compOpts) {
    const env = createEnvironment();
    const BS = env.load(["utils.jsx", "marker_manager.jsx"]);
    const comp = env.app.project.addItem(new env.ae.CompItem(Object.assign({
        name: "Music Comp", frameRate: 30, duration: 10
    }, compOpts || {})));
    return { env, BS, mm: BS.markerManager, comp, prop: comp.markerProperty };
}

/** Beats every 0.5 s starting at 1 s (frame-aligned at 30 fps). */
function beats(n, start, gap) {
    const out = [];
    for (let i = 0; i < n; i++) {
        out.push({ time: (start === undefined ? 1 : start) + i * (gap || 0.5), strength: 0.5 + (i % 2) * 0.5 });
    }
    return out;
}

function markerList(prop) {
    return prop.keys.map((k) => ({ time: k.time, comment: k.value.comment, params: k.value.getParameters() }));
}

describe("markers: identification", () => {
    test("comment format includes index, total and strength", () => {
        const { mm } = setup();
        assert.strictEqual(mm.buildComment(3, 22, { strength: 0.874 }), "BeatSync beat 3/22 | strength 87%");
        assert.strictEqual(mm.buildComment(1, 1, { strength: 7 }), "BeatSync beat 1/1 | strength 100%");
        assert.strictEqual(mm.buildComment(1, 2, {}), "BeatSync beat 1/2");
    });

    test("generated markers are recognised by parameter or by comment pattern only", () => {
        const { mm, env } = setup();
        const MV = env.ae.MarkerValue;
        assert.strictEqual(mm.isGenerated(new MV("anything", "", "", "", "", { BeatSync: "generated" })), true);
        assert.strictEqual(mm.isGenerated(new MV("BeatSync beat 4/10 | strength 50%")), true);
        assert.strictEqual(mm.isGenerated(new MV("BeatSync beat 4/10")), true);
        assert.strictEqual(mm.isGenerated(new MV("Beat 4")), false);
        assert.strictEqual(mm.isGenerated(new MV("BeatSync beat notes for the edit")), false);
        assert.strictEqual(mm.isGenerated(new MV("Chorus - BeatSync beat 4/10")), false);
        assert.strictEqual(mm.isGenerated(new MV("x", "", "", "", "", { BeatSync: "mine" })), false);
        assert.strictEqual(mm.isGenerated(new MV("")), false);
        assert.strictEqual(mm.isGenerated(null), false);
    });

    test("composition without marker scripting support is reported, nothing written", () => {
        const { mm, comp } = setup({ noMarkerProperty: true });
        assert.strictEqual(mm.isAvailable(comp), false);
        const res = mm.createMarkers(comp, beats(3));
        assert.strictEqual(res.ok, false);
        assert.ok(/does not let scripts create composition markers/.test(res.error));
        assert.strictEqual(mm.clearGenerated(comp).ok, false);
        assert.strictEqual(mm.listMarkers(comp).ok, false);
    });
});

describe("markers: create", () => {
    test("one tagged marker per beat, on frames, in order", () => {
        const { mm, comp, prop } = setup();
        const b = beats(4);
        const res = mm.createMarkers(comp, b);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.created, 4);
        assert.strictEqual(res.removed, 0);
        assert.strictEqual(res.tagged, true);
        const list = markerList(prop);
        assert.deepStrictEqual(list.map((m) => m.time), [1, 1.5, 2, 2.5]);
        assert.strictEqual(list[0].comment, "BeatSync beat 1/4 | strength 50%");
        assert.strictEqual(list[1].comment, "BeatSync beat 2/4 | strength 100%");
        list.forEach((m) => assert.strictEqual(m.params.BeatSync, "generated"));
        prop.keys.forEach((k) => assert.strictEqual(k.value.duration, 0));
    });

    test("times are snapped to the nearest frame", () => {
        const { mm, comp, prop } = setup({ frameRate: 25 });
        mm.createMarkers(comp, [{ time: 1.0000000001 }, { time: 2.019 }, { time: 2.021 }]);
        const t = prop.keys.map((k) => k.time);
        assert.strictEqual(t[0], 1);
        assert.ok(Math.abs(t[1] - 2.0) < 1e-12, t[1]);
        assert.ok(Math.abs(t[2] - 2.04) < 1e-12, t[2]);
    });

    test("never replaces or moves user markers; beats on their frame are skipped", () => {
        const { mm, comp, prop } = setup({
            markers: [
                { time: 1.5, comment: "Drop" },          // exactly on a beat
                { time: 2.01, comment: "Vocal in" },      // within half a frame of beat 2.0
                { time: 4.2, comment: "Note" }            // nowhere near a beat
            ]
        });
        const res = mm.createMarkers(comp, beats(4));
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.created, 2);
        assert.strictEqual(res.skippedOccupied, 2);
        const list = markerList(prop);
        assert.deepStrictEqual(list.map((m) => m.comment), [
            "BeatSync beat 1/4 | strength 50%", "Drop", "Vocal in",
            "BeatSync beat 4/4 | strength 100%", "Note"
        ]);
        assert.deepStrictEqual(list.filter((m) => !m.params.BeatSync).map((m) => m.time), [1.5, 2.01, 4.2]);
    });

    test("running again replaces previous BeatSync markers instead of duplicating", () => {
        const { mm, comp, prop } = setup({ markers: [{ time: 0.2, comment: "Intro" }] });
        mm.createMarkers(comp, beats(6));
        assert.strictEqual(prop.numKeys, 7);
        const res = mm.createMarkers(comp, beats(3, 3));
        assert.strictEqual(res.removed, 6);
        assert.strictEqual(res.created, 3);
        assert.deepStrictEqual(prop.keys.map((k) => k.time), [0.2, 3, 3.5, 4]);
        assert.strictEqual(prop.keys[0].value.comment, "Intro");
    });

    test("beats outside the composition are skipped", () => {
        const { mm, comp, prop } = setup({ duration: 2 });
        const res = mm.createMarkers(comp, [{ time: -0.5 }, { time: 1 }, { time: 2 }, { time: 5 }]);
        assert.strictEqual(res.created, 1);
        assert.strictEqual(res.skippedOutside, 3);
        assert.deepStrictEqual(prop.keys.map((k) => k.time), [1]);
    });

    test("two beats on the same frame produce one marker", () => {
        const { mm, comp, prop } = setup({ frameRate: 12 });
        const res = mm.createMarkers(comp, [{ time: 1.0 }, { time: 1.03 }, { time: 2.0 }]);
        assert.strictEqual(res.created, 2);
        assert.strictEqual(res.skippedDuplicate, 1);
        assert.strictEqual(prop.numKeys, 2);
    });

    test("invalid input is rejected before anything is changed", () => {
        const { mm, comp, prop } = setup({ markers: [{ time: 1, comment: "Mine" }] });
        mm.createMarkers(comp, beats(2, 3));
        const before = JSON.stringify(markerList(prop));
        [[], null, [{ time: NaN }], [{ time: 1 }, {}], [{ time: "1" }]].forEach((input) => {
            const res = mm.createMarkers(comp, input);
            assert.strictEqual(res.ok, false, JSON.stringify(input));
            assert.strictEqual(JSON.stringify(markerList(prop)), before);
        });
    });

    test("a write failure is reported with a pointer to Undo", () => {
        const { mm, comp, prop } = setup();
        let calls = 0;
        const original = prop.setValueAtTime.bind(prop);
        prop.setValueAtTime = (t, v) => {
            if (++calls === 3) { throw new Error("disk on fire"); }
            original(t, v);
        };
        const res = mm.createMarkers(comp, beats(5));
        assert.strictEqual(res.ok, false);
        assert.strictEqual(res.created, 2);
        assert.ok(/disk on fire/.test(res.error));
        assert.ok(/2 were created; use Edit > Undo/.test(res.error), res.error);
    });

    test("without marker parameters the comment still identifies the markers", () => {
        const { mm, comp, prop } = setup({ markers: [{ time: 0.1, comment: "Mine" }] });
        prop.stripParameters = true;
        const res = mm.createMarkers(comp, beats(3));
        assert.strictEqual(res.tagged, true); // setParameters itself worked; AE dropped them
        prop.keys.forEach((k) => assert.deepStrictEqual(k.value.getParameters(), {}));
        const cleared = mm.clearGenerated(comp);
        assert.strictEqual(cleared.removed, 3);
        assert.deepStrictEqual(markerList(prop).map((m) => m.comment), ["Mine"]);
    });

    test("setParameters failing is reported as untagged", () => {
        const { mm, comp, env } = setup();
        const proto = env.ae.MarkerValue.prototype;
        const original = proto.setParameters;
        proto.setParameters = () => { throw new Error("unsupported"); };
        try {
            const res = mm.createMarkers(comp, beats(2));
            assert.strictEqual(res.ok, true);
            assert.strictEqual(res.tagged, false);
            assert.strictEqual(res.created, 2);
        } finally {
            proto.setParameters = original;
        }
    });
});

describe("markers: clear", () => {
    test("removes only BeatSync markers, including interleaved and edited ones", () => {
        const { mm, comp, prop } = setup({
            markers: [{ time: 0.5, comment: "A" }, { time: 1.75, comment: "B" }, { time: 9, comment: "C" }]
        });
        mm.createMarkers(comp, beats(5));
        // The user edits a generated marker's comment: the parameter still identifies it.
        const edited = prop.keys.find((k) => k.time === 2);
        edited.value.comment = "my note";
        const res = mm.clearGenerated(comp);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removed, 5);
        assert.strictEqual(res.kept, 3);
        assert.deepStrictEqual(markerList(prop).map((m) => m.comment), ["A", "B", "C"]);
    });

    test("nothing to remove", () => {
        const { mm, comp, prop } = setup({ markers: [{ time: 1, comment: "Mine" }] });
        const res = mm.clearGenerated(comp);
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.removed, 0);
        assert.strictEqual(prop.numKeys, 1);
    });

    test("a removal failure is reported", () => {
        const { mm, comp, prop } = setup();
        mm.createMarkers(comp, beats(2));
        prop.failRemove = true;
        const res = mm.clearGenerated(comp);
        assert.strictEqual(res.ok, false);
        assert.ok(/Could not remove a BeatSync marker/.test(res.error));
    });

    test("listMarkers separates generated from user markers", () => {
        const { mm, comp } = setup({ markers: [{ time: 0.5, comment: "A" }] });
        mm.createMarkers(comp, beats(2));
        const list = mm.listMarkers(comp);
        assert.strictEqual(list.total, 3);
        assert.deepStrictEqual(Array.from(list.userTimes), [0.5]);
        assert.deepStrictEqual(Array.from(list.generated).map((g) => g.index), [2, 3]);
    });
});
