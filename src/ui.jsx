/*
 * BeatSync - ui.jsx
 * --------------------------------------------------------------------------
 * The ScriptUI panel and its controller logic.
 *
 * Design decisions:
 *   - Colours: the panel relies on After Effects' own dark UI theme instead of
 *     painting custom backgrounds. Custom background brushes behave
 *     differently across AE versions and platforms (and can break when docked),
 *     so only text colours for status messages and the title font are styled,
 *     each inside try/catch so a styling failure never breaks the panel.
 *   - Stale references: the panel never keeps AE layer objects between clicks.
 *     It stores the composition id and layer descriptors and re-resolves them
 *     at the moment of each action (see utils.resolveLayer).
 *   - Which comp: actions apply to the composition shown in the panel. If the
 *     user has activated a different composition since the last refresh, the
 *     panel refreshes and asks the user to retry rather than acting on a comp
 *     they may not expect.
 *   - Project changes (markers, animation) each run in one undo group, and
 *     anything that could affect existing keyframes is confirmed first.
 *   - Source files must stay ASCII-only: ExtendScript's file decoding depends
 *     on platform settings, so non-ASCII characters can turn into garbage.
 */
(function (g) {
    var BeatSync = g.BeatSync = g.BeatSync || {};
    var utils = BeatSync.utils;
    var reader = BeatSync.audioReader;
    var detector = BeatSync.beatDetector;
    var markers = BeatSync.markerManager;
    var animation = BeatSync.animationEngine;

    var ui = BeatSync.ui = {};

    /**
     * Detection parameters. Ranges and defaults come from
     * beatDetector.PARAMS so the UI and the algorithm can never disagree.
     */
    function detectionParam(key, label, unit, tip) {
        var p = detector.PARAMS[key];
        return { key: key, label: label, min: p.min, max: p.max, def: p.def, unit: unit, tip: tip };
    }
    ui.DETECTION_PARAMS = [
        detectionParam("sensitivity", "Sensitivity", "%",
            "How small a sudden rise in loudness may be and still count as a beat. " +
            "Higher finds more, softer beats."),
        detectionParam("threshold", "Threshold", "%",
            "Peaks quieter than this percentage of the track's loudness range are ignored."),
        detectionParam("minSpacing", "Min spacing", "ms",
            "Minimum time between two beats. When peaks are closer, the louder one is kept."),
        detectionParam("smoothing", "Smoothing", "fr",
            "Smoothing radius in frames applied before detection (0 = off). Beat times still come " +
            "from the unsmoothed peak. High values can merge beats that are close together.")
    ];

    ui.INTENSITY_PARAM = { key: "intensity", label: "Intensity", min: 0, max: 100, def: 50, unit: "%",
        tip: "Strength of the pulses. At 100%: Scale +30%, Position up by 5% of the comp height, " +
            "Opacity rests at 40% between beats. Louder beats pulse more." };

    ui.ANIMATION_TARGETS = [
        { key: "animScale", label: "Scale", def: true },
        { key: "animOpacity", label: "Opacity", def: false },
        { key: "animPosition", label: "Position", def: false }
    ];

    var NO_BEATS_TEXT = "No beats detected yet.";
    var MAX_BEATS_IN_TOOLTIP = 64;

    var COLORS = {
        info: [0.78, 0.78, 0.78],
        ok: [0.47, 0.82, 0.47],
        warn: [0.96, 0.76, 0.32],
        error: [1.0, 0.45, 0.45],
        dim: [0.55, 0.55, 0.55]
    };

    /* ------------------------------------------------------------------ */
    /* Styling helpers (cosmetic only, never allowed to throw)             */
    /* ------------------------------------------------------------------ */

    function setTextColor(ctrl, rgb) {
        try {
            var gfx = ctrl.graphics;
            gfx.foregroundColor = gfx.newPen(gfx.PenType.SOLID_COLOR, [rgb[0], rgb[1], rgb[2], 1], 1);
        } catch (e) { /* cosmetic */ }
    }

    function setFont(ctrl, style, size) {
        try {
            ctrl.graphics.font = ScriptUI.newFont("dialog", style, size);
        } catch (e) { /* cosmetic */ }
    }

    /* ------------------------------------------------------------------ */
    /* Layout helpers                                                      */
    /* ------------------------------------------------------------------ */

    function addSection(parent, title) {
        var p = parent.add("panel", undefined, title);
        p.orientation = "column";
        p.alignment = ["fill", "top"];
        p.alignChildren = ["fill", "top"];
        p.margins = [8, 14, 8, 8];
        p.spacing = 4;
        return p;
    }

    function addRow(parent) {
        var row = parent.add("group");
        row.orientation = "row";
        row.alignment = ["fill", "top"];
        row.alignChildren = ["left", "center"];
        row.spacing = 4;
        row.margins = 0;
        return row;
    }

    function addButton(parent, text, tip, enabled) {
        var b = parent.add("button", undefined, text);
        b.alignment = ["fill", "center"];
        b.helpTip = tip;
        b.enabled = enabled !== false;
        return b;
    }

    function addInfoText(parent, text, lines) {
        var t = parent.add("statictext", undefined, text, { multiline: true });
        t.alignment = ["fill", "top"];
        t.preferredSize.height = 15 * (lines || 1);
        return t;
    }

    function formatParam(v) {
        return String(Math.round(v));
    }

    /**
     * Slider + numeric field + unit, kept in sync and persisted to prefs.
     * Values are integers; typed values are clamped to the allowed range and
     * invalid input reverts to the previous value.
     */
    function addParamRow(parent, param) {
        var value = Math.round(utils.getNumberPref(param.key, param.def, param.min, param.max));
        var row = addRow(parent);

        var label = row.add("statictext", undefined, param.label);
        label.preferredSize.width = 70;

        var slider = row.add("slider", undefined, value, param.min, param.max);
        slider.alignment = ["fill", "center"];
        slider.preferredSize.width = 90;

        var field = row.add("edittext", undefined, formatParam(value));
        field.characters = 5;
        field.alignment = ["right", "center"];

        var unit = row.add("statictext", undefined, param.unit);
        unit.preferredSize.width = 20;
        unit.alignment = ["right", "center"];

        label.helpTip = slider.helpTip = field.helpTip = param.tip;

        var control = { param: param, value: value, slider: slider, field: field, onChange: null };

        /** Enables/disables the whole row; `reason` is appended to the tooltips. */
        control.setEnabled = function (enabled, reason) {
            label.enabled = slider.enabled = field.enabled = unit.enabled = enabled;
            var tip = param.tip + (reason ? "\n" + reason : "");
            label.helpTip = slider.helpTip = field.helpTip = tip;
        };

        control.set = function (v) {
            var n = Math.round(utils.clamp(v, param.min, param.max));
            control.value = n;
            slider.value = n;
            field.text = formatParam(n);
            utils.setPref(param.key, n);
            if (control.onChange) { control.onChange(n); }
        };

        slider.onChanging = function () {
            field.text = formatParam(slider.value);
        };
        slider.onChange = function () {
            control.set(slider.value);
        };
        field.onChange = function () {
            var n = utils.parseNumber(field.text);
            if (!utils.isFiniteNumber(n)) {
                field.text = formatParam(control.value);
                return;
            }
            control.set(n);
        };
        return control;
    }

    /* ------------------------------------------------------------------ */
    /* Panel construction                                                  */
    /* ------------------------------------------------------------------ */

    /**
     * Builds the panel inside `thisObj` when it is a dockable Panel (script
     * launched from the ScriptUI Panels folder), otherwise in a floating
     * palette window (script launched via File > Scripts > Run Script File).
     *
     * Returns the controller: { window, controls, state, actions }.
     */
    ui.buildPanel = function (thisObj, environment) {
        var isPanel = (typeof Panel !== "undefined") && (thisObj instanceof Panel);
        var win = isPanel ? thisObj :
            new Window("palette", BeatSync.NAME, undefined, { resizeable: true });

        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 6;
        win.margins = 8;

        var c = {};
        var state = {
            compId: null,
            compName: null,      // with compId: detects a different project reusing the same item id
            layers: [],          // descriptors shown in the layer dropdown
            amplitude: null,     // last successful audioReader.read() result
            beats: null,         // last successful beatDetector.detect() result (for state.amplitude)
            suppressEvents: false
        };

        /* Header ---------------------------------------------------------- */
        var header = addRow(win);
        c.title = header.add("statictext", undefined, BeatSync.NAME);
        setFont(c.title, "BOLD", 16);
        c.version = header.add("statictext", undefined, "v" + BeatSync.VERSION);
        setTextColor(c.version, COLORS.dim);
        var headerSpacer = header.add("group");
        headerSpacer.alignment = ["fill", "center"];
        c.aboutBtn = header.add("button", undefined, "?");
        c.aboutBtn.preferredSize = [26, 22];
        c.aboutBtn.alignment = ["right", "center"];
        c.aboutBtn.helpTip = "About BeatSync and environment information";

        /* Composition ----------------------------------------------------- */
        var compSec = addSection(win, "Composition");
        c.compName = addInfoText(compSec, "No composition", 1);
        setFont(c.compName, "BOLD", 12);
        c.compDetails = addInfoText(compSec, "", 1);
        setTextColor(c.compDetails, COLORS.dim);
        var compRow = addRow(compSec);
        c.refreshBtn = addButton(compRow, "Refresh", "Read the active composition and look for Audio Amplitude layers.");

        /* Audio amplitude ------------------------------------------------- */
        var ampSec = addSection(win, "Audio Amplitude");
        var convertRow = addRow(ampSec);
        c.convertBtn = addButton(convertRow, "Convert Audio",
            "Run After Effects' own Animation > Keyframe Assistant > Convert Audio to Keyframes on this " +
            "composition, then choose and read the new Audio Amplitude layer. Covers the work area. One undo step.");
        c.howToBtn = addButton(convertRow, "How to...", "How to create amplitude keyframes from your audio.");
        c.layerList = ampSec.add("dropdownlist", undefined, []);
        c.layerList.alignment = ["fill", "top"];
        c.layerList.helpTip = "Audio Amplitude layers found in the composition (created by Convert Audio to Keyframes).";
        var ampRow = addRow(ampSec);
        c.useSelectedBtn = addButton(ampRow, "Use Selected", "Use the layer currently selected in the Timeline.");
        c.readBtn = addButton(ampRow, "Read Amplitude", "Read the Both Channels keyframes of the chosen layer.");
        c.ampInfo = addInfoText(ampSec, "No amplitude data read yet.", 2);
        setTextColor(c.ampInfo, COLORS.dim);

        /* Beat detection -------------------------------------------------- */
        var detSec = addSection(win, "Beat Detection");
        c.params = {};
        for (var i = 0; i < ui.DETECTION_PARAMS.length; i++) {
            var p = ui.DETECTION_PARAMS[i];
            c.params[p.key] = addParamRow(detSec, p);
        }
        c.adaptive = detSec.add("checkbox", undefined, "Adapt to loudness changes");
        c.adaptive.value = utils.getBoolPref("adaptive", detector.PARAMS.adaptive.def === 1);
        c.adaptive.helpTip = "Judge each beat against the music around it (about " + detector.ADAPT_WINDOW +
            " s each side) instead of the whole track, so quiet passages keep their beats next to loud ones. " +
            "Turn off to use one Threshold for the whole track.";
        c.detectBtn = addButton(detSec, "Detect Beats",
            "Find beats in the amplitude data read above. Does not modify the project.");
        var markerRow = addRow(detSec);
        c.createMarkersBtn = addButton(markerRow, "Create Markers",
            "Add a composition marker at every detected beat. Replaces previous BeatSync markers; " +
            "your own markers are never changed. One undo step.");
        c.clearMarkersBtn = addButton(markerRow, "Clear Generated",
            "Remove the markers BeatSync created in this composition. Your own markers are kept. " +
            "One undo step.");
        c.beatInfo = addInfoText(detSec, NO_BEATS_TEXT, 1);
        setTextColor(c.beatInfo, COLORS.dim);

        /* Animation ------------------------------------------------------- */
        var animSec = addSection(win, "Animation");
        var targetRow = addRow(animSec);
        c.targets = {};
        for (i = 0; i < ui.ANIMATION_TARGETS.length; i++) {
            var tgt = ui.ANIMATION_TARGETS[i];
            var cb = targetRow.add("checkbox", undefined, tgt.label);
            cb.value = utils.getBoolPref(tgt.key, tgt.def);
            cb.helpTip = "Pulse the " + tgt.label.toLowerCase() + " of the layers selected in the Timeline on every beat.";
            cb.onClick = (function (key, box) {
                return function () { utils.setPref(key, box.value); };
            })(tgt.key, cb);
            c.targets[tgt.key] = cb;
        }
        var pulseRow = addRow(animSec);
        var pulseLabel = pulseRow.add("statictext", undefined, "Pulse on");
        pulseLabel.preferredSize.width = 70;
        c.pulseOn = pulseRow.add("dropdownlist", undefined, []);
        c.pulseOn.alignment = ["fill", "center"];
        c.pulseOn.helpTip = pulseLabel.helpTip = "Which detected beats get a pulse. Markers always mark every beat.";
        var savedPulse = utils.getPref("pulseOn", "all");
        var pulseIndex = 0;
        for (i = 0; i < animation.PULSE_MODES.length; i++) {
            c.pulseOn.add("item", animation.PULSE_MODES[i].label);
            if (animation.PULSE_MODES[i].key === savedPulse) { pulseIndex = i; }
        }
        c.pulseOn.selection = pulseIndex;
        c.pulseOn.onChange = function () {
            if (c.pulseOn.selection) { utils.setPref("pulseOn", animation.PULSE_MODES[c.pulseOn.selection.index].key); }
        };
        c.intensity = addParamRow(animSec, ui.INTENSITY_PARAM);
        c.generateBtn = addButton(animSec, "Generate Animation",
            "Add pulse keyframes on every detected beat to the layers selected in the Timeline. " +
            "Existing keyframes are never changed. One undo step.");
        c.animHint = addInfoText(animSec, "Select the layers to animate in the Timeline first.", 1);
        setTextColor(c.animHint, COLORS.dim);

        /* Status ---------------------------------------------------------- */
        c.status = addInfoText(win, "", 4);

        /* ------------------------------------------------------------------ */
        /* Controller                                                          */
        /* ------------------------------------------------------------------ */

        function setStatus(text, level) {
            c.status.text = text;
            c.status.helpTip = text;
            setTextColor(c.status, COLORS[level] || COLORS.info);
            try { if (typeof win.update === "function") { win.update(); } } catch (e) { /* repaint is best-effort */ }
        }

        function clearBeats() {
            state.beats = null;
            c.beatInfo.text = NO_BEATS_TEXT;
            c.beatInfo.helpTip = "";
        }

        function clearAmplitude() {
            state.amplitude = null;
            c.ampInfo.text = "No amplitude data read yet.";
            clearBeats();
        }

        function showComp(comp) {
            if (!comp) {
                c.compName.text = "No composition";
                c.compDetails.text = "Open a composition in the Timeline and click Refresh.";
                return;
            }
            c.compName.text = comp.name;
            c.compDetails.text = comp.width + "x" + comp.height + " | " +
                utils.roundTo(comp.frameRate, 3) + " fps | " +
                utils.formatDuration(comp.duration, comp) + " | " +
                comp.numLayers + " layer" + (comp.numLayers === 1 ? "" : "s");
        }

        function layerLabel(desc) {
            return "#" + desc.index + "  " + desc.name;
        }

        function sameLayer(a, b) {
            if (!a || !b) { return false; }
            if (a.id !== null && b.id !== null && a.id !== undefined && b.id !== undefined) {
                return a.id === b.id;
            }
            return a.index === b.index && a.name === b.name;
        }

        function selectedDescriptor() {
            var sel = c.layerList.selection;
            if (!sel || state.layers.length === 0) { return null; }
            return state.layers[sel.index] || null;
        }

        /** Fills the dropdown; keeps `preferred` selected when it is listed. */
        function populateLayers(list, preferred) {
            state.suppressEvents = true;
            try {
                c.layerList.removeAll();
                state.layers = list;
                if (list.length === 0) {
                    c.layerList.add("item", "(no Audio Amplitude layer found)");
                    c.layerList.selection = 0;
                    c.layerList.enabled = false;
                    return;
                }
                c.layerList.enabled = true;
                var selIndex = 0;
                for (var k = 0; k < list.length; k++) {
                    c.layerList.add("item", layerLabel(list[k]));
                    if (sameLayer(list[k], preferred)) { selIndex = k; }
                }
                c.layerList.selection = selIndex;
            } finally {
                state.suppressEvents = false;
                // Never keep amplitude data that belongs to a layer which is
                // no longer the selected one (e.g. it was deleted and the
                // list fell back to another layer).
                if (state.amplitude && !sameLayer(state.amplitude.layer, selectedDescriptor())) {
                    clearAmplitude();
                }
            }
        }

        function statusAfterRefresh(comp, list) {
            if (list.length > 0) {
                setStatus("Found " + list.length + " Audio Amplitude layer" + (list.length > 1 ? "s" : "") +
                    " in \"" + comp.name + "\". Choose one and click Read Amplitude.", "ok");
                return;
            }
            var audio = reader.listAudioLayerNames(comp);
            if (audio.length > 0) {
                setStatus("No Audio Amplitude layer in this comp yet. Select \"" + audio[0] +
                    "\" and run Animation > Keyframe Assistant > Convert Audio to Keyframes (see How to...).", "warn");
            } else {
                setStatus("This composition has no audio layers. Add your music, then generate amplitude " +
                    "keyframes (see How to...).", "warn");
            }
        }

        /** Re-reads the active comp. Returns the comp or null. */
        function refresh(keepStatus) {
            var res = utils.getActiveComp();
            if (!res.comp) {
                state.compId = null;
                state.compName = null;
                showComp(null);
                populateLayers([], null);
                clearAmplitude();
                if (!keepStatus) { setStatus(res.error, "warn"); }
                return null;
            }
            var comp = res.comp;
            var previous = selectedDescriptor();
            if (state.compId !== comp.id) {
                clearAmplitude();
                previous = null;
            }
            state.compId = comp.id;
            state.compName = comp.name;
            showComp(comp);

            // Descriptors go stale when layers move. Re-resolve the previous
            // choice and the layer whose data was read, and compare using
            // fresh descriptors. Without Layer.id (older AE), a stale index
            // would otherwise look like a different layer.
            if (previous) {
                var prevLayer = utils.resolveLayer(comp, previous);
                previous = prevLayer ? utils.describeLayer(prevLayer) : null;
            }
            if (state.amplitude) {
                var ampLayer = utils.resolveLayer(comp, state.amplitude.layer);
                if (ampLayer) {
                    state.amplitude.layer = utils.describeLayer(ampLayer);
                } else {
                    clearAmplitude();
                }
            }

            var list = reader.listAmplitudeLayers(comp);
            // A layer chosen through "Use Selected" may not pass the strict
            // auto-detection (e.g. a single renamed slider); keep it listed.
            if (previous) {
                var listed = false;
                for (var k = 0; k < list.length; k++) {
                    if (sameLayer(list[k], previous)) { listed = true; }
                }
                if (!listed && reader.describeLayerProblem(utils.resolveLayer(comp, previous)) === null) {
                    list.push(previous);
                }
            }
            populateLayers(list, previous);
            if (!keepStatus) { statusAfterRefresh(comp, list); }
            return comp;
        }

        /**
         * Returns the comp an action should work on, or null (status already
         * set). See "Which comp" in the header comment.
         */
        function ensureComp() {
            var res = utils.getActiveComp();
            if (res.comp && (res.comp.id !== state.compId || res.comp.name !== state.compName)) {
                refresh(true);
                setStatus("The active composition is now \"" + res.comp.name + "\". The panel was " +
                    "refreshed: check the amplitude layer and try again.", "warn");
                return null;
            }
            if (res.comp) { return res.comp; }
            if (state.compId !== null) {
                var comp = utils.findCompById(state.compId);
                if (comp && comp.name === state.compName) { return comp; }
            }
            refresh(true);
            setStatus(res.error, "error");
            return null;
        }

        function useSelected() {
            var comp = ensureComp();
            if (!comp) { return; }
            var sel = [];
            try { sel = comp.selectedLayers || []; } catch (e) { sel = []; }
            if (sel.length === 0) {
                setStatus("Select the Audio Amplitude layer in the Timeline, then click Use Selected.", "error");
                return;
            }
            if (sel.length > 1) {
                setStatus(sel.length + " layers are selected. Select only the Audio Amplitude layer.", "error");
                return;
            }
            var layer = sel[0];
            var problem = reader.describeLayerProblem(layer);
            if (problem) {
                setStatus(problem, "error");
                return;
            }
            var desc = utils.describeLayer(layer);
            var list = state.layers.slice(0);
            var found = false;
            for (var k = 0; k < list.length; k++) {
                if (sameLayer(list[k], desc)) { found = true; list[k] = desc; }
            }
            if (!found) { list.push(desc); }
            if (!state.amplitude || !sameLayer(state.amplitude.layer, desc)) { clearAmplitude(); }
            populateLayers(list, desc);
            setStatus("Using \"" + layer.name + "\". Click Read Amplitude.", "ok");
        }

        /**
         * Reads the chosen amplitude layer. `prefix` is put before the
         * success message. Returns true when data was read.
         */
        function readAmplitude(prefix) {
            var comp = ensureComp();
            if (!comp) { return false; }
            var desc = selectedDescriptor();
            if (!desc) {
                setStatus("Choose an Audio Amplitude layer first, or click Convert Audio to create one from " +
                    "your music (see How to...).", "error");
                return false;
            }
            var layer = utils.resolveLayer(comp, desc);
            if (!layer) {
                refresh(true);
                setStatus("The layer \"" + desc.name + "\" could not be found any more. The list was refreshed.", "error");
                return false;
            }

            setStatus("Reading amplitude keyframes...", "info");
            var data = reader.read(comp, layer, {
                onProgress: function (fraction) {
                    setStatus("Reading amplitude keyframes... " + Math.round(fraction * 100) + "%", "info");
                }
            });
            if (!data.ok) {
                clearAmplitude();
                setStatus(data.error, "error");
                return false;
            }

            state.amplitude = data;
            c.ampInfo.text = reader.summarize(data, comp);
            var msg = (prefix || "") + "Read " + data.count + " keyframes from \"" + data.effectName + "\" on \"" +
                data.layerName + "\".";
            if (data.warnings.length > 0) {
                msg += " Warning: " + data.warnings[0];
                if (data.warnings.length > 1) {
                    msg += " (+" + (data.warnings.length - 1) + " more - hover for details)";
                }
                setStatus(msg, "warn");
                c.status.helpTip = msg + "\n\n" + data.warnings.join("\n\n");
            } else {
                setStatus(msg + " Click Detect Beats.", "ok");
            }
            return true;
        }

        /**
         * Runs After Effects' Convert Audio to Keyframes, then chooses and
         * reads the layer it created.
         */
        function convertAudio() {
            var comp = ensureComp();
            if (!comp) { return; }
            setStatus("Running Convert Audio to Keyframes... (long songs can take a while)", "info");
            var res = reader.runConvertAudio(comp);
            if (!res.ok) {
                if (res.manual) { refresh(true); }
                setStatus(res.error, res.manual ? "warn" : "error");
                return;
            }
            var desc = utils.describeLayer(res.layer);
            refresh(true);
            populateLayers(state.layers, desc);
            readAmplitude("Created \"" + desc.name + "\" with Convert Audio to Keyframes. ");
        }

        function detectionOptions() {
            var o = {};
            for (var k = 0; k < ui.DETECTION_PARAMS.length; k++) {
                var key = ui.DETECTION_PARAMS[k].key;
                o[key] = c.params[key].value;
            }
            o.adaptive = c.adaptive.value === true ? 1 : 0;
            return o;
        }

        function beatListText(res, comp) {
            var lines = ["Beat times (strength):"];
            var shown = Math.min(res.count, MAX_BEATS_IN_TOOLTIP);
            for (var k = 0; k < shown; k++) {
                var b = res.beats[k];
                lines.push(utils.formatCompTime(b.time, comp) + "  (" + Math.round(b.strength * 100) + "%)");
            }
            if (res.count > shown) { lines.push("... and " + (res.count - shown) + " more"); }
            return lines.join("\n");
        }

        /**
         * Runs beat detection on the amplitude data already read. Pure
         * computation on cached values: the project is not modified, so no
         * undo group is needed.
         */
        function detectBeats() {
            var comp = ensureComp();
            if (!comp) { return; }
            // One click fewer: read the chosen layer first when needed.
            var autoRead = false;
            if (!state.amplitude || state.amplitude.compId !== comp.id) {
                clearBeats();
                if (!readAmplitude()) { return; }
                autoRead = true;
            }
            var res = detector.detect(state.amplitude.times, state.amplitude.values, detectionOptions());
            if (!res.ok) {
                clearBeats();
                setStatus(res.error, "error");
                return;
            }
            state.beats = res;
            c.beatInfo.text = detector.summarize(res, comp);
            c.beatInfo.helpTip = res.count > 0 ? beatListText(res, comp) : "";

            if (res.count === 0) {
                setStatus(res.flat ?
                    "The amplitude is flat after smoothing; there are no peaks. Lower Smoothing or check the audio." :
                    "No beats found with these settings (" + res.candidates + " peaks examined: " +
                    res.rejectedByThreshold + " below Threshold, " + res.rejectedBySensitivity +
                    " too small for Sensitivity). Try a higher Sensitivity or a lower Threshold.", "warn");
                return;
            }
            var done = (autoRead ? "Read " + state.amplitude.count + " keyframes. " : "") +
                "Detected " + res.count + " beat" + (res.count === 1 ? "" : "s") +
                (res.tempo ? " (about " + Math.round(res.tempo.bpm) + " BPM)" : "") +
                ". Hover the beat summary for the list, or click Create Markers.";
            var ampWarnings = autoRead ? state.amplitude.warnings : [];
            if (ampWarnings.length > 0) {
                setStatus(done + " Amplitude warning: " + ampWarnings[0] +
                    (ampWarnings.length > 1 ? " (+" + (ampWarnings.length - 1) + " more - hover for details)" : ""), "warn");
                c.status.helpTip = done + "\n\n" + ampWarnings.join("\n\n");
            } else {
                setStatus(done, "ok");
            }
        }

        /** The Audio Amplitude layer the data was read from, re-resolved now (or null). */
        function amplitudeLayerNow(comp) {
            return state.amplitude ? utils.resolveLayer(comp, state.amplitude.layer) : null;
        }

        /** Detection results for `comp`, or null (status already set). */
        function beatsFor(comp, action) {
            if (!state.beats || !state.amplitude || state.amplitude.compId !== comp.id) {
                setStatus("Detect beats first: click Detect Beats, then " + action + ".", "error");
                return null;
            }
            // The beats came from this layer. If it is gone, the comp has
            // changed underneath the panel (deleted layer, other project).
            if (!amplitudeLayerNow(comp)) {
                clearAmplitude();
                setStatus("The Audio Amplitude layer used for detection is no longer in this composition. " +
                    "Choose it again, Read Amplitude and Detect Beats.", "error");
                return null;
            }
            if (state.beats.count === 0) {
                setStatus("The last detection found no beats, so there is nothing to use. Adjust the " +
                    "detection settings and click Detect Beats.", "error");
                return null;
            }
            return state.beats;
        }

        function plural(n, word) {
            return n + " " + word + (n === 1 ? "" : "s");
        }

        /**
         * Creates one composition marker per beat, replacing previous
         * BeatSync markers, inside a single undo group.
         */
        function createMarkers() {
            var comp = ensureComp();
            if (!comp) { return; }
            var res = beatsFor(comp, "Create Markers");
            if (!res) { return; }
            if (!markers.isAvailable(comp)) {
                setStatus(markers.UNAVAILABLE_MESSAGE, "error");
                return;
            }
            setStatus("Creating markers...", "info");
            var out = utils.withUndo("Create Beat Markers", function () {
                return markers.createMarkers(comp, res.beats);
            });
            if (!out.ok) {
                setStatus(out.error, "error");
                return;
            }
            var msg = "Created " + plural(out.created, "beat marker") + " in \"" + comp.name + "\".";
            if (out.removed > 0) { msg += " Replaced " + plural(out.removed, "previous BeatSync marker") + "."; }
            var notes = [];
            if (out.skippedOccupied > 0) {
                notes.push(plural(out.skippedOccupied, "beat") + " skipped because one of your markers is " +
                    "already on that frame");
            }
            if (out.skippedDuplicate > 0) {
                notes.push(plural(out.skippedDuplicate, "beat") + " skipped because another beat falls on the " +
                    "same frame");
            }
            if (out.skippedOutside > 0) {
                notes.push(plural(out.skippedOutside, "beat") + " skipped because it is outside the composition");
            }
            if (!out.tagged) {
                notes.push("markers are identified by their comment only; do not edit the start of the comment");
            }
            if (notes.length > 0) {
                setStatus(msg + " Note: " + notes.join("; ") + ".", "warn");
            } else {
                setStatus(msg + " Edit > Undo removes them in one step.", "ok");
            }
        }

        /** The Timeline selection minus the amplitude layer. */
        function animationTargets(comp) {
            var sel = [];
            try { sel = comp.selectedLayers || []; } catch (e) { sel = []; }
            var out = { layers: [], excludedAmplitude: false };
            var amp = amplitudeLayerNow(comp);
            var ampDesc = amp ? utils.describeLayer(amp) : null;
            for (var k = 0; k < sel.length; k++) {
                if (ampDesc && sameLayer(utils.describeLayer(sel[k]), ampDesc)) {
                    out.excludedAmplitude = true;
                    continue;
                }
                out.layers.push(sel[k]);
            }
            return out;
        }

        function animationNotes(plan, out) {
            var notes = [];
            var k;
            for (k = 0; k < plan.skippedLayers.length; k++) {
                notes.push("\"" + plan.skippedLayers[k].name + "\" was skipped: it " + plan.skippedLayers[k].reason + ".");
            }
            if (plan.collisions > 0) {
                notes.push(plural(plan.collisions, "pulse") + " skipped where keyframes already exist.");
            }
            if (plan.tooClose > 0) {
                notes.push(plural(plan.tooClose, "beat") + " less than 2 frames after the previous one skipped.");
            }
            for (k = 0; k < plan.notes.length; k++) { notes.push(plan.notes[k]); }
            if (out) {
                for (k = 0; k < out.warnings.length; k++) { notes.push(out.warnings[k]); }
            }
            return notes;
        }

        /**
         * Adds pulse keyframes to the selected layers. Plans first (reads
         * only), asks before touching properties that already have
         * keyframes, then writes everything in one undo group.
         */
        function generateAnimation() {
            var comp = ensureComp();
            if (!comp) { return; }
            var res = beatsFor(comp, "Generate Animation");
            if (!res) { return; }
            var targets = animationTargets(comp);
            if (targets.layers.length === 0) {
                setStatus(targets.excludedAmplitude ?
                    "Only the Audio Amplitude layer is selected. Select the layers to animate in the Timeline." :
                    "Select the layers to animate in the Timeline, then click Generate Animation.", "error");
                return;
            }
            var plan;
            try {
                plan = animation.plan(comp, targets.layers, res.beats, {
                    scale: c.targets.animScale.value === true,
                    opacity: c.targets.animOpacity.value === true,
                    position: c.targets.animPosition.value === true,
                    intensity: c.intensity.value,
                    pulseOn: c.pulseOn.selection ? animation.PULSE_MODES[c.pulseOn.selection.index].key : "all"
                });
            } catch (e) {
                // Planning only reads, so nothing has been changed yet.
                setStatus("Could not prepare the animation: " + utils.errorMessage(e) +
                    ". Nothing was changed.", "error");
                return;
            }
            if (!plan.ok) {
                setStatus(plan.error, "error");
                return;
            }
            if (plan.pulses === 0) {
                var why = animationNotes(plan, null);
                setStatus("No keyframes were added. " + (why.length ? why.join(" ") : ""), "warn");
                return;
            }
            if (plan.propsWithKeys > 0) {
                var go = confirm((plan.propsWithKeys === 1 ? "1 property" : plan.propsWithKeys + " properties") +
                    " you chose to animate already " + (plan.propsWithKeys === 1 ? "has" : "have") +
                    " keyframes.\n\nBeatSync will not change or replace them, and skips beats that would " +
                    "touch them. But adding keyframes between existing ones can change the motion between " +
                    "them.\n\nAdd the beat pulses anyway? (Edit > Undo removes them in one step.)",
                    true, BeatSync.NAME);
                if (!go) {
                    setStatus("Cancelled. Nothing was changed.", "info");
                    return;
                }
            }
            setStatus("Generating animation...", "info");
            var out = utils.withUndo("Generate Beat Animation", function () {
                return animation.apply(plan);
            });
            if (!out.ok) {
                setStatus(out.error, "error");
                return;
            }
            var labels = [];
            for (var j = 0; j < plan.jobs.length; j++) {
                if (utils.indexOf(labels, plan.jobs[j].label) < 0) { labels.push(plan.jobs[j].label); }
            }
            var msg = "Added " + plural(out.pulses, "pulse") + " (" + plural(out.keys, "keyframe") + ") to " +
                plural(out.layers, "layer") + ": " + labels.join(", ") +
                (plan.pulseOn !== "all" ? " (" + plan.beatsUsed + " of " + res.count + " beats)" : "") + ".";
            var notes = animationNotes(plan, out);
            if (targets.excludedAmplitude) { notes.push("The Audio Amplitude layer was left out."); }
            if (notes.length > 0) {
                setStatus(msg + " Note: " + notes[0] +
                    (notes.length > 1 ? " (+" + (notes.length - 1) + " more - hover for details)" : ""), "warn");
                c.status.helpTip = msg + "\n\n" + notes.join("\n");
            } else {
                setStatus(msg + " Edit > Undo removes them in one step.", "ok");
            }
        }

        /** Removes BeatSync markers only. No undo step when there is nothing to remove. */
        function clearMarkers() {
            var comp = ensureComp();
            if (!comp) { return; }
            var list = markers.listMarkers(comp);
            if (!list.ok) {
                setStatus(list.error, "error");
                return;
            }
            if (list.generated.length === 0) {
                setStatus("There are no BeatSync markers in \"" + comp.name + "\"" +
                    (list.userTimes.length > 0 ? ". Your own markers (" + list.userTimes.length +
                        ") were not changed." : "."), "info");
                return;
            }
            var out = utils.withUndo("Clear Beat Markers", function () {
                return markers.clearGenerated(comp);
            });
            if (!out.ok) {
                setStatus(out.error, "error");
                return;
            }
            setStatus("Removed " + plural(out.removed, "BeatSync marker") + "." +
                (out.kept > 0 ? " Your own markers (" + out.kept + ") were not changed." : ""), "ok");
        }

        /** Any detection setting change makes previous results stale. */
        function onDetectionSettingChanged() {
            if (state.beats) {
                clearBeats();
                setStatus("Detection settings changed. Click Detect Beats again.", "info");
            }
        }

        function showHowTo() {
            alert(reader.CONVERT_INSTRUCTIONS, BeatSync.NAME + " - Amplitude keyframes");
        }

        function showAbout() {
            var env = environment || {};
            var lines = [
                BeatSync.NAME + " " + BeatSync.VERSION,
                BeatSync.STAGE,
                "",
                "After Effects: " + (env.aeVersion || "unknown"),
                "Operating system: " + (env.os || "unknown"),
                "Verified After Effects versions: " +
                    (BeatSync.VERIFIED_AE_VERSIONS && BeatSync.VERIFIED_AE_VERSIONS.length ?
                        BeatSync.VERIFIED_AE_VERSIONS.join(", ") : "none yet")
            ];
            alert(lines.join("\n"), "About " + BeatSync.NAME);
        }

        /** Wraps UI callbacks so unexpected errors become status messages, not crashes. */
        function guard(name, fn) {
            return function () {
                if (state.suppressEvents) { return; }
                try {
                    fn();
                } catch (e) {
                    setStatus("Unexpected error in " + name + ": " + utils.errorMessage(e), "error");
                }
            };
        }

        c.refreshBtn.onClick = guard("Refresh", function () { refresh(false); });
        c.useSelectedBtn.onClick = guard("Use Selected", useSelected);
        c.convertBtn.onClick = guard("Convert Audio", convertAudio);
        c.howToBtn.onClick = guard("How to", showHowTo);
        c.readBtn.onClick = guard("Read Amplitude", readAmplitude);
        c.detectBtn.onClick = guard("Detect Beats", detectBeats);
        c.createMarkersBtn.onClick = guard("Create Markers", createMarkers);
        c.clearMarkersBtn.onClick = guard("Clear Generated", clearMarkers);
        c.generateBtn.onClick = guard("Generate Animation", generateAnimation);
        for (var pk in c.params) {
            if (c.params.hasOwnProperty(pk)) {
                c.params[pk].onChange = guard("detection settings", onDetectionSettingChanged);
            }
        }
        c.adaptive.onClick = guard("detection settings", function () {
            utils.setPref("adaptive", c.adaptive.value === true);
            onDetectionSettingChanged();
        });
        c.aboutBtn.onClick = guard("About", showAbout);
        c.layerList.onChange = guard("layer list", function () {
            var desc = selectedDescriptor();
            if (state.amplitude && !sameLayer(state.amplitude.layer, desc)) {
                clearAmplitude();
                setStatus("Amplitude layer changed. Click Read Amplitude.", "info");
            }
        });

        /* Layout & resize handling --------------------------------------- */
        win.onResizing = win.onResize = function () {
            try { this.layout.resize(); } catch (e) { /* layout is best-effort */ }
        };

        var controller = {
            window: win,
            isPanel: isPanel,
            controls: c,
            state: state,
            actions: {
                refresh: function () { refresh(false); },
                useSelected: useSelected,
                readAmplitude: function () { return readAmplitude(); },
                convertAudio: convertAudio,
                detectBeats: detectBeats,
                createMarkers: createMarkers,
                clearMarkers: clearMarkers,
                generateAnimation: generateAnimation,
                showHowTo: showHowTo,
                showAbout: showAbout,
                setStatus: setStatus
            }
        };

        // Initial state: show the current comp (if any) without failing.
        guard("startup", function () { refresh(false); })();
        if (environment && environment.warnings && environment.warnings.length) {
            setStatus(environment.warnings.join(" "), "warn");
        }

        win.layout.layout(true);
        win.layout.resize();
        if (!isPanel) {
            win.center();
            win.show();
        }
        ui.instance = controller;
        return controller;
    };
})((typeof $ !== "undefined" && $.global) ? $.global : this);
