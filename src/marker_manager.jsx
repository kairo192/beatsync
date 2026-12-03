/*
 * BeatSync - marker_manager.jsx
 * --------------------------------------------------------------------------
 * Creates and removes composition markers for detected beats.
 *
 * Rules (from the specification):
 *   - User markers are never deleted or replaced. Only markers BeatSync
 *     generated are removed by "Clear Generated" or replaced by a new
 *     "Create Markers".
 *   - Every change runs inside an undo group. The undo group is opened by
 *     the caller (ui.jsx, via utils.withUndo) so one click = one undo step.
 *
 * How generated markers are recognised:
 *   1. Each generated marker carries the marker parameter
 *      BeatSync = "generated" (MarkerValue.setParameters). Parameters are
 *      invisible in the Timeline and survive comment edits.
 *   2. As a fallback (e.g. if parameters are not kept on composition
 *      markers in some After Effects version), a marker whose comment
 *      matches "BeatSync beat <n>/<total>" exactly at its start also counts.
 *      This pattern is specific enough that hand-written markers are very
 *      unlikely to match it. Both are documented for users.
 *
 * Why markers that would land on an existing user marker are skipped:
 * Property.setValueAtTime() on the marker property replaces a marker that
 * already exists at the same time. Two markers within half a frame of each
 * other also sit on the same frame in the Timeline. Skipping is the only way
 * to guarantee a user marker is never overwritten.
 *
 * Composition markers (CompItem.markerProperty) are available to scripts
 * from After Effects CC 2017 (14.0) according to Adobe's scripting guide.
 * When the property is missing, BeatSync reports it instead of falling back
 * to layer markers, which would modify a layer the user did not choose.
 */
