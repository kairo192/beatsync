/*
 * BeatSync - audio_reader.jsx
 * --------------------------------------------------------------------------
 * Reads amplitude data produced by After Effects' native
 *   Animation > Keyframe Assistant > Convert Audio to Keyframes
 * command.
 *
 * Why this approach: ExtendScript has no audio decoding facilities, and
 * parsing WAV/MP3/AAC by hand from ExtendScript would be slow, fragile and
 * format-limited. After Effects already analyses the audio for us: Convert
 * Audio to Keyframes adds a null layer (English name: "Audio Amplitude") with
 * three Slider Control effects - "Left Channel", "Right Channel" and
 * "Both Channels" - keyframed once per composition frame. BeatSync only reads
 * those keyframes. If they do not exist, BeatSync says so; it never invents
 * amplitude data.
 *
 * Localisation: in non-English versions of After Effects the layer and effect
 * names are translated. Effects are therefore identified by their
 * language-independent matchName ("ADBE Slider Control"); the "Both Channels"
 * slider is found by name first, then by position (third of three keyframed
 * sliders, the order in which AE creates them).
 *
 * Time base: Property.keyTime() returns composition time in seconds, starting
 * at 0, regardless of the comp's Start Timecode. Layer offsets (moving the
 * amplitude layer in the timeline) are already reflected in keyTime(), so the
 * values read here can be used directly as composition marker times.
 * (To be confirmed in After Effects - see docs/TESTING.md.)
 */
