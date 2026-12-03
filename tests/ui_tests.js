"use strict";

const assert = require("assert");
const path = require("path");
const { describe, test } = require("./lib/harness");
const { createEnvironment, MODULES, ROOT } = require("./lib/env");

const SAMPLE = require(path.join(__dirname, "sample_amplitude_data.json"));

function keys() {
    return SAMPLE.keyframes.map((k) => ({ time: k.time, value: k.value }));
}

/** Builds a project with an optional comp, then the panel inside a docked Panel. */
function setup(build) {
    const env = createEnvironment();
    const BS = env.load(MODULES);
    const ae = env.ae;
    let comp = null;
    if (build !== false) {
        comp = env.app.project.addItem(new ae.CompItem({ name: "Music Comp", frameRate: 30, duration: 12 }));
        env.app.project.activeItem = comp;
        if (typeof build === "function") { build(comp, ae); }
    }
    const panel = new env.sui.Panel();
    const ctl = BS.ui.buildPanel(panel, { ok: true, errors: [], warnings: [], aeVersion: "mock", os: "mock" });
    return { env, BS, ae, comp, panel, ctl, c: ctl.controls };
}

function statusColor(c) {
    const pen = c.status.graphics.foregroundColor;
    return pen && pen.color ? pen.color.slice(0, 3).join(",") : "";
}
const RED = "1,0.45,0.45";
const GREEN = "0.47,0.82,0.47";
const AMBER = "0.96,0.76,0.32";

describe("ui: panel construction", () => {
    test("builds inside a dockable Panel without opening a window", () => {
        const { ctl, panel } = setup();
        assert.strictEqual(ctl.window, panel);
        assert.strictEqual(ctl.isPanel, true);
    });

    test("opens a floating palette when not launched as a panel", () => {
        const env = createEnvironment();
        const BS = env.load(MODULES);
        const ctl = BS.ui.buildPanel(env.global, null);
        assert.strictEqual(ctl.isPanel, false);
        assert.strictEqual(ctl.window.type, "palette");
        assert.strictEqual(ctl.window.shown, true);
    });

    test("contains every control required by the specification", () => {
        const { c } = setup();
        ["title", "version", "compName", "compDetails", "refreshBtn", "layerList", "useSelectedBtn",
            "howToBtn", "readBtn", "detectBtn", "createMarkersBtn", "clearMarkersBtn", "generateBtn",
            "status", "intensity"].forEach((k) => assert.ok(c[k], "missing control " + k));
        ["sensitivity", "threshold", "minSpacing", "smoothing"].forEach((k) => assert.ok(c.params[k], k));
        ["animScale", "animOpacity", "animPosition"].forEach((k) => assert.ok(c.targets[k], k));
        assert.ok(/^v\d+\.\d+\.\d+$/.test(c.version.text));
    });

    test("every control is enabled and has a tooltip", () => {
        const { c } = setup();
        [c.createMarkersBtn, c.clearMarkersBtn, c.generateBtn, c.detectBtn, c.readBtn].forEach((b) => {
            assert.strictEqual(b.enabled, true, b.text);
            assert.ok(b.helpTip && !/Not available yet/.test(b.helpTip), b.text);
        });
        assert.strictEqual(c.intensity.slider.enabled, true);
        Object.keys(c.targets).forEach((k) => {
            assert.strictEqual(c.targets[k].enabled, true, k);
            assert.ok(/on every beat/.test(c.targets[k].helpTip), k);
        });
    });
});

describe("ui: composition and layer discovery", () => {
    test("no active composition shows a warning, not an error dialog", () => {
        const { c, env } = setup(false);
        assert.strictEqual(c.compName.text, "No composition");
        assert.ok(/No active composition/.test(c.status.text));
        assert.strictEqual(statusColor(c), AMBER);
        assert.strictEqual(env.alerts.length, 0);
        assert.strictEqual(c.layerList.enabled, false);
    });

    test("shows comp info and lists amplitude layers on startup", () => {
        const { c, ctl } = setup((comp, ae) => {
            comp.addLayer(new ae.Layer({ name: "song.wav", hasAudio: true }));
            comp.addLayer(ae.amplitudeLayer(keys()), true);
        });
        assert.strictEqual(c.compName.text, "Music Comp");
        assert.ok(/1920x1080 \| 30 fps/.test(c.compDetails.text), c.compDetails.text);
        assert.ok(/2 layers/.test(c.compDetails.text));
        assert.strictEqual(c.layerList.items.length, 1);
        assert.strictEqual(c.layerList.items[0].text, "#1  Audio Amplitude");
        assert.strictEqual(c.layerList.selection.index, 0);
        assert.strictEqual(ctl.state.layers.length, 1);
        assert.strictEqual(statusColor(c), GREEN);
    });

    test("comp duration is shown without the start timecode offset", () => {
        const env = createEnvironment();
        const BS = env.load(MODULES);
        const comp = env.app.project.addItem(new env.ae.CompItem({ duration: 12, displayStartTime: 3600 }));
        env.app.project.activeItem = comp;
        const ctl = BS.ui.buildPanel(new env.sui.Panel(), null);
        assert.ok(/\| 0:00:12:00 \|/.test(ctl.controls.compDetails.text), ctl.controls.compDetails.text);
    });

    test("comp with audio but no amplitude layer tells the user what to do", () => {
        const { c } = setup((comp, ae) => {
            comp.addLayer(new ae.Layer({ name: "song.wav", hasAudio: true }));
        });
        assert.ok(/Convert Audio to Keyframes/.test(c.status.text));
        assert.ok(/song\.wav/.test(c.status.text));
    });

    test("comp without audio says so", () => {
        const { c } = setup(() => {});
        assert.ok(/no audio layers/.test(c.status.text));
    });

    test("How to... shows the Convert Audio to Keyframes instructions", () => {
        const { c, env } = setup();
        c.howToBtn.onClick();
        assert.strictEqual(env.alerts.length, 1);
        assert.ok(/Animation > Keyframe Assistant > Convert Audio to Keyframes/.test(env.alerts[0].message));
    });

    test("About shows version and that no AE version is verified yet", () => {
        const { c, env, BS } = setup();
        c.aboutBtn.onClick();
        assert.ok(env.alerts[0].message.indexOf(BS.VERSION) >= 0);
        assert.ok(/^\d+\.\d+\.\d+$/.test(BS.VERSION));
        assert.ok(/Verified After Effects versions: none yet/.test(env.alerts[0].message));
    });
});

