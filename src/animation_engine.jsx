/*
 * BeatSync - animation_engine.jsx
 * --------------------------------------------------------------------------
 * Adds beat pulses (Scale, Opacity, Position) to layers as keyframes.
 *
 * Two phases, so the panel can warn before anything changes:
 *   plan()  reads the layers and computes every keyframe. Writes nothing.
 *   apply() writes the planned keyframes. Call it inside an undo group
 *           (ui.jsx uses utils.withUndo) so one click = one undo step.
 *
 * Pulse shape for a beat at time t (all times on frames, fd = 1 frame):
 *
 *   pre  t - fd       resting value (dropped when it would touch the previous
 *                     pulse or fall before 0)
 *   peak t            pulse value
 *   rel  t + n * fd   resting value; n = 60% of the gap to the next beat,
 *                     1 to 6 frames, always before the next beat. Eased in
 *                     (Bezier, zero speed), so the pulse hits sharply and
 *                     settles softly
 *
 * Resting values are read from the property's own animation at that time
 * (valueAtTime with preExpression = true) BEFORE any key is written, so a
 * layer that already moves keeps moving the same way. The pulse is applied
 * on top of that value:
 *   Scale     every component x (1 + 30% x intensity x strength)
 *   Position  Y moves up by 5% of the comp height x intensity x strength
 *   Opacity   the layer rests at (1 - 60% x intensity) of its opacity and
 *             flashes back up on each beat (opacity cannot go above 100%,
 *             so the pulse works downward from the current value)
 * "strength" maps a beat's loudness (0-1) to 0.4-1, so quiet beats still
 * pulse visibly.
 *
 * Existing keyframes are never changed or overwritten:
 *   setValueAtTime() would replace a key at the same time, and a key inside
 *   a pulse would bend it. So a beat whose pulse window (pre..rel, plus half
 *   a frame) contains any existing keyframe is skipped for that property and
 *   counted. Adding keys between existing ones can still change the motion
 *   between them; the panel warns about that and asks before writing.
 *
 * Keys stay within the composition and within the layer's in/out points.
 */
