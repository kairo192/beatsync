/*
 * BeatSync - utils.jsx
 * --------------------------------------------------------------------------
 * Shared helpers used by every other module.
 *
 * ExtendScript notes (important for anyone editing this code):
 *   - ExtendScript implements ECMAScript 3. There is NO Array.prototype.forEach,
 *     map, filter, indexOf, NO String.prototype.trim, NO JSON object, NO
 *     Object.keys, NO Function.prototype.bind, NO let/const/arrow functions.
 *     Helpers for the few of these we need live in this file.
 *   - Do not use reserved words (default, class, int, ...) as property names
 *     with dot syntax, and never leave trailing commas in object/array literals.
 *   - `npm test` runs an ES3 syntax/API check over src/ to catch mistakes.
 *
 * Module pattern: every file attaches itself to the single global namespace
 * `BeatSync`. The global object is resolved through `$.global` inside
 * ExtendScript, and through `this` elsewhere (Node test harness), so the same
 * source runs in both places.
 */
(function (g) {
    var BeatSync = g.BeatSync = g.BeatSync || {};

    BeatSync.NAME = "BeatSync";
    BeatSync.VERSION = "0.4.0";
    BeatSync.STAGE = "Development preview (stages 1-5: amplitude reading, beat detection, markers, animation)";

    var utils = BeatSync.utils = {};

    /* ------------------------------------------------------------------ */
    /* Language helpers (ES3 replacements)                                 */
    /* ------------------------------------------------------------------ */

    utils.trimString = function (s) {
        return String(s).replace(/^\s+|\s+$/g, "");
    };

    utils.indexOf = function (arr, item) {
        for (var i = 0; i < arr.length; i++) {
            if (arr[i] === item) { return i; }
        }
        return -1;
    };

    /** True for real, finite numbers (rejects NaN, Infinity and non-numbers). */
    utils.isFiniteNumber = function (n) {
        return typeof n === "number" && !isNaN(n) && isFinite(n);
    };

    utils.clamp = function (n, min, max) {
        if (n < min) { return min; }
        if (n > max) { return max; }
        return n;
    };

    utils.roundTo = function (n, decimals) {
        var f = Math.pow(10, decimals || 0);
        return Math.round(n * f) / f;
    };

    /**
     * Parses user-typed numbers. Accepts a comma as decimal separator because
     * many European users type "0,5". Returns NaN when the text is not a number.
     */
    utils.parseNumber = function (text) {
        var s = utils.trimString(String(text)).replace(",", ".");
        if (s === "" || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) { return NaN; }
        return parseFloat(s);
    };

    /* ------------------------------------------------------------------ */
    /* Error helpers                                                       */
    /* ------------------------------------------------------------------ */

    /** Builds a readable message from anything thrown, including the line. */
    utils.errorMessage = function (e) {
        if (e === undefined || e === null) { return "Unknown error"; }
        var msg = (e.message !== undefined) ? String(e.message) : String(e);
        if (e.line !== undefined) { msg += " (line " + e.line + ")"; }
        return msg;
    };

    /**
     * Returns true if an After Effects DOM object can still be used.
     * AE does not expose a generic `isValid`; touching a property of a deleted
     * layer/comp throws "Object is invalid", so we probe one property inside a
     * try/catch. Every action re-resolves its layers through this check
     * instead of trusting references cached in the UI.
     */
    utils.isValidRef = function (obj) {
        if (obj === null || obj === undefined) { return false; }
        try {
            var probe = obj.name;
            return probe !== undefined;
        } catch (e) {
            return false;
        }
    };

    /* ------------------------------------------------------------------ */
    /* Time formatting                                                     */
    /* ------------------------------------------------------------------ */

    /** Formats seconds as m:ss.mmm (independent of the project time display). */
    utils.formatSeconds = function (t) {
        if (!utils.isFiniteNumber(t)) { return "--"; }
        var neg = t < 0;
        var ms = Math.round(Math.abs(t) * 1000);
        var minutes = Math.floor(ms / 60000);
        var seconds = Math.floor((ms % 60000) / 1000);
        var millis = ms % 1000;
        var s = minutes + ":" + (seconds < 10 ? "0" : "") + seconds + "." +
            (millis < 100 ? "0" : "") + (millis < 10 ? "0" : "") + millis;
        return neg ? "-" + s : s;
    };

    /**
     * Formats a composition time (0-based seconds, as used by every scripting
     * API) the way the user sees it in the Timeline. Scripting times ignore the
     * comp's "Start Timecode" (displayStartTime), so it is added back here for
     * display only. Falls back to m:ss.mmm outside After Effects.
     */
    utils.formatCompTime = function (t, comp) {
        try {
            if (typeof timeToCurrentFormat === "function" && comp) {
                var start = comp.displayStartTime || 0;
                return timeToCurrentFormat(t + start, comp.frameRate);
            }
        } catch (e) { /* fall through to the plain format */ }
        return utils.formatSeconds(t);
    };

    /**
     * Formats a length of time (e.g. comp.duration) in the project's time
     * display format. Unlike formatCompTime, the Start Timecode is NOT added:
     * a 30 s comp starting at 01:00:00:00 still lasts 0:00:30:00.
     */
    utils.formatDuration = function (seconds, comp) {
        try {
            if (typeof timeToCurrentFormat === "function" && comp) {
                return timeToCurrentFormat(seconds, comp.frameRate, true);
            }
        } catch (e) { /* fall through to the plain format */ }
        return utils.formatSeconds(seconds);
    };

    /* ------------------------------------------------------------------ */
    /* After Effects project helpers                                       */
    /* ------------------------------------------------------------------ */

    utils.isComp = function (item) {
        try {
            return typeof CompItem !== "undefined" && item instanceof CompItem;
        } catch (e) {
            return false;
        }
    };

    /**
     * Returns { comp: CompItem } or { comp: null, error: "..." }.
     * app.project.activeItem is the comp focused in the Timeline/Composition
     * viewer, or the item selected in the Project panel.
     */
    utils.getActiveComp = function () {
        var item = null;
        try {
            if (!app.project) {
                return { comp: null, error: "No project is open." };
            }
            item = app.project.activeItem;
        } catch (e) {
            return { comp: null, error: "Could not access the project: " + utils.errorMessage(e) };
        }
        if (!item) {
            return { comp: null, error: "No active composition. Open a composition in the Timeline, then click Refresh." };
        }
        if (!utils.isComp(item)) {
            return { comp: null, error: "The active item is not a composition. Open a composition in the Timeline, then click Refresh." };
        }
        return { comp: item };
    };

    /** Finds a composition by its project item id (stable while the project is open). */
    utils.findCompById = function (id) {
        try {
            var proj = app.project;
            for (var i = 1; i <= proj.numItems; i++) {
                var it = proj.item(i);
                if (it.id === id && utils.isComp(it)) { return it; }
            }
        } catch (e) { /* treated as "not found" */ }
        return null;
    };

    /**
     * Re-resolves a layer from a saved descriptor { index, name, id }.
     * Layer indices shift when layers are added/removed/reordered, so the
     * descriptor is checked against the name (and the layer id when the AE
     * version provides Layer.id). Returns null if the layer cannot be found.
     *
     * When the descriptor carries an id and this AE version supports
     * Layer.id, the id is authoritative: if no layer has it, the layer was
     * deleted and null is returned. Falling back to the name there could
     * silently pick a different layer with the same name (e.g. a second
     * "Audio Amplitude" layer).
     *
     * Without Layer.id (older AE), the name-only fallback is used only when
     * the name is unique in the comp; with duplicates it would return an
     * arbitrary layer. Known limitation: if two layers with the same name
     * swap positions between Refresh and an action, the saved index cannot
     * tell them apart. Refresh re-lists the layers by their current index.
     */
    utils.resolveLayer = function (comp, desc) {
        if (!utils.isValidRef(comp) || !desc) { return null; }
        var layer, i;
        try {
            if (desc.id !== undefined && desc.id !== null) {
                var idSupported = false;
                for (i = 1; i <= comp.numLayers; i++) {
                    layer = comp.layer(i);
                    if (layer.id !== undefined && layer.id !== null) { idSupported = true; }
                    if (layer.id === desc.id) { return layer; }
                }
                if (idSupported) { return null; }
            }
            if (desc.index >= 1 && desc.index <= comp.numLayers) {
                layer = comp.layer(desc.index);
                if (layer.name === desc.name) { return layer; }
            }
            var match = null;
            for (i = 1; i <= comp.numLayers; i++) {
                layer = comp.layer(i);
                if (layer.name === desc.name) {
                    if (match) { return null; } // ambiguous: several layers share the name
                    match = layer;
                }
            }
            return match;
        } catch (e) { /* treated as "not found" */ }
        return null;
    };

    /** Builds a descriptor that survives layer reordering (see resolveLayer). */
    utils.describeLayer = function (layer) {
        var id = null;
        try {
            if (layer.id !== undefined) { id = layer.id; }
        } catch (e) { id = null; }
        return { index: layer.index, name: layer.name, id: id };
    };

    /**
     * Runs fn inside an After Effects undo group so the user can revert a whole
     * operation with a single Edit > Undo. The group is always closed, even if
     * fn throws, otherwise AE would keep merging later actions into it.
     */
    utils.withUndo = function (label, fn) {
        app.beginUndoGroup(BeatSync.NAME + ": " + label);
        try {
            return fn();
        } finally {
            app.endUndoGroup();
        }
    };

    /* ------------------------------------------------------------------ */
    /* Preferences (persisted with app.settings, strings only)             */
    /* ------------------------------------------------------------------ */

    var PREF_SECTION = "BeatSync";

    utils.getPref = function (key, fallback) {
        try {
            if (app.settings.haveSetting(PREF_SECTION, key)) {
                return app.settings.getSetting(PREF_SECTION, key);
            }
        } catch (e) { /* preferences unavailable: use fallback */ }
        return fallback;
    };

    utils.getNumberPref = function (key, fallback, min, max) {
        var n = utils.parseNumber(utils.getPref(key, ""));
        if (!utils.isFiniteNumber(n)) { return fallback; }
        return utils.clamp(n, min, max);
    };

    utils.getBoolPref = function (key, fallback) {
        var v = utils.getPref(key, "");
        if (v === "true") { return true; }
        if (v === "false") { return false; }
        return fallback;
    };

    utils.setPref = function (key, value) {
        try {
            app.settings.saveSetting(PREF_SECTION, key, String(value));
        } catch (e) { /* non-fatal: preference simply not remembered */ }
    };
})((typeof $ !== "undefined" && $.global) ? $.global : this);