describe("ui: Use Selected", () => {
    test("nothing selected", () => {
        const { c } = setup();
        c.useSelectedBtn.onClick();
        assert.ok(/Select the Audio Amplitude layer/.test(c.status.text));
        assert.strictEqual(statusColor(c), RED);
    });

    test("several layers selected", () => {
        const { c } = setup((comp, ae) => {
            comp.addLayer(new ae.Layer({ name: "A", selected: true }));
            comp.addLayer(new ae.Layer({ name: "B", selected: true }));
        });
        c.useSelectedBtn.onClick();
        assert.ok(/2 layers are selected/.test(c.status.text));
    });

    test("selected audio layer explains Convert Audio to Keyframes", () => {
        const { c } = setup((comp, ae) => {
            comp.addLayer(new ae.Layer({ name: "song.wav", hasAudio: true, selected: true }));
        });
        c.useSelectedBtn.onClick();
        assert.ok(/Convert Audio to Keyframes/.test(c.status.text));
        assert.strictEqual(statusColor(c), RED);
    });

    test("selected hand-made amplitude slider is added to the list and survives Refresh", () => {
        const { c, ctl } = setup((comp, ae) => {
            comp.addLayer(new ae.Layer({ name: "My Amp", selected: true,
                effects: [ae.sliderEffect("Amp", keys())] }));
        });
        assert.strictEqual(ctl.state.layers.length, 0);
        c.useSelectedBtn.onClick();
        assert.strictEqual(ctl.state.layers.length, 1);
        assert.strictEqual(c.layerList.selection.text, "#1  My Amp");
        c.refreshBtn.onClick();
        assert.strictEqual(ctl.state.layers.length, 1);
        assert.strictEqual(c.layerList.selection.text, "#1  My Amp");
    });
});