(function (g) {
    var BeatSync = g.BeatSync = g.BeatSync || {};
    var utils = BeatSync.utils;

    var engine = BeatSync.animationEngine = {};

    engine.TRANSFORM_GROUP = "ADBE Transform Group";
    engine.TARGETS = [
        { key: "scale", matchName: "ADBE Scale", label: "Scale" },
        { key: "opacity", matchName: "ADBE Opacity", label: "Opacity" },
        { key: "position", matchName: "ADBE Position", label: "Position" }
    ];
    engine.POSITION_Y = "ADBE Position_1";

    engine.MAX_SCALE_BOOST = 0.3;      // +30% at intensity 100 and full strength
    engine.MAX_OPACITY_DIP = 0.6;      // rests at 40% of its opacity at intensity 100
    engine.MAX_POSITION_LIFT = 0.05;   // 5% of the comp height at intensity 100
    engine.MAX_RELEASE_FRAMES = 6;
    engine.RELEASE_SHARE = 0.6;        // release length as a share of the gap to the next beat
    engine.MIN_STRENGTH_FACTOR = 0.4;
    engine.MIN_GAP_FRAMES = 2;         // beats closer than this cannot hold a full pulse
    engine.SMOOTH_RELEASE = true;      // ease into each release key (sharp hit, soft settle)
    engine.RELEASE_INFLUENCE = 75;     // % ease influence on the release key

    /** Which beats get a pulse. Keys are stored in preferences; keep them stable. */
    engine.PULSE_MODES = [
        { key: "all", label: "Every beat" },
        { key: "every2", label: "Every 2nd beat" },
        { key: "every4", label: "Every 4th beat" },
        { key: "strong", label: "Strongest half" }
    ];

    function isPulseMode(key) {
        for (var i = 0; i < engine.PULSE_MODES.length; i++) {
            if (engine.PULSE_MODES[i].key === key) { return true; }
        }
        return false;
    }

    /**
     * The beats to pulse on, in time order. Every Nth counts from the first
     * beat. "strong" keeps beats at or above the median strength, so about
     * half of them (more when strengths tie).
     */
    engine.selectBeats = function (beats, mode) {
        var sorted = [];
        for (var i = 0; i < beats.length; i++) { sorted.push(beats[i]); }
        sorted.sort(function (a, b) { return a.time - b.time; });
        if (mode === "every2" || mode === "every4") {
            var step = mode === "every2" ? 2 : 4;
            var picked = [];
            for (var k = 0; k < sorted.length; k += step) { picked.push(sorted[k]); }
            return picked;
        }
        if (mode === "strong") {
            var strengths = [];
            for (var j = 0; j < sorted.length; j++) {
                strengths.push(utils.isFiniteNumber(sorted[j].strength) ? sorted[j].strength : 1);
            }
            var ordered = strengths.slice(0).sort(function (a, b) { return a - b; });
            var mid = Math.floor(ordered.length / 2);
            var median = ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
            var strong = [];
            for (var m = 0; m < sorted.length; m++) {
                if (strengths[m] >= median) { strong.push(sorted[m]); }
            }
            return strong;
        }
        return sorted;
    };

    /** Maps beat strength (0-1) to the pulse factor (0.4-1). */
    engine.strengthFactor = function (strength) {
        if (!utils.isFiniteNumber(strength)) { return 1; }
        return engine.MIN_STRENGTH_FACTOR + (1 - engine.MIN_STRENGTH_FACTOR) * utils.clamp(strength, 0, 1);
    };

    engine.normalizeOptions = function (o) {
        var src = o || {};
        var n = utils.parseNumber(src.intensity);
        return {
            scale: src.scale === true,
            opacity: src.opacity === true,
            position: src.position === true,
            intensity: utils.isFiniteNumber(n) ? utils.clamp(n, 0, 100) : 0,
            pulseOn: isPulseMode(src.pulseOn) ? src.pulseOn : "all"
        };
    };

    function lastFrameTime(comp) {
        var fd = comp.frameDuration;
        return Math.max(0, Math.floor(comp.duration / fd - 1e-6) * fd);
    }

    function snap(t, fd) {
        return Math.round(t / fd) * fd;
    }

    /**
     * Pulse timing for one layer: [{pre, peak, release, factor}] in time
     * order. Also returns counts of beats that could not be used.
     */
    engine.schedule = function (comp, beats, inPoint, outPoint) {
        var fd = comp.frameDuration;
        var half = fd / 2;
        var lastFrame = lastFrameTime(comp);
        var first = Math.max(0, utils.isFiniteNumber(inPoint) ? snap(inPoint, fd) : 0);
        var last = lastFrame;
        if (utils.isFiniteNumber(outPoint)) { last = Math.min(last, snap(outPoint, fd) - fd); }

        var out = { pulses: [], outside: 0, tooClose: 0 };
        var peaks = [];
        var factors = [];
        // The detector returns beats in time order; sort a copy anyway so
        // release lengths can never be computed from a negative gap.
        var sorted = [];
        for (var c = 0; c < beats.length; c++) { sorted.push(beats[c]); }
        sorted.sort(function (a, b) { return a.time - b.time; });
        for (var i = 0; i < sorted.length; i++) {
            var t = snap(sorted[i].time, fd);
            if (t < first - half || t > last + half) { out.outside++; continue; }
            if (peaks.length > 0 && t - peaks[peaks.length - 1] < engine.MIN_GAP_FRAMES * fd - half) {
                out.tooClose++;
                continue;
            }
            peaks.push(t);
            factors.push(engine.strengthFactor(sorted[i].strength));
        }
        for (var k = 0; k < peaks.length; k++) {
            var peak = peaks[k];
            var n = engine.MAX_RELEASE_FRAMES;
            if (k + 1 < peaks.length) {
                var gap = Math.round((peaks[k + 1] - peak) / fd);
                n = Math.max(1, Math.min(engine.MAX_RELEASE_FRAMES, Math.round(gap * engine.RELEASE_SHARE), gap - 1));
            }
            var release = peak + n * fd;
            if (release > last + half) { release = last; }
            if (release <= peak + half) { out.outside++; continue; }
            out.pulses.push({ pre: peak - fd, peak: peak, release: release, factor: factors[k] });
        }
        return out;
    };

    /** True when a sorted time list holds a value in [from, to]. */
    function anyBetween(sorted, from, to) {
        var lo = 0;
        var hi = sorted.length;
        while (lo < hi) {
            var mid = (lo + hi) >> 1;
            if (sorted[mid] < from) { lo = mid + 1; } else { hi = mid; }
        }
        return lo < sorted.length && sorted[lo] <= to;
    }

    /**
     * Structural array test: values from AE (or from another script engine
     * context) are not always instances of this context's Array.
     */
    function isArrayLike(v) {
        return v !== null && typeof v === "object" && typeof v.length === "number";
    }

    function copyValue(v) {
        if (isArrayLike(v)) {
            var c = [];
            for (var i = 0; i < v.length; i++) { c.push(v[i]); }
            return c;
        }
        return v;
    }

    function scaleValue(base, f) {
        var v = copyValue(base);
        if (isArrayLike(v)) {
            for (var i = 0; i < v.length; i++) { v[i] = v[i] * f; }
            return v;
        }
        return v * f;
    }

    /** Value builders per target: rest(base) and peak(base, factor). */
    function shapeFor(key, comp, intensity, separatedY) {
        var amount = intensity / 100;
        if (key === "scale") {
            var boost = engine.MAX_SCALE_BOOST * amount;
            return {
                rest: copyValue,
                peak: function (base, f) { return scaleValue(base, 1 + boost * f); }
            };
        }
        if (key === "opacity") {
            var keep = 1 - engine.MAX_OPACITY_DIP * amount;
            return {
                rest: function (base) { return base * keep; },
                peak: function (base, f) { var low = base * keep; return low + (base - low) * f; }
            };
        }
        var lift = engine.MAX_POSITION_LIFT * amount * comp.height;
        return {
            rest: copyValue,
            peak: function (base, f) {
                if (separatedY) { return base - lift * f; }
                var v = copyValue(base);
                v[1] = v[1] - lift * f;
                return v;
            }
        };
    }

    /** The property to animate for a target, or { reason } when there is none. */
    function targetProperty(transform, target) {
        var prop = null;
        try { prop = transform.property(target.matchName); } catch (e) { prop = null; }
        if (!prop) { return { reason: "has no " + target.label + " property" }; }
        if (target.key === "position") {
            var separated = false;
            try { separated = prop.dimensionsSeparated === true; } catch (e2) { separated = false; }
            if (separated) {
                var y = null;
                try { y = transform.property(engine.POSITION_Y); } catch (e3) { y = null; }
                if (!y) { return { reason: "has separated position dimensions without a Y Position property" }; }
                return { prop: y, separatedY: true, label: "Y Position" };
            }
        }
        var varies = true;
        try { varies = prop.canVaryOverTime !== false; } catch (e4) { varies = true; }
        if (!varies) { return { reason: target.label + " cannot be animated on this layer" }; }
        return { prop: prop, separatedY: false, label: target.label };
    }

    function existingKeyTimes(prop) {
        var times = [];
        var n = prop.numKeys;
        for (var i = 1; i <= n; i++) { times.push(prop.keyTime(i)); }
        return times;
    }

    function hasActiveExpression(prop) {
        try {
            return prop.expressionEnabled === true && utils.trimString(String(prop.expression)) !== "";
        } catch (e) {
            return false;
        }
    }

    /** Plans one property of one layer. Reads only. */
    function planProperty(comp, layerName, layerIndex, found, target, sched, intensity) {
        var prop = found.prop;
        var fd = comp.frameDuration;
        var half = fd / 2;
        var existing = existingKeyTimes(prop);
        var shape = shapeFor(target.key, comp, intensity, found.separatedY);
        var job = {
            layerName: layerName,
            layerIndex: layerIndex,
            key: target.key,
            label: found.label,
            prop: prop,
            times: [],
            values: [],
            pulses: 0,
            collisions: 0,
            existingKeys: existing.length,
            hasExpression: hasActiveExpression(prop),
            linearSpatial: target.key === "position" && !found.separatedY,
            isRelease: []        // parallel to times: true for release keys
        };
        // Without keyframes the pre-expression value is the same at every
        // time: read it once instead of once per key (each read is a call
        // into After Effects).
        var constant = existing.length === 0 ? prop.valueAtTime(0, true) : null;
        function base(t) {
            return constant !== null ? copyValue(constant) : prop.valueAtTime(t, true);
        }
        var lastWritten = -Infinity;
        for (var i = 0; i < sched.pulses.length; i++) {
            var p = sched.pulses[i];
            var usePre = p.pre >= -half && p.pre > lastWritten + half;
            var start = usePre ? p.pre : p.peak;
            if (anyBetween(existing, start - half, p.release + half)) {
                job.collisions++;
                continue;
            }
            if (usePre) {
                job.times.push(p.pre);
                job.values.push(shape.rest(base(p.pre)));
                job.isRelease.push(false);
            }
            job.times.push(p.peak);
            job.values.push(shape.peak(base(p.peak), p.factor));
            job.isRelease.push(false);
            job.times.push(p.release);
            job.values.push(shape.rest(base(p.release)));
            job.isRelease.push(true);
            lastWritten = p.release;
            job.pulses++;
        }
        return job;
    }

    /**
     * Plans the animation. Reads the layers; writes nothing.
     *
     * layers:  Layer objects to animate (the panel passes the selection).
     * beats:   beatDetector.detect().beats
     * options: { scale, opacity, position, intensity (0-100), pulseOn (PULSE_MODES key) }
     *
     * Returns { ok, jobs, skippedLayers: [{name, reason}], notes: [text],
     *           pulses, keys, propsWithKeys, outside, tooClose, collisions }
     * or { ok: false, error }. Jobs with no pulses are left out.
     */
    engine.plan = function (comp, layers, beats, options) {
        if (!utils.isComp(comp)) { return { ok: false, error: "No composition." }; }
        if (!(comp.frameDuration > 0)) { return { ok: false, error: "The composition has no valid frame rate." }; }
        var opts = engine.normalizeOptions(options);
        if (!opts.scale && !opts.opacity && !opts.position) {
            return { ok: false, error: "Choose at least one of Scale, Opacity or Position." };
        }
        if (opts.intensity <= 0) {
            return { ok: false, error: "Intensity is 0, so the pulses would not be visible. Raise Intensity." };
        }
        if (!beats || typeof beats.length !== "number" || beats.length === 0) {
            return { ok: false, error: "There are no beats to animate. Run Detect Beats first." };
        }
        for (var v = 0; v < beats.length; v++) {
            if (!beats[v] || !utils.isFiniteNumber(beats[v].time)) {
                return { ok: false, error: "Beat " + (v + 1) + " has no valid time." };
            }
        }
        if (!layers || layers.length === 0) {
            return { ok: false, error: "Select the layers to animate in the Timeline." };
        }
        var chosen = engine.selectBeats(beats, opts.pulseOn);

        var res = {
            ok: true, jobs: [], skippedLayers: [], notes: [],
            pulses: 0, keys: 0, propsWithKeys: 0, outside: 0, tooClose: 0, collisions: 0,
            beatsUsed: chosen.length, pulseOn: opts.pulseOn
        };
        for (var i = 0; i < layers.length; i++) {
            var layer = layers[i];
            if (!utils.isValidRef(layer)) {
                res.skippedLayers.push({ name: "(deleted layer)", reason: "no longer exists" });
                continue;
            }
            var name = layer.name;
            var reason = null;
            try {
                if (layer.locked === true) { reason = "is locked"; }
                else if (layer.hasVideo === false) { reason = "has no video (audio-only layer)"; }
            } catch (e) { reason = "could not be read"; }
            var transform = null;
            if (!reason) {
                try { transform = layer.property(engine.TRANSFORM_GROUP); } catch (e2) { transform = null; }
                if (!transform) { reason = "has no Transform properties"; }
            }
            if (reason) {
                res.skippedLayers.push({ name: name, reason: reason });
                continue;
            }

            var sched = engine.schedule(comp, chosen, layer.inPoint, layer.outPoint);
            res.outside = Math.max(res.outside, sched.outside);
            res.tooClose = Math.max(res.tooClose, sched.tooClose);
            if (sched.pulses.length === 0) {
                res.skippedLayers.push({ name: name, reason: "has no beats between its in and out points" });
                continue;
            }

            var layerJobs = 0;
            var layerBlocked = false;
            for (var k = 0; k < engine.TARGETS.length; k++) {
                var target = engine.TARGETS[k];
                if (!opts[target.key]) { continue; }
                var found = targetProperty(transform, target);
                if (!found.prop) {
                    res.notes.push("\"" + name + "\" " + found.reason + ".");
                    continue;
                }
                var job = planProperty(comp, name, layer.index, found, target, sched, opts.intensity);
                res.collisions += job.collisions;
                if (job.hasExpression) {
                    res.notes.push(job.label + " of \"" + name + "\" has an expression, which may override the pulse.");
                }
                if (job.pulses === 0) { layerBlocked = true; continue; }
                if (job.existingKeys > 0) { res.propsWithKeys++; }
                res.jobs.push(job);
                res.pulses += job.pulses;
                res.keys += job.times.length;
                layerJobs++;
            }
            if (layerJobs === 0 && layerBlocked) {
                res.skippedLayers.push({ name: name, reason: "already has keyframes on every beat" });
            }
        }
        return res;
    };

    /**
     * Calls fn(keyIndex, k) for every key this job wrote, where k indexes
     * job.times. One pass over the property's keys (both lists are sorted).
     */
    function forEachWrittenKey(job, fn) {
        var prop = job.prop;
        var n = prop.numKeys;
        var t = 0;
        for (var i = 1; i <= n && t < job.times.length; i++) {
            var kt = prop.keyTime(i);
            while (t < job.times.length && job.times[t] < kt - 1e-6) { t++; }
            if (t < job.times.length && Math.abs(job.times[t] - kt) <= 1e-6) {
                fn(i, t);
                t++;
            }
        }
    }

    /** Makes the motion path straight through the new Position keys. */
    function straightenPath(job) {
        forEachWrittenKey(job, function (keyIndex, k) {
            var zero = [];
            for (var d = 0; d < job.values[k].length; d++) { zero.push(0); }
            job.prop.setSpatialTangentsAtKey(keyIndex, zero, zero);
        });
    }

    /**
     * Ease arrays need one KeyframeEase per temporal dimension: 1 for
     * one-dimensional and spatial properties (Position), 2 or 3 for Scale
     * depending on the layer. The documented rule comes first; the other
     * counts are tried if After Effects rejects it.
     */
    function easeDimensionCandidates(job) {
        var first = 1;
        try {
            var t = job.prop.propertyValueType;
            if (typeof PropertyValueType !== "undefined") {
                if (t === PropertyValueType.TwoD) { first = 2; }
                else if (t === PropertyValueType.ThreeD) { first = 3; }
            }
        } catch (e) { first = 1; }
        var list = [first];
        for (var n = 1; n <= 3; n++) { if (n !== first) { list.push(n); } }
        return list;
    }

    function easeList(count, speed, influence) {
        var list = [];
        for (var i = 0; i < count; i++) { list.push(new KeyframeEase(speed, influence)); }
        return list;
    }

    /**
     * Sharp hit, soft settle: each release key gets an eased (Bezier)
     * incoming curve with zero speed. The outgoing side stays linear.
     */
    function easeReleases(job) {
        var prop = job.prop;
        var known = 0;
        var candidates = easeDimensionCandidates(job);
        forEachWrittenKey(job, function (keyIndex, k) {
            if (!job.isRelease[k]) { return; }
            prop.setInterpolationTypeAtKey(keyIndex, KeyframeInterpolationType.BEZIER,
                KeyframeInterpolationType.LINEAR);
            var tries = known ? [known] : candidates;
            var lastError = null;
            for (var c = 0; c < tries.length; c++) {
                try {
                    prop.setTemporalEaseAtKey(keyIndex, easeList(tries[c], 0, engine.RELEASE_INFLUENCE),
                        easeList(tries[c], 0, 33.33));
                    known = tries[c];
                    return;
                } catch (e) {
                    lastError = e;
                }
            }
            throw lastError;
        });
    }

    /**
     * Writes a plan from plan(). Call inside an undo group.
     * Returns { ok, keys, pulses, layers, warnings } or
     * { ok: false, error, keys }.
     */
    engine.apply = function (plan) {
        var out = { ok: true, keys: 0, pulses: 0, layers: 0, warnings: [] };
        var seen = {};
        for (var i = 0; i < plan.jobs.length; i++) {
            var job = plan.jobs[i];
            try {
                job.prop.setValuesAtTimes(job.times, job.values);
            } catch (e) {
                return {
                    ok: false,
                    keys: out.keys,
                    error: "Could not add keyframes to " + job.label + " of \"" + job.layerName + "\": " +
                        utils.errorMessage(e) + (out.keys > 0 ?
                            " (" + out.keys + " keyframes were added; use Edit > Undo to remove them)" : "")
                };
            }
            out.keys += job.times.length;
            out.pulses += job.pulses;
            if (!seen["_" + job.layerIndex]) { seen["_" + job.layerIndex] = true; out.layers++; }
            if (job.linearSpatial) {
                try {
                    straightenPath(job);
                } catch (e2) {
                    out.warnings.push("The motion path of \"" + job.layerName + "\" may curve between pulses " +
                        "(" + utils.errorMessage(e2) + ").");
                }
            }
            if (engine.SMOOTH_RELEASE) {
                try {
                    easeReleases(job);
                } catch (e3) {
                    out.warnings.push(job.label + " pulses on \"" + job.layerName + "\" settle linearly " +
                        "(easing could not be set: " + utils.errorMessage(e3) + ").");
                }
            }
        }
        return out;
    };
})((typeof $ !== "undefined" && $.global) ? $.global : this);