(function (g) {
    var BeatSync = g.BeatSync = g.BeatSync || {};
    var utils = BeatSync.utils;

    var reader = BeatSync.audioReader = {};

    reader.EFFECT_PARADE = "ADBE Effect Parade";
    reader.SLIDER_EFFECT = "ADBE Slider Control";
    reader.SLIDER_PROPERTY = "ADBE Slider Control-0001";
    reader.BOTH_CHANNELS_NAME = "both channels";

    /** Minimum keyframes needed for peak detection to mean anything. */
    reader.MIN_KEYS = 3;

    /** Tolerance (seconds) used when comparing keyframe times to comp bounds. */
    var TIME_EPSILON = 1e-6;

    reader.CONVERT_INSTRUCTIONS =
        "How to generate amplitude data:\n\n" +
        "1. In the Timeline, select your audio layer (or a video layer that contains audio).\n" +
        "2. Choose Animation > Keyframe Assistant > Convert Audio to Keyframes.\n" +
        "3. After Effects adds a null layer named \"Audio Amplitude\" with three Slider Control " +
        "effects (Left Channel, Right Channel, Both Channels), keyframed on every frame.\n" +
        "4. In BeatSync, click Refresh, choose that layer (or select it and click Use Selected), " +
        "then click Read Amplitude.\n\n" +
        "Tip: if the keyframes do not cover the whole song, check the composition's work area " +
        "and the audio layer's in/out points, then run the command again.";

    /* ------------------------------------------------------------------ */
    /* Effect discovery                                                    */
    /* ------------------------------------------------------------------ */

    /** Returns the layer's Effects group, or null (cameras/lights have none). */
    function getEffects(layer) {
        try {
            return layer.property(reader.EFFECT_PARADE) || null;
        } catch (e) {
            return null;
        }
    }

    /**
     * Lists all Slider Control effects on a layer, in effect-stack order.
     * Each entry: { effect, name, index, property, numKeys }.
     */
    reader.findSliderEffects = function (layer) {
        var result = [];
        var fx = getEffects(layer);
        if (!fx) { return result; }
        for (var i = 1; i <= fx.numProperties; i++) {
            var effect = fx.property(i);
            if (!effect || effect.matchName !== reader.SLIDER_EFFECT) { continue; }
            var prop = null;
            try {
                prop = effect.property(reader.SLIDER_PROPERTY) || effect.property(1);
            } catch (e) {
                prop = null;
            }
            if (!prop) { continue; }
            result.push({
                effect: effect,
                name: effect.name,
                index: i,
                property: prop,
                numKeys: prop.numKeys
            });
        }
        return result;
    };

    /**
     * Locates the "Both Channels" slider on a layer.
     *
     * Strategies, in order:
     *   "name"     - a slider effect named "Both Channels" (English AE).
     *   "position" - exactly three keyframed sliders with equal key counts:
     *                the third one (AE creates Left, Right, Both in that order).
     *   "single"   - only when `allowSingle` is true: exactly one keyframed
     *                slider. Used when the user explicitly picks a layer, so a
     *                renamed or hand-made amplitude slider can still be used.
     *
     * Returns { ok: true, slider, method, warnings } or
     * { ok: false, error: "no-sliders" | "no-keys" | "ambiguous", sliders }.
     */
    reader.findBothChannels = function (layer, allowSingle) {
        var sliders = reader.findSliderEffects(layer);
        var i;
        if (sliders.length === 0) {
            return { ok: false, error: "no-sliders" };
        }

        // A keyframed "Both Channels" always wins, even if an unkeyed one
        // comes first in the stack (AE allows several instances of an effect).
        // Auto-detection (allowSingle false) only accepts sliders with data;
        // an explicit choice falls back to an unkeyed "Both Channels" so that
        // read() can report precisely that it has no keyframes.
        var unkeyedByName = null;
        for (i = 0; i < sliders.length; i++) {
            if (utils.trimString(sliders[i].name).toLowerCase() === reader.BOTH_CHANNELS_NAME) {
                if (sliders[i].numKeys > 0) {
                    return { ok: true, slider: sliders[i], method: "name", warnings: [] };
                }
                if (!unkeyedByName) { unkeyedByName = sliders[i]; }
            }
        }
        if (allowSingle && unkeyedByName) {
            return { ok: true, slider: unkeyedByName, method: "name", warnings: [] };
        }

        var keyed = [];
        for (i = 0; i < sliders.length; i++) {
            if (sliders[i].numKeys > 0) { keyed.push(sliders[i]); }
        }

        if (keyed.length === 0) {
            return { ok: false, error: "no-keys", sliders: sliders };
        }

        if (keyed.length === 3 && sliders.length === 3 &&
                keyed[0].numKeys === keyed[1].numKeys && keyed[1].numKeys === keyed[2].numKeys) {
            return {
                ok: true,
                slider: keyed[2],
                method: "position",
                warnings: ["No slider named \"Both Channels\" was found (localized After Effects?). " +
                    "Using the third slider, \"" + keyed[2].name + "\", which is where Convert Audio " +
                    "to Keyframes stores the combined channels."]
            };
        }

        if (allowSingle && keyed.length === 1) {
            return {
                ok: true,
                slider: keyed[0],
                method: "single",
                warnings: ["No slider named \"Both Channels\" was found. Using the only keyframed " +
                    "slider, \"" + keyed[0].name + "\". Make sure it contains audio amplitude data."]
            };
        }

        return { ok: false, error: "ambiguous", sliders: sliders };
    };

    /** True when the layer looks like a Convert Audio to Keyframes result. */
    reader.isAmplitudeLayer = function (layer) {
        if (!utils.isValidRef(layer)) { return false; }
        try {
            return reader.findBothChannels(layer, false).ok;
        } catch (e) {
            return false;
        }
    };

    /** Lists amplitude layers in a comp as descriptors (see utils.describeLayer). */
    reader.listAmplitudeLayers = function (comp) {
        var list = [];
        if (!utils.isValidRef(comp)) { return list; }
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (reader.isAmplitudeLayer(layer)) {
                list.push(utils.describeLayer(layer));
            }
        }
        return list;
    };

    /** True if the layer carries audio (AVLayer.hasAudio). */
    reader.layerHasAudio = function (layer) {
        try {
            return layer.hasAudio === true;
        } catch (e) {
            return false;
        }
    };

    /**
     * Names of all layers that carry audio (hasAudio). Amplitude layers are
     * not excluded; Convert Audio to Keyframes creates them as null layers,
     * which have no audio.
     */
    reader.listAudioLayerNames = function (comp) {
        var names = [];
        if (!utils.isValidRef(comp)) { return names; }
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (reader.layerHasAudio(layer)) { names.push(layer.name); }
        }
        return names;
    };

    /* ------------------------------------------------------------------ */
    /* Running Convert Audio to Keyframes                                  */
    /* ------------------------------------------------------------------ */

    /**
     * English name of After Effects' own command. app.findMenuCommandId()
     * matches the menu text, so in localized versions it is not found and
     * the user is sent to the menu instead.
     */
    reader.CONVERT_COMMAND_NAME = "Convert Audio to Keyframes";

    /** The command id, or 0 when it cannot be found. */
    reader.findConvertCommand = function () {
        try {
            var id = app.findMenuCommandId(reader.CONVERT_COMMAND_NAME);
            return (typeof id === "number" && id > 0) ? id : 0;
        } catch (e) {
            return 0;
        }
    };

    /** Snapshot used to recognise the layer a command adds. */
    function layerSnapshot(comp) {
        var snap = { ids: {}, names: {} };
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            var d = utils.describeLayer(layer);
            if (d.id !== null && d.id !== undefined) { snap.ids["_" + d.id] = true; }
            snap.names["_" + d.name] = (snap.names["_" + d.name] || 0) + 1;
        }
        return snap;
    }

    /**
     * Runs After Effects' Convert Audio to Keyframes on `comp`, which must be
     * the active composition (the command works on the active one), and
     * returns the Audio Amplitude layer it created.
     *
     * Returns { ok: true, layer } or { ok: false, error, manual }.
     * `manual` is true when the user should run the command from the menu.
     * The command runs inside a BeatSync undo group (one undo step); the checks
     * before it change nothing.
     */
    reader.runConvertAudio = function (comp) {
        var manualHint = " Run it from the menu instead: Animation > Keyframe Assistant > Convert Audio to Keyframes.";
        if (!utils.isValidRef(comp)) { return { ok: false, error: "No composition.", manual: false }; }
        if (reader.listAudioLayerNames(comp).length === 0) {
            return {
                ok: false, manual: false,
                error: "\"" + comp.name + "\" has no layers with audio. Add your music first."
            };
        }
        var active = utils.getActiveComp().comp;
        if (!active || active.id !== comp.id) {
            return {
                ok: false, manual: false,
                error: "Convert Audio to Keyframes works on the active composition. Click in the Timeline " +
                    "of \"" + comp.name + "\" and try again."
            };
        }
        var id = reader.findConvertCommand();
        if (!id) {
            return {
                ok: false, manual: true,
                error: "BeatSync could not find the Convert Audio to Keyframes command (its name differs in " +
                    "localized versions of After Effects)." + manualHint
            };
        }

        var before = layerSnapshot(comp);
        try {
            utils.withUndo("Convert Audio to Keyframes", function () { app.executeCommand(id); });
        } catch (e) {
            return { ok: false, manual: true, error: "Convert Audio to Keyframes failed: " + utils.errorMessage(e) + "." + manualHint };
        }

        // The new layer is an amplitude layer that was not there before: by
        // Layer.id where available. Without ids (older AE), indices shift,
        // so take the topmost amplitude layer whose name now occurs more
        // often; this assumes the command adds its layer above the others
        // (docs/TESTING.md lists it as an assumption to confirm).
        var after = layerSnapshot(comp);
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            var d = utils.describeLayer(layer);
            var isNew = (d.id !== null && d.id !== undefined) ? !before.ids["_" + d.id] :
                after.names["_" + d.name] > (before.names["_" + d.name] || 0);
            if (isNew && reader.isAmplitudeLayer(layer)) {
                return { ok: true, layer: layer };
            }
        }
        return {
            ok: false, manual: true,
            error: "After Effects did not create a new Audio Amplitude layer. Select your audio layer in the " +
                "Timeline and try again." + manualHint
        };
    };

    /**
     * Explains, in user terms, why a layer cannot be used as amplitude source.
     * Returns null if the layer is usable.
     */
    reader.describeLayerProblem = function (layer) {
        if (!utils.isValidRef(layer)) {
            return "The layer no longer exists. Click Refresh.";
        }
        var found = reader.findBothChannels(layer, true);
        if (found.ok) { return null; }

        var name = "\"" + layer.name + "\"";
        if (found.error === "no-sliders") {
            if (reader.layerHasAudio(layer)) {
                return name + " contains audio but no amplitude keyframes yet. With it selected, run " +
                    "Animation > Keyframe Assistant > Convert Audio to Keyframes, then use the new " +
                    "\"Audio Amplitude\" layer. Click \"How to...\" for details.";
            }
            return name + " is not an Audio Amplitude layer (it has no Slider Control effects). " +
                "Click \"How to...\" to learn how to create one.";
        }

        if (found.error === "no-keys") {
            return name + " has Slider Control effects, but none of them has keyframes, so there is " +
                "no amplitude data. Run Animation > Keyframe Assistant > Convert Audio to Keyframes on " +
                "your audio layer and use the new \"Audio Amplitude\" layer (see \"How to...\").";
        }

        var names = [];
        for (var i = 0; i < found.sliders.length; i++) {
            names.push("\"" + found.sliders[i].name + "\" (" + found.sliders[i].numKeys + " keys)");
        }
        return name + " has Slider Controls (" + names.join(", ") + ") but BeatSync cannot tell " +
            "which one holds the combined amplitude. Rename that slider effect to \"Both Channels\".";
    };

    /* ------------------------------------------------------------------ */
    /* Reading                                                             */
    /* ------------------------------------------------------------------ */

    function fail(message) {
        return { ok: false, error: message };
    }

    function median(sortedNumbers) {
        var n = sortedNumbers.length;
        if (n === 0) { return NaN; }
        var mid = Math.floor(n / 2);
        return (n % 2) ? sortedNumbers[mid] : (sortedNumbers[mid - 1] + sortedNumbers[mid]) / 2;
    }

    /**
     * Reads the Both Channels keyframes of `layer` in `comp`.
     *
     * options.onProgress(fraction) - optional, called while reading. Reading a
     *   long song means thousands of keyTime()/keyValue() calls, each of which
     *   crosses into the AE host, so feedback matters.
     *
     * Returns on success:
     *   { ok: true, times: [], values: [], count, numKeys,
     *     skippedOutside, skippedInvalid, min, max, mean, peakTime,
     *     firstTime, lastTime, keyInterval, compId, compName, compDuration,
     *     frameRate, layer: descriptor, layerName, effectName, method, warnings: [] }
     * `times` are composition seconds (0-based) and strictly increasing.
     *
     * On failure: { ok: false, error: "message for the user" }.
     * Reading never modifies the project, so no undo group is needed.
     */
    reader.read = function (comp, layer, options) {
        options = options || {};
        if (!utils.isValidRef(comp)) {
            return fail("The composition is no longer available. Click Refresh.");
        }
        if (!utils.isValidRef(layer)) {
            return fail("The amplitude layer no longer exists. Click Refresh and choose it again.");
        }

        var found = reader.findBothChannels(layer, true);
        if (!found.ok) {
            return fail(reader.describeLayerProblem(layer));
        }

        var slider = found.slider;
        var prop = slider.property;
        var warnings = found.warnings.slice(0);
        var numKeys = prop.numKeys;

        if (numKeys === 0) {
            return fail("The \"" + slider.name + "\" slider on \"" + layer.name + "\" has no keyframes, " +
                "so there is no amplitude data to analyse. Run Convert Audio to Keyframes on your " +
                "audio layer (click \"How to...\").");
        }
        if (numKeys < reader.MIN_KEYS) {
            return fail("The \"" + slider.name + "\" slider only has " + numKeys + " keyframe(s). " +
                "At least " + reader.MIN_KEYS + " are needed. Re-run Convert Audio to Keyframes.");
        }

        try {
            if (prop.expressionEnabled && utils.trimString(prop.expression) !== "") {
                warnings.push("The \"" + slider.name + "\" slider has an expression. BeatSync reads " +
                    "the raw keyframe values and ignores the expression.");
            }
        } catch (eExpr) { /* expression state unavailable: nothing to report */ }

        var duration = comp.duration;
        var times = [];
        var values = [];
        var skippedOutside = 0;
        var skippedInvalid = 0;
        var min = Infinity;
        var max = -Infinity;
        var sum = 0;
        var peakTime = 0;
        var lastT = -Infinity;
        var t, v;

        for (var i = 1; i <= numKeys; i++) {
            t = prop.keyTime(i);
            v = prop.keyValue(i);

            if (!utils.isFiniteNumber(v) || !utils.isFiniteNumber(t)) {
                skippedInvalid++;
                continue;
            }
            // Keyframes can lie outside the comp when the amplitude layer was
            // moved or the comp was shortened; markers there would be useless.
            if (t < -TIME_EPSILON || t >= duration - TIME_EPSILON) {
                skippedOutside++;
                continue;
            }
            if (t < 0) { t = 0; }
            if (t <= lastT) {
                // keyTime() is ordered by index, so this should not happen;
                // guard anyway so downstream code can rely on strict ordering.
                skippedInvalid++;
                continue;
            }
            lastT = t;

            times.push(t);
            values.push(v);
            sum += v;
            if (v < min) { min = v; }
            if (v > max) { max = v; peakTime = t; }

            if (options.onProgress && (i % 250 === 0)) {
                try { options.onProgress(i / numKeys); } catch (eProg) { /* ignore UI errors */ }
            }
        }

        if (times.length < reader.MIN_KEYS) {
            return fail("Only " + times.length + " amplitude keyframe(s) fall inside the composition " +
                "(0 to " + utils.formatSeconds(duration) + "). Check that the Audio Amplitude layer " +
                "lines up with the comp, or re-run Convert Audio to Keyframes.");
        }
        if (max - min < 1e-9) {
            return fail("All amplitude values are identical (" + utils.roundTo(max, 3) + "). " +
                "The audio may be silent or muted for this range; there are no peaks to detect.");
        }

        // Typical spacing between keyframes. Convert Audio to Keyframes writes
        // one key per comp frame, so this should equal comp.frameDuration.
        var intervals = [];
        for (var k = 1; k < times.length; k++) { intervals.push(times[k] - times[k - 1]); }
        intervals.sort(function (a, b) { return a - b; });
        var keyInterval = median(intervals);

        var frameDuration = comp.frameDuration;
        if (utils.isFiniteNumber(frameDuration) && frameDuration > 0 &&
                Math.abs(keyInterval - frameDuration) > frameDuration * 0.01) {
            warnings.push("Keyframes are spaced " + utils.roundTo(keyInterval * 1000, 2) + " ms apart, " +
                "but this comp's frames are " + utils.roundTo(frameDuration * 1000, 2) + " ms long. The " +
                "amplitude layer may come from a comp with a different frame rate. Beat times are taken " +
                "from the keyframes themselves, so they stay accurate.");
        }

        var gaps = 0;
        for (k = 1; k < times.length; k++) {
            if (times[k] - times[k - 1] > keyInterval * 1.5) { gaps++; }
        }
        if (gaps > 0) {
            warnings.push(gaps + " gap(s) found between amplitude keyframes. Keyframes may have been " +
                "deleted or moved; beats inside gaps cannot be detected.");
        }
        if (skippedOutside > 0) {
            warnings.push(skippedOutside + " keyframe(s) outside the composition duration were ignored.");
        }
        if (skippedInvalid > 0) {
            warnings.push(skippedInvalid + " keyframe(s) with invalid values or times were ignored.");
        }

        if (options.onProgress) {
            try { options.onProgress(1); } catch (eDone) { /* ignore UI errors */ }
        }

        return {
            ok: true,
            times: times,
            values: values,
            count: times.length,
            numKeys: numKeys,
            skippedOutside: skippedOutside,
            skippedInvalid: skippedInvalid,
            min: min,
            max: max,
            mean: sum / times.length,
            peakTime: peakTime,
            firstTime: times[0],
            lastTime: times[times.length - 1],
            keyInterval: keyInterval,
            compId: comp.id,
            compName: comp.name,
            compDuration: duration,
            frameRate: comp.frameRate,
            layer: utils.describeLayer(layer),
            layerName: layer.name,
            effectName: slider.name,
            method: found.method,
            warnings: warnings
        };
    };

    /** One-line human summary of a successful read result. */
    reader.summarize = function (data, comp) {
        return data.count + " amplitude keys, " +
            utils.formatCompTime(data.firstTime, comp) + " - " + utils.formatCompTime(data.lastTime, comp) +
            " | range " + utils.roundTo(data.min, 2) + " - " + utils.roundTo(data.max, 2) +
            " | loudest at " + utils.formatCompTime(data.peakTime, comp);
    };
})((typeof $ !== "undefined" && $.global) ? $.global : this);