describe("ui: Read Amplitude", () => {
    test("reads data and shows a summary", () => {
        const { c, ctl } = setup((comp, ae) => { comp.addLayer(ae.amplitudeLayer(keys())); });
        c.readBtn.onClick();
        assert.ok(ctl.state.amplitude && ctl.state.amplitude.ok);
        assert.strictEqual(ctl.state.amplitude.count, 360);
        assert.ok(/^360 amplitude keys/.test(c.ampInfo.text), c.ampInfo.text);
        assert.ok(/Read 360 keyframes/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), GREEN);
    });

    test("without any amplitude layer gives guidance", () => {
        const { c, ctl } = setup(() => {});
        c.readBtn.onClick();
        assert.strictEqual(ctl.state.amplitude, null);
        assert.ok(/Choose an Audio Amplitude layer first/.test(c.status.text));
    });

    test("layer deleted after refresh: error and list refresh, no exception", () => {
        let amp;
        const { c, ctl, comp } = setup((cmp, ae) => { amp = cmp.addLayer(ae.amplitudeLayer(keys())); });
        comp.removeLayer(amp);
        c.readBtn.onClick();
        assert.ok(/could not be found/.test(c.status.text), c.status.text);
        assert.strictEqual(ctl.state.layers.length, 0);
    });

    test("layer moved after refresh is still found", () => {
        let amp;
        const { c, ctl, comp } = setup((cmp, ae) => {
            amp = cmp.addLayer(ae.amplitudeLayer(keys()));
            cmp.addLayer(new ae.Layer({ name: "BG" }));
        });
        comp.moveLayer(amp, 2);
        c.readBtn.onClick();
        assert.ok(ctl.state.amplitude && ctl.state.amplitude.ok, c.status.text);
    });

    test("keyframes removed after refresh: explicit error", () => {
        let amp;
        const { c, ctl } = setup((cmp, ae) => { amp = cmp.addLayer(ae.amplitudeLayer(keys())); });
        amp.effects.property(3).property(1).keys = [];
        c.readBtn.onClick();
        assert.strictEqual(ctl.state.amplitude, null);
        assert.ok(/no keyframes/.test(c.status.text));
    });

    test("warnings are shown, with full details in the tooltip", () => {
        const { c, ctl } = setup((comp, ae) => {
            comp.addLayer(ae.amplitudeLayer(keys(), { names: ["L", "R", "B"],
                bothExtra: { expression: "x", expressionEnabled: true } }));
        });
        c.readBtn.onClick();
        assert.ok(ctl.state.amplitude.ok);
        assert.strictEqual(statusColor(c), AMBER);
        assert.ok(/\+1 more/.test(c.status.text), c.status.text);
        assert.ok(/expression/.test(c.status.helpTip));
    });

    test("switching the active comp refreshes instead of acting on the wrong comp", () => {
        const { c, ctl, env, ae } = setup((comp, ae2) => { comp.addLayer(ae2.amplitudeLayer(keys())); });
        const other = env.app.project.addItem(new ae.CompItem({ name: "Other" }));
        env.app.project.activeItem = other;
        c.readBtn.onClick();
        assert.strictEqual(ctl.state.amplitude, null);
        assert.ok(/active composition is now "Other"/.test(c.status.text));
        assert.strictEqual(c.compName.text, "Other");
    });

    test("falls back to the panel's comp when no comp is active", () => {
        const { c, ctl, env } = setup((comp, ae) => { comp.addLayer(ae.amplitudeLayer(keys())); });
        env.app.project.activeItem = null;
        c.readBtn.onClick();
        assert.ok(ctl.state.amplitude && ctl.state.amplitude.ok, c.status.text);
    });

    test("refresh after the read layer was deleted drops its data", () => {
        let a;
        const { c, ctl, comp } = setup((cmp, ae) => {
            a = cmp.addLayer(ae.amplitudeLayer(keys()));
            cmp.addLayer(ae.amplitudeLayer(keys(), { layerName: "Audio Amplitude 2" }));
        });
        c.readBtn.onClick();
        assert.ok(ctl.state.amplitude);
        comp.removeLayer(a);
        c.refreshBtn.onClick();
        assert.strictEqual(c.layerList.selection.text, "#1  Audio Amplitude 2");
        assert.strictEqual(ctl.state.amplitude, null);
        assert.ok(/Found 1 Audio Amplitude layer/.test(c.status.text), c.status.text);
    });

    test("deleting the chosen layer never silently reads a same-named one", () => {
        let a;
        const { c, ctl, comp } = setup((cmp, ae) => {
            a = cmp.addLayer(ae.amplitudeLayer(keys()));
            cmp.addLayer(ae.amplitudeLayer(keys().map((k) => ({ time: k.time, value: k.value * 2 }))));
        });
        assert.strictEqual(c.layerList.selection.index, 0);
        comp.removeLayer(a);
        c.readBtn.onClick();
        assert.strictEqual(ctl.state.amplitude, null);
        assert.ok(/could not be found/.test(c.status.text), c.status.text);
    });

    test("without Layer.id (older AE), refresh after reordering keeps one entry and the read data", () => {
        let amp;
        const { c, ctl, comp, ae } = setup((cmp, ae2) => {
            amp = cmp.addLayer(ae2.amplitudeLayer(keys()));
            amp.__target.id = undefined;
        });
        c.readBtn.onClick();
        assert.ok(ctl.state.amplitude && ctl.state.amplitude.ok);
        const top = comp.addLayer(new ae.Layer({ name: "New Solid" }), true);
        top.__target.id = undefined;
        c.refreshBtn.onClick();
        assert.deepStrictEqual(c.layerList.items.map((i) => i.text), ["#2  Audio Amplitude"]);
        assert.strictEqual(c.layerList.selection.index, 0);
        assert.ok(ctl.state.amplitude && ctl.state.amplitude.ok, "read data was dropped");
    });

    test("refresh keeps data for the same layer", () => {
        const { c, ctl } = setup((cmp, ae) => { cmp.addLayer(ae.amplitudeLayer(keys())); });
        c.readBtn.onClick();
        c.refreshBtn.onClick();
        assert.ok(ctl.state.amplitude && ctl.state.amplitude.ok);
    });

    test("choosing another layer clears previously read data", () => {
        const { c, ctl } = setup((comp, ae) => {
            comp.addLayer(ae.amplitudeLayer(keys()));
            comp.addLayer(ae.amplitudeLayer(keys(), { layerName: "Audio Amplitude 2" }));
        });
        c.readBtn.onClick();
        assert.ok(ctl.state.amplitude);
        c.layerList.selection = 1;
        assert.strictEqual(ctl.state.amplitude, null);
        assert.ok(/Amplitude layer changed/.test(c.status.text));
    });

    test("unexpected exceptions become status messages", () => {
        const { c, env } = setup();
        env.global.BeatSync.audioReader.listAmplitudeLayers = () => { throw new Error("boom"); };
        c.refreshBtn.onClick();
        assert.ok(/Unexpected error in Refresh: boom/.test(c.status.text), c.status.text);
    });
});