(function (g) {
    var BeatSync = g.BeatSync = g.BeatSync || {};
    var utils = BeatSync.utils;

    var mm = BeatSync.markerManager = {};

    mm.TAG_KEY = "BeatSync";
    mm.TAG_VALUE = "generated";
    mm.COMMENT_PREFIX = "BeatSync beat ";
    /** "BeatSync beat 12/40" at the start of the comment. */
    var COMMENT_PATTERN = /^BeatSync beat \d+\/\d+/;

    mm.UNAVAILABLE_MESSAGE = "This version of After Effects does not let scripts create composition " +
        "markers (Adobe documents this for After Effects CC 2017 and later).";

    /** True when scripts can read and write this comp's markers. */
    mm.isAvailable = function (comp) {
        try {
            return !!(comp && comp.markerProperty);
        } catch (e) {
            return false;
        }
    };

    /** Marker comment for beat `index` (1-based) of `total`. */
    mm.buildComment = function (index, total, beat) {
        var text = mm.COMMENT_PREFIX + index + "/" + total;
        if (beat && utils.isFiniteNumber(beat.strength)) {
            text += " | strength " + Math.round(utils.clamp(beat.strength, 0, 1) * 100) + "%";
        }
        return text;
    };

    /** True when a MarkerValue was created by BeatSync (see header). */
    mm.isGenerated = function (markerValue) {
        if (!markerValue) { return false; }
        try {
            var params = markerValue.getParameters();
            if (params && params[mm.TAG_KEY] === mm.TAG_VALUE) { return true; }
        } catch (e) { /* parameters unsupported: use the comment */ }
        var comment = "";
        try { comment = String(markerValue.comment); } catch (e2) { return false; }
        return COMMENT_PATTERN.test(comment);
    };

    /**
     * Lists the comp's markers.
     * Returns { ok, total, generated: [{index, time}], userTimes: [time] }
     * or { ok: false, error }.
     */
    mm.listMarkers = function (comp) {
        if (!utils.isComp(comp)) { return { ok: false, error: "No composition." }; }
        if (!mm.isAvailable(comp)) { return { ok: false, error: mm.UNAVAILABLE_MESSAGE }; }
        var prop = comp.markerProperty;
        var result = { ok: true, total: 0, generated: [], userTimes: [] };
        try {
            var n = prop.numKeys;
            result.total = n;
            for (var i = 1; i <= n; i++) {
                var t = prop.keyTime(i);
                if (mm.isGenerated(prop.keyValue(i))) {
                    result.generated.push({ index: i, time: t });
                } else {
                    result.userTimes.push(t);
                }
            }
        } catch (e) {
            return { ok: false, error: "Could not read the composition markers: " + utils.errorMessage(e) };
        }
        return result;
    };

    /**
     * Removes every BeatSync marker from the comp. User markers are kept.
     * Returns { ok, removed, kept } or { ok: false, error, removed }.
     * Call inside an undo group.
     */
    mm.clearGenerated = function (comp) {
        var list = mm.listMarkers(comp);
        if (!list.ok) { return { ok: false, error: list.error, removed: 0 }; }
        var prop = comp.markerProperty;
        var removed = 0;
        // Highest index first: removing a key shifts the indices after it.
        for (var k = list.generated.length - 1; k >= 0; k--) {
            try {
                prop.removeKey(list.generated[k].index);
                removed++;
            } catch (e) {
                return {
                    ok: false,
                    removed: removed,
                    error: "Could not remove a BeatSync marker at " +
                        utils.formatCompTime(list.generated[k].time, comp) + ": " + utils.errorMessage(e) +
                        (removed > 0 ? " (" + removed + " were removed; use Edit > Undo to restore them)" : "")
                };
            }
        }
        return { ok: true, removed: removed, kept: list.userTimes.length };
    };

    function nearAny(times, t, tolerance) {
        for (var i = 0; i < times.length; i++) {
            if (Math.abs(times[i] - t) < tolerance) { return true; }
        }
        return false;
    }

    /**
     * Snaps a time to the nearest frame of the comp. Beat times normally
     * already sit on frames (they come from keyframe times); this removes
     * floating-point noise and handles amplitude data made at another frame
     * rate.
     */
    mm.snapToFrame = function (t, comp) {
        var fd = comp.frameDuration;
        if (!utils.isFiniteNumber(fd) || fd <= 0) { return t; }
        return Math.round(t / fd) * fd;
    };

    /**
     * Replaces the comp's BeatSync markers with one marker per beat.
     * `beats` is beatDetector.detect().beats (objects with .time and
     * optionally .strength). Call inside an undo group.
     *
     * Returns { ok, created, removed, skippedOccupied, skippedOutside,
     * skippedDuplicate, tagged } or { ok: false, error, created, removed }.
     * `tagged` is false when marker parameters could not be set and only
     * the comment identifies the markers.
     */
    mm.createMarkers = function (comp, beats) {
        if (!utils.isComp(comp)) { return { ok: false, error: "No composition.", created: 0, removed: 0 }; }
        if (!mm.isAvailable(comp)) { return { ok: false, error: mm.UNAVAILABLE_MESSAGE, created: 0, removed: 0 }; }
        if (!beats || typeof beats.length !== "number" || beats.length === 0) {
            return { ok: false, error: "There are no beats to mark. Run Detect Beats first.", created: 0, removed: 0 };
        }
        for (var v = 0; v < beats.length; v++) {
            if (!beats[v] || !utils.isFiniteNumber(beats[v].time)) {
                return { ok: false, error: "Beat " + (v + 1) + " has no valid time.", created: 0, removed: 0 };
            }
        }

        var cleared = mm.clearGenerated(comp);
        if (!cleared.ok) {
            return { ok: false, error: cleared.error, created: 0, removed: cleared.removed };
        }
        var list = mm.listMarkers(comp);
        if (!list.ok) { return { ok: false, error: list.error, created: 0, removed: cleared.removed }; }

        var prop = comp.markerProperty;
        var halfFrame = comp.frameDuration > 0 ? comp.frameDuration / 2 : 0.001;
        var result = {
            ok: true, created: 0, removed: cleared.removed,
            skippedOccupied: 0, skippedOutside: 0, skippedDuplicate: 0, tagged: true
        };
        var createdTimes = [];

        for (var i = 0; i < beats.length; i++) {
            var t = mm.snapToFrame(beats[i].time, comp);
            if (t < 0 || t >= comp.duration) { result.skippedOutside++; continue; }
            if (nearAny(list.userTimes, t, halfFrame)) { result.skippedOccupied++; continue; }
            if (nearAny(createdTimes, t, halfFrame)) { result.skippedDuplicate++; continue; }

            var marker = new MarkerValue(mm.buildComment(i + 1, beats.length, beats[i]));
            try {
                var params = {};
                params[mm.TAG_KEY] = mm.TAG_VALUE;
                marker.setParameters(params);
            } catch (e) {
                result.tagged = false;
            }
            try {
                prop.setValueAtTime(t, marker);
            } catch (e2) {
                result.ok = false;
                result.error = "Could not create the marker at " + utils.formatCompTime(t, comp) + ": " +
                    utils.errorMessage(e2) + (result.created > 0 ?
                        " (" + result.created + " were created; use Edit > Undo to remove them)" : "");
                return result;
            }
            createdTimes.push(t);
            result.created++;
        }
        return result;
    };
})((typeof $ !== "undefined" && $.global) ? $.global : this);