describe("ui: Detect Beats", () => {
    function readyPanel() {
        const r = setup((comp, ae) => { comp.addLayer(ae.amplitudeLayer(keys())); });
        r.c.readBtn.onClick();
        assert.ok(r.ctl.state.amplitude && r.ctl.state.amplitude.ok);
        return r;
    }

    test("detection controls are enabled", () => {
        const { c } = setup();
        assert.strictEqual(c.detectBtn.enabled, true);
        Object.keys(c.params).forEach((k) => {
            assert.strictEqual(c.params[k].slider.enabled, true, k);
            assert.strictEqual(c.params[k].field.enabled, true, k);
        });
    });

    test("parameter ranges and defaults come from the detector", () => {
        const { c, BS } = setup();
        Object.keys(c.params).forEach((k) => {
            const p = BS.beatDetector.PARAMS[k];
            assert.strictEqual(c.params[k].slider.minvalue, p.min, k);
            assert.strictEqual(c.params[k].slider.maxvalue, p.max, k);
            assert.strictEqual(c.params[k].value, p.def, k);
        });
    });

    test("without amplitude data it reads the chosen layer first", () => {
        const { c, ctl } = setup((comp, ae) => { comp.addLayer(ae.amplitudeLayer(keys())); });
        c.detectBtn.onClick();
        assert.ok(ctl.state.amplitude && ctl.state.amplitude.ok);
        assert.strictEqual(ctl.state.beats.count, 22);
        assert.ok(/^Read 360 keyframes\. Detected 22 beats/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), GREEN);
    });

    test("auto-read keeps amplitude warnings visible", () => {
        const { c } = setup((comp, ae) => {
            comp.addLayer(ae.amplitudeLayer(keys(), { bothExtra: { expression: "value*2", expressionEnabled: true } }));
        });
        c.detectBtn.onClick();
        assert.ok(/Detected 22 beats.*Amplitude warning: .*expression/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), AMBER);
    });

    test("without any amplitude layer it explains what to do", () => {
        const { c, ctl } = setup();
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats, null);
        assert.ok(/Choose an Audio Amplitude layer first, or click Convert Audio/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), RED);
    });

    test("detects the sample beats and shows a summary and beat list", () => {
        const { c, ctl } = readyPanel();
        c.detectBtn.onClick();
        assert.ok(ctl.state.beats && ctl.state.beats.ok);
        assert.strictEqual(ctl.state.beats.count, SAMPLE.expectedBeats.length);
        assert.ok(/^22 beats \| first .* \| ~120 BPM$/.test(c.beatInfo.text), c.beatInfo.text);
        assert.ok(/Detected 22 beats \(about 120 BPM\)/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), GREEN);
        const lines = c.beatInfo.helpTip.split("\n");
        assert.strictEqual(lines[0], "Beat times (strength):");
        assert.strictEqual(lines.length, 23);
    });

    test("uses the panel's current settings", () => {
        const { c, ctl } = readyPanel();
        c.params.minSpacing.field.text = "600";
        c.params.minSpacing.field.onChange();
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats.options.minSpacing, 600);
        assert.strictEqual(ctl.state.beats.count, 11);
    });

    test("Adapt to loudness changes: on by default, passed to the detector, persisted", () => {
        const { c, ctl, env } = readyPanel();
        assert.strictEqual(c.adaptive.value, true);
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats.options.adaptive, 1);
        c.adaptive.value = false;
        c.adaptive.onClick();
        assert.strictEqual(ctl.state.beats, null, "results are stale");
        assert.strictEqual(env.app.settings.store["BeatSync/adaptive"], "false");
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats.options.adaptive, 0);
    });

    test("changing a setting marks previous results as stale", () => {
        const { c, ctl } = readyPanel();
        c.detectBtn.onClick();
        c.params.sensitivity.slider.value = 80;
        c.params.sensitivity.slider.onChange();
        assert.strictEqual(ctl.state.beats, null);
        assert.ok(/Click Detect Beats again/.test(c.status.text));
        assert.strictEqual(c.beatInfo.text, "No beats detected yet.");
    });

    test("flat amplitude: warning says there are no peaks", () => {
        const { c, ctl } = readyPanel();
        ctl.state.amplitude.values = ctl.state.amplitude.values.map(() => 3);
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats.count, 0);
        assert.ok(/flat/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), AMBER);
    });

    test("too strict settings: warning lists the rejection reasons", () => {
        const { c, ctl } = readyPanel();
        ctl.state.amplitude.values = ctl.state.amplitude.values.map((v, i) => (i % 2 ? 1 : 1.05));
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats.count, 0);
        assert.ok(/No beats found with these settings/.test(c.status.text), c.status.text);
        assert.ok(/Try a higher Sensitivity/.test(c.status.text));
    });

    test("reading new amplitude data or switching layers clears beats", () => {
        const { c, ctl } = setup((comp, ae) => {
            comp.addLayer(ae.amplitudeLayer(keys()));
            comp.addLayer(ae.amplitudeLayer(keys(), { layerName: "Audio Amplitude 2" }));
        });
        c.readBtn.onClick();
        c.detectBtn.onClick();
        assert.ok(ctl.state.beats);
        c.layerList.selection = 1;
        assert.strictEqual(ctl.state.beats, null);
        assert.strictEqual(c.beatInfo.text, "No beats detected yet.");
    });

    test("switching the active comp refreshes and does not detect on stale data", () => {
        const { c, ctl, env, ae } = readyPanel();
        env.app.project.activeItem = env.app.project.addItem(new ae.CompItem({ name: "Other" }));
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats, null);
        assert.ok(/active composition is now "Other"/.test(c.status.text));
    });

    test("detection does not touch the project or open undo groups", () => {
        const { c, env } = readyPanel();
        c.detectBtn.onClick();
        assert.strictEqual(env.app.undoGroups.length, 0);
    });
});

describe("ui: markers", () => {
    function detectedPanel(compOpts, extra) {
        const r = setup((comp, ae) => {
            comp.addLayer(ae.amplitudeLayer(keys()));
            if (extra) { extra(comp, ae); }
        });
        r.c.readBtn.onClick();
        r.c.detectBtn.onClick();
        assert.strictEqual(r.ctl.state.beats.count, SAMPLE.expectedBeats.length);
        r.env.app.undoGroups.length = 0;
        return r;
    }
    function userMarker(comp, ae, time, comment) {
        comp.markerProperty.setValueAtTime(time, new ae.MarkerValue(comment));
    }

    test("marker buttons are enabled with a description", () => {
        const { c } = setup();
        [c.createMarkersBtn, c.clearMarkersBtn].forEach((b) => {
            assert.strictEqual(b.enabled, true, b.text);
            assert.ok(/own markers/.test(b.helpTip), b.text);
        });
    });

    test("Create Markers before detection asks to detect first, changes nothing", () => {
        const { c, comp, env } = setup((cp, ae) => { cp.addLayer(ae.amplitudeLayer(keys())); });
        c.createMarkersBtn.onClick();
        assert.ok(/Detect beats first/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), RED);
        assert.strictEqual(comp.markerProperty.numKeys, 0);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("creates one marker per beat in a single undo group", () => {
        const { c, comp, env } = detectedPanel();
        c.createMarkersBtn.onClick();
        const prop = comp.markerProperty;
        assert.strictEqual(prop.numKeys, SAMPLE.expectedBeats.length);
        prop.keys.forEach((k, i) => {
            assert.ok(Math.abs(k.time - SAMPLE.expectedBeats[i]) < 1e-9, k.time + " vs " + SAMPLE.expectedBeats[i]);
            assert.ok(/^BeatSync beat \d+\/22 \| strength \d+%$/.test(k.value.comment), k.value.comment);
        });
        assert.deepStrictEqual(env.app.undoGroups, ["BeatSync: Create Beat Markers"]);
        assert.strictEqual(env.app.undoDepth, 0);
        assert.ok(/Created 22 beat markers in "Music Comp"/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), GREEN);
    });

    test("running twice replaces the previous markers", () => {
        const { c, comp } = detectedPanel();
        c.createMarkersBtn.onClick();
        c.createMarkersBtn.onClick();
        assert.strictEqual(comp.markerProperty.numKeys, 22);
        assert.ok(/Replaced 22 previous BeatSync markers/.test(c.status.text), c.status.text);
    });

    test("a user marker on a beat frame is kept and reported", () => {
        const { c, comp } = detectedPanel(null, (cp, ae) => {
            userMarker(cp, ae, SAMPLE.expectedBeats[3], "Drop");
            userMarker(cp, ae, 0.25, "Intro");
        });
        c.createMarkersBtn.onClick();
        const comments = comp.markerProperty.keys.map((k) => k.value.comment);
        assert.ok(comments.indexOf("Drop") >= 0 && comments.indexOf("Intro") >= 0);
        assert.strictEqual(comp.markerProperty.numKeys, 23); // 21 beats + 2 user markers
        assert.ok(/Created 21 beat markers/.test(c.status.text), c.status.text);
        assert.ok(/1 beat skipped because one of your markers is already on that frame/.test(c.status.text));
        assert.strictEqual(statusColor(c), AMBER);
    });

    test("Clear Generated removes only BeatSync markers in one undo group", () => {
        const { c, comp, env } = detectedPanel(null, (cp, ae) => { userMarker(cp, ae, 0.25, "Intro"); });
        c.createMarkersBtn.onClick();
        env.app.undoGroups.length = 0;
        c.clearMarkersBtn.onClick();
        assert.deepStrictEqual(comp.markerProperty.keys.map((k) => k.value.comment), ["Intro"]);
        assert.deepStrictEqual(env.app.undoGroups, ["BeatSync: Clear Beat Markers"]);
        assert.ok(/Removed 22 BeatSync markers\. Your own markers \(1\) were not changed/.test(c.status.text),
            c.status.text);
    });

    test("Clear Generated with nothing to clear opens no undo group", () => {
        const { c, env } = setup((cp, ae) => { userMarker(cp, ae, 1, "Mine"); });
        c.clearMarkersBtn.onClick();
        assert.ok(/There are no BeatSync markers/.test(c.status.text), c.status.text);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("zero detected beats: nothing to mark", () => {
        const { c, ctl, comp } = detectedPanel();
        ctl.state.amplitude.values = ctl.state.amplitude.values.map(() => 3);
        c.detectBtn.onClick();
        c.createMarkersBtn.onClick();
        assert.ok(/found no beats/.test(c.status.text), c.status.text);
        assert.strictEqual(comp.markerProperty.numKeys, 0);
    });

    test("composition markers not scriptable: clear error, no undo group", () => {
        const { c, comp, env } = detectedPanel();
        delete comp.markerProperty;
        c.createMarkersBtn.onClick();
        assert.ok(/does not let scripts create composition markers/.test(c.status.text), c.status.text);
        c.clearMarkersBtn.onClick();
        assert.strictEqual(statusColor(c), RED);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("switching the active comp creates no markers anywhere", () => {
        const { c, comp, env, ae } = detectedPanel();
        const other = env.app.project.addItem(new ae.CompItem({ name: "Other" }));
        env.app.project.activeItem = other;
        c.createMarkersBtn.onClick();
        assert.strictEqual(comp.markerProperty.numKeys, 0);
        assert.strictEqual(other.markerProperty.numKeys, 0);
        assert.ok(/active composition is now "Other"/.test(c.status.text));
    });

    test("an unexpected exception still closes the undo group", () => {
        const { c, comp, env } = detectedPanel();
        comp.markerProperty.setValueAtTime = () => { throw new Error("boom"); };
        c.createMarkersBtn.onClick();
        assert.strictEqual(env.app.undoDepth, 0);
        assert.ok(/boom/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), RED);
    });
});

describe("ui: Generate Animation", () => {
    /** Panel with beats detected and a "Logo" layer (selected unless told otherwise). */
    function animPanel(logoOpts) {
        const r = setup((comp, ae) => {
            comp.addLayer(ae.amplitudeLayer(keys()));
            comp.addLayer(new ae.Layer(Object.assign({ name: "Logo", selected: true }, logoOpts || {})));
        });
        r.c.readBtn.onClick();
        r.c.detectBtn.onClick();
        r.env.app.undoGroups.length = 0;
        r.logo = r.comp.layer(2);
        r.amp = r.comp.layer(1);
        return r;
    }

    test("before detection: asks to detect beats first", () => {
        const { c, env } = setup((comp, ae) => { comp.addLayer(new ae.Layer({ name: "Logo", selected: true })); });
        c.generateBtn.onClick();
        assert.ok(/Detect beats first.*Generate Animation/.test(c.status.text), c.status.text);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("nothing selected, or only the amplitude layer", () => {
        const r = animPanel({ selected: false });
        r.c.generateBtn.onClick();
        assert.ok(/Select the layers to animate/.test(r.c.status.text), r.c.status.text);
        r.amp.selected = true;
        r.c.generateBtn.onClick();
        assert.ok(/Only the Audio Amplitude layer is selected/.test(r.c.status.text), r.c.status.text);
        assert.strictEqual(statusColor(r.c), RED);
        assert.strictEqual(r.env.app.undoGroups.length, 0);
    });

    test("pulses the selected layer on every beat in one undo group", () => {
        const { c, env, logo } = animPanel();
        c.generateBtn.onClick();
        const scale = logo.tp("ADBE Scale");
        const peaks = scale.keys.filter((k) => k.value[0] > 100.0001).map((k) => k.time);
        assert.strictEqual(peaks.length, SAMPLE.expectedBeats.length);
        peaks.forEach((t, i) => assert.ok(Math.abs(t - SAMPLE.expectedBeats[i]) < 1e-9));
        assert.deepStrictEqual(env.app.undoGroups, ["BeatSync: Generate Beat Animation"]);
        assert.strictEqual(env.app.undoDepth, 0);
        assert.ok(/Added 22 pulses \(66 keyframes\) to 1 layer: Scale\./.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), GREEN);
        assert.strictEqual(env.confirms.length, 0, "no keyframes existed, so no question");
    });

    test("uses the checked targets and the intensity setting", () => {
        const { c, logo } = animPanel();
        c.targets.animScale.value = false;
        c.targets.animOpacity.value = true;
        c.targets.animPosition.value = true;
        c.intensity.set(100);
        c.generateBtn.onClick();
        assert.strictEqual(logo.tp("ADBE Scale").numKeys, 0);
        assert.ok(logo.tp("ADBE Opacity").numKeys > 0);
        const ys = logo.tp("ADBE Position").keys.map((k) => k.value[1]);
        assert.ok(Math.abs(Math.min.apply(null, ys) - (540 - 54)) < 1e-9, "full lift at intensity 100");
        assert.ok(/to 1 layer: Opacity, Position/.test(c.status.text), c.status.text);
    });

    test("Pulse on: every 2nd beat, persisted", () => {
        const { c, env, logo } = animPanel();
        assert.strictEqual(c.pulseOn.selection.text, "Every beat");
        c.pulseOn.selection = 1;
        assert.strictEqual(env.app.settings.store["BeatSync/pulseOn"], "every2");
        c.generateBtn.onClick();
        const peaks = logo.tp("ADBE Scale").keys.filter((k) => k.value[0] > 100.0001);
        assert.strictEqual(peaks.length, 11);
        assert.ok(/Added 11 pulses .* \(11 of 22 beats\)\./.test(c.status.text), c.status.text);
    });

    test("the amplitude layer is left out of a mixed selection", () => {
        const { c, amp, logo } = animPanel();
        amp.selected = true;
        c.generateBtn.onClick();
        assert.strictEqual(amp.tp("ADBE Scale").numKeys, 0);
        assert.ok(logo.tp("ADBE Scale").numKeys > 0);
        assert.ok(/Audio Amplitude layer was left out/.test(c.status.helpTip), c.status.helpTip);
    });

    test("no target or zero intensity: clear error, no undo group", () => {
        const { c, env } = animPanel();
        c.targets.animScale.value = false;
        c.generateBtn.onClick();
        assert.ok(/Choose at least one/.test(c.status.text), c.status.text);
        c.targets.animScale.value = true;
        c.intensity.set(0);
        c.generateBtn.onClick();
        assert.ok(/Intensity is 0/.test(c.status.text), c.status.text);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("existing keyframes: asks first; No changes nothing", () => {
        const existing = [{ time: 0, value: [100, 100, 100] }, { time: 11, value: [150, 150, 150] }];
        const { c, env, logo } = animPanel({ transform: { keys: { scale: existing } } });
        env.confirmAnswers.push(false);
        c.generateBtn.onClick();
        assert.strictEqual(env.confirms.length, 1);
        assert.ok(/1 property you chose to animate already has keyframes/.test(env.confirms[0].message));
        assert.ok(/will not change or replace them/.test(env.confirms[0].message));
        assert.strictEqual(logo.tp("ADBE Scale").numKeys, 2);
        assert.ok(/Cancelled\. Nothing was changed/.test(c.status.text));
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("existing keyframes: Yes adds pulses and keeps the originals", () => {
        const existing = [{ time: 0, value: [100, 100, 100] }, { time: 11, value: [150, 150, 150] }];
        const { c, env, logo } = animPanel({ transform: { keys: { scale: existing } } });
        env.confirmAnswers.push(true);
        c.generateBtn.onClick();
        const k = logo.tp("ADBE Scale").keys;
        assert.deepStrictEqual(Array.from(k[0].value), [100, 100, 100]);
        assert.deepStrictEqual(Array.from(k[k.length - 1].value), [150, 150, 150]);
        assert.ok(k.length > 2);
        assert.strictEqual(env.app.undoGroups.length, 1);
    });

    test("second run adds nothing, without a question or an undo step", () => {
        const { c, env } = animPanel();
        c.generateBtn.onClick();
        env.app.undoGroups.length = 0;
        c.generateBtn.onClick();
        assert.ok(/No keyframes were added/.test(c.status.text), c.status.text);
        assert.ok(/already has keyframes on every beat/.test(c.status.text), c.status.text);
        assert.strictEqual(env.confirms.length, 0);
        assert.strictEqual(env.app.undoGroups.length, 0);
        assert.strictEqual(statusColor(c), AMBER);
    });

    test("a locked layer is explained", () => {
        const { c, logo } = animPanel({ locked: true });
        c.generateBtn.onClick();
        assert.ok(/"Logo" was skipped: it is locked/.test(c.status.text), c.status.text);
        assert.strictEqual(logo.tp("ADBE Scale").numKeys, 0);
    });

    test("an exception while writing still closes the undo group", () => {
        const { c, env, logo } = animPanel();
        logo.tp("ADBE Scale").setValuesAtTimes = () => { throw new Error("kaboom"); };
        c.generateBtn.onClick();
        assert.strictEqual(env.app.undoDepth, 0);
        assert.ok(/kaboom/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), RED);
    });
});

describe("ui: stale state guards", () => {
    function detected() {
        const r = setup((comp, ae) => {
            comp.addLayer(ae.amplitudeLayer(keys()));
            comp.addLayer(new ae.Layer({ name: "Logo", selected: true }));
        });
        r.c.readBtn.onClick();
        r.c.detectBtn.onClick();
        r.env.app.undoGroups.length = 0;
        return r;
    }

    test("another comp with the same id (e.g. another project) is not mistaken for this one", () => {
        const { c, ctl, env, ae, comp } = detected();
        const impostor = env.app.project.addItem(new ae.CompItem({ name: "Other Project Comp", id: comp.id }));
        env.app.project.activeItem = impostor;
        c.createMarkersBtn.onClick();
        assert.ok(/active composition is now "Other Project Comp"/.test(c.status.text), c.status.text);
        assert.strictEqual(impostor.markerProperty.numKeys, 0);
        assert.strictEqual(ctl.state.compName, "Other Project Comp");
        // Its layers don't include the amplitude layer, so the old beats are unusable.
        c.createMarkersBtn.onClick();
        assert.strictEqual(impostor.markerProperty.numKeys, 0);
    });

    test("renaming the comp only asks for another click", () => {
        const { c, comp } = detected();
        comp.name = "Renamed";
        c.createMarkersBtn.onClick();
        assert.strictEqual(comp.markerProperty.numKeys, 0);
        c.createMarkersBtn.onClick();
        assert.strictEqual(comp.markerProperty.numKeys, 22);
    });

    test("amplitude layer deleted after detection: no markers, no animation", () => {
        const { c, ctl, comp, env } = detected();
        comp.removeLayer(comp.layer(1));
        c.createMarkersBtn.onClick();
        assert.ok(/no longer in this composition/.test(c.status.text), c.status.text);
        assert.strictEqual(ctl.state.beats, null);
        c.generateBtn.onClick();
        assert.ok(/Detect beats first/.test(c.status.text), c.status.text);
        assert.strictEqual(comp.markerProperty.numKeys, 0);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("without layer ids, a reordered amplitude layer is still left out", () => {
        const { c, comp } = detected();
        const amp = comp.layer(1);
        const logo = comp.layer(2);
        amp.id = null;
        logo.id = null;
        comp.moveLayer(amp, 2);
        amp.selected = true;
        c.generateBtn.onClick();
        assert.strictEqual(amp.tp("ADBE Scale").numKeys, 0);
        assert.ok(logo.tp("ADBE Scale").numKeys > 0, c.status.text);
    });

    test("an error while planning says nothing was changed", () => {
        const { c, env } = detected();
        const logo = env.app.project.activeItem.layer(2);
        logo.tp("ADBE Scale").valueAtTime = () => { throw new Error("cannot read"); };
        c.generateBtn.onClick();
        assert.ok(/Could not prepare the animation: cannot read\. Nothing was changed\./.test(c.status.text),
            c.status.text);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });
});

describe("ui: Convert Audio", () => {
    const CMD = 5015;
    /** Comp with a song layer; executing the command adds an amplitude layer on top. */
    function convertPanel(opts) {
        const o = opts || {};
        const r = setup((comp, ae) => {
            comp.addLayer(new ae.Layer({ name: "Song.wav", hasAudio: true, selected: true }));
            (o.existing || []).forEach((name) => comp.addLayer(ae.amplitudeLayer(keys().slice(0, 50), { layerName: name })));
        });
        r.env.app.commandHandlers[CMD] = o.handler || ((app) => {
            const created = r.comp.addLayer(r.ae.amplitudeLayer(keys()), true);
            if (o.noIds) { r.comp._layers.forEach((l) => { l.id = null; }); }
            return created;
        });
        r.env.app.undoGroups.length = 0;
        return r;
    }

    test("runs the native command, then chooses and reads the new layer", () => {
        const { c, ctl, env } = convertPanel();
        c.convertBtn.onClick();
        assert.deepStrictEqual(env.app.executedCommands, [CMD]);
        assert.deepStrictEqual(env.app.undoGroups, ["BeatSync: Convert Audio to Keyframes"]);
        assert.strictEqual(env.app.undoDepth, 0);
        assert.strictEqual(ctl.state.amplitude.count, 360);
        assert.strictEqual(c.layerList.selection.text, "#1  Audio Amplitude");
        assert.ok(/^Created "Audio Amplitude" with Convert Audio to Keyframes\. Read 360 keyframes/.test(c.status.text),
            c.status.text);
        c.detectBtn.onClick();
        assert.strictEqual(ctl.state.beats.count, 22);
    });

    test("picks the new layer when older amplitude layers exist", () => {
        const { c, ctl } = convertPanel({ existing: ["Audio Amplitude", "Audio Amplitude"] });
        c.convertBtn.onClick();
        assert.strictEqual(ctl.state.amplitude.count, 360, "the 50-key layers are the old ones");
    });

    test("without layer ids it takes the topmost new layer of that name", () => {
        const { c, ctl } = convertPanel({ existing: ["Audio Amplitude"], noIds: true });
        c.convertBtn.onClick();
        assert.strictEqual(ctl.state.amplitude.count, 360);
    });

    test("without layer ids, a new layer below an older one is still found by name", () => {
        const r = convertPanel({ existing: ["Kick Amp"], noIds: true, handler: () => {} });
        r.env.app.commandHandlers[CMD] = () => {
            r.comp.addLayer(r.ae.amplitudeLayer(keys()), false);
            r.comp._layers.forEach((l) => { l.id = null; });
        };
        r.c.convertBtn.onClick();
        assert.strictEqual(r.ctl.state.amplitude.count, 360);
        assert.strictEqual(r.ctl.state.amplitude.layerName, "Audio Amplitude");
    });

    test("command not found (localized AE): explains the menu path, runs nothing", () => {
        const { c, env } = convertPanel();
        env.app.menuCommands = {};
        c.convertBtn.onClick();
        assert.deepStrictEqual(env.app.executedCommands, []);
        assert.ok(/could not find the Convert Audio to Keyframes command/.test(c.status.text), c.status.text);
        assert.ok(/Animation > Keyframe Assistant > Convert Audio to Keyframes/.test(c.status.text));
        assert.strictEqual(statusColor(c), AMBER);
        assert.strictEqual(env.app.undoGroups.length, 0);
    });

    test("no audio in the comp: error, nothing run", () => {
        const { c, env } = setup();
        c.convertBtn.onClick();
        assert.ok(/has no layers with audio/.test(c.status.text), c.status.text);
        assert.strictEqual(statusColor(c), RED);
        assert.deepStrictEqual(env.app.executedCommands, []);
    });

    test("the comp must be active", () => {
        const { c, env } = convertPanel();
        env.app.project.activeItem = null;
        c.convertBtn.onClick();
        assert.ok(/works on the active composition/.test(c.status.text), c.status.text);
        assert.deepStrictEqual(env.app.executedCommands, []);
    });

    test("command that creates nothing, or throws, is reported", () => {
        let r = convertPanel({ handler: () => {} });
        r.c.convertBtn.onClick();
        assert.ok(/did not create a new Audio Amplitude layer/.test(r.c.status.text), r.c.status.text);
        assert.strictEqual(r.ctl.state.amplitude, null);
        r = convertPanel({ handler: () => { throw new Error("no work area"); } });
        r.c.convertBtn.onClick();
        assert.ok(/Convert Audio to Keyframes failed: no work area/.test(r.c.status.text), r.c.status.text);
        assert.strictEqual(r.env.app.undoDepth, 0);
    });
});

describe("ui: parameter controls", () => {
    test("typed values are clamped, persisted and synced to the slider", () => {
        const { c, env } = setup();
        const p = c.params.minSpacing;
        p.field.text = "5000";
        p.field.onChange();
        assert.strictEqual(p.value, 2000);
        assert.strictEqual(p.slider.value, 2000);
        assert.strictEqual(p.field.text, "2000");
        assert.strictEqual(env.app.settings.store["BeatSync/minSpacing"], "2000");
    });

    test("invalid typed values revert", () => {
        const { c } = setup();
        const p = c.params.sensitivity;
        const before = p.value;
        p.field.text = "lots";
        p.field.onChange();
        assert.strictEqual(p.value, before);
        assert.strictEqual(p.field.text, String(before));
    });

    test("slider changes update the field and are rounded", () => {
        const { c } = setup();
        const p = c.params.threshold;
        p.slider.value = 42.7;
        p.slider.onChanging();
        assert.strictEqual(p.field.text, "43");
        p.slider.onChange();
        assert.strictEqual(p.value, 43);
    });

    test("settings are restored when the panel is reopened", () => {
        const env = createEnvironment();
        const BS = env.load(MODULES);
        env.app.settings.saveSetting("BeatSync", "intensity", "80");
        env.app.settings.saveSetting("BeatSync", "animOpacity", "true");
        const ctl = BS.ui.buildPanel(new env.sui.Panel(), null);
        assert.strictEqual(ctl.controls.intensity.value, 80);
        assert.strictEqual(ctl.controls.targets.animOpacity.value, true);
        assert.strictEqual(ctl.controls.targets.animScale.value, true);
    });
});

describe("bootstrap: launcher and environment", () => {
    test("BeatSync.jsx finds ./src, loads every module and builds the panel", () => {
        const env = createEnvironment();
        const panel = new env.sui.Panel();
        env.runScript(path.join(ROOT, "BeatSync.jsx"), panel);
        assert.strictEqual(env.alerts.length, 0, env.alerts.map((a) => a.message).join("\n"));
        const BS = env.global.BeatSync;
        assert.ok(BS.utils && BS.audioReader && BS.ui);
        assert.strictEqual(BS.ui.instance.window, panel);
        assert.deepStrictEqual(Array.from(BS.MODULES), MODULES);
    });

    test("main.jsx and the test environment agree on the module list", () => {
        const env = createEnvironment();
        env.load([path.join(ROOT, "src", "main.jsx")]);
        assert.deepStrictEqual(Array.from(env.global.BeatSync.MODULES), MODULES);
    });

    test("missing module is reported in an alert", () => {
        const env = createEnvironment();
        env.load([path.join(ROOT, "src", "main.jsx")]);
        env.global.BeatSync.MODULES = ["utils.jsx", "does_not_exist.jsx"];
        const res = env.global.BeatSync.boot(new env.sandbox.Folder(path.join(ROOT, "src")), new env.sui.Panel());
        assert.strictEqual(res, null);
        assert.ok(/Missing module does_not_exist\.jsx/.test(env.alerts[0].message));
    });

    test("running in another Adobe host is refused", () => {
        const env = createEnvironment({ host: "photoshop" });
        env.load([path.join(ROOT, "src", "main.jsx")]);
        const res = env.global.BeatSync.boot(new env.sandbox.Folder(path.join(ROOT, "src")), new env.sui.Panel());
        assert.strictEqual(res, null);
        assert.ok(/must be run from Adobe After Effects/.test(env.alerts[0].message));
    });

    test("launcher outside its folder layout explains the installation problem", () => {
        const env = createEnvironment();
        const fs = require("fs");
        const os = require("os");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "beatsync-"));
        const copy = path.join(dir, "BeatSync.jsx");
        fs.copyFileSync(path.join(ROOT, "BeatSync.jsx"), copy);
        env.runScript(copy, new env.sui.Panel());
        fs.rmSync(dir, { recursive: true, force: true });
        assert.ok(/could not find its program files/.test(env.alerts[0].message));
    });
});
