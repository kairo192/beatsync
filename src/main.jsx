/*
 * BeatSync - main.jsx
 * --------------------------------------------------------------------------
 * Bootstrap: loads the modules in dependency order, validates the host
 * environment and creates the panel.
 *
 * This file is loaded by the small launcher BeatSync.jsx (see the repository
 * root), which is the file After Effects actually sees in its ScriptUI Panels
 * folder. The launcher passes:
 *   - srcFolder: the Folder containing this file and the other modules;
 *   - thisObj:   the `this` of the launcher. When AE opens the script as a
 *                dockable panel, that is a Panel object; when the script is
 *                run through File > Scripts > Run Script File it is the global
 *                object and BeatSync opens as a floating palette instead.
 *
 * Why $.evalFile instead of #include: #include paths are resolved at parse
 * time relative to the including file, which makes nested includes from a
 * launcher fragile. $.evalFile with explicit absolute paths behaves the same
 * on Windows and macOS and reports a clear error if a module is missing.
 */
(function (g) {
    var BeatSync = g.BeatSync = g.BeatSync || {};

    /** Load order matters: every module depends on the ones before it. */
    BeatSync.MODULES = [
        "utils.jsx",
        "audio_reader.jsx",
        "beat_detector.jsx",
        "marker_manager.jsx",
        "animation_engine.jsx",
        "ui.jsx"
    ];

    /**
     * After Effects versions in which this build has actually been exercised.
     * Deliberately empty until someone runs docs/TESTING.md in a real copy of
     * After Effects - BeatSync must not claim compatibility it has not shown.
     */
    BeatSync.VERIFIED_AE_VERSIONS = [];

    BeatSync.loadModules = function (srcFolder) {
        for (var i = 0; i < BeatSync.MODULES.length; i++) {
            var file = new File(srcFolder.fullName + "/" + BeatSync.MODULES[i]);
            if (!file.exists) {
                throw new Error("Missing module " + BeatSync.MODULES[i] + " in " + srcFolder.fsName +
                    ". Reinstall BeatSync (see docs/INSTALLATION.md).");
            }
            $.evalFile(file);
        }
    };

    /**
     * Checks that we are running inside After Effects with the scripting DOM
     * BeatSync relies on. Returns { ok, errors[], warnings[], aeVersion, os }.
     * Only real problems are reported as warnings; an unverified version is
     * shown in the About box rather than nagging on every launch.
     */
    BeatSync.checkEnvironment = function () {
        var env = { ok: true, errors: [], warnings: [], aeVersion: "unknown", os: "unknown" };

        try { env.os = $.os; } catch (eOs) { env.os = "unknown"; }

        var hostName = "";
        try { hostName = BridgeTalk.appName; } catch (eHost) { hostName = ""; }
        if (hostName && hostName !== "aftereffects") {
            env.errors.push("BeatSync must be run from Adobe After Effects (current host: " + hostName + ").");
        }

        if (typeof app === "undefined" || !app) {
            env.errors.push("The After Effects application object is not available.");
        } else {
            try { env.aeVersion = String(app.version); } catch (eVer) { env.aeVersion = "unknown"; }
            if (typeof CompItem === "undefined" || typeof app.beginUndoGroup !== "function") {
                env.errors.push("The After Effects scripting API was not found. Run BeatSync from After Effects.");
            }
        }

        if (typeof Window === "undefined") {
            env.errors.push("ScriptUI is not available in this host.");
        }

        env.ok = env.errors.length === 0;
        return env;
    };

    /** Entry point called by the launcher. Returns the UI controller or null. */
    BeatSync.boot = function (srcFolder, thisObj) {
        try {
            BeatSync.loadModules(srcFolder);
            var env = BeatSync.checkEnvironment();
            if (!env.ok) {
                alert("BeatSync cannot start:\n\n" + env.errors.join("\n"), "BeatSync");
                return null;
            }
            return BeatSync.ui.buildPanel(thisObj, env);
        } catch (e) {
            var msg = (e && e.message) ? e.message : String(e);
            if (e && e.line !== undefined) { msg += " (line " + e.line + ")"; }
            alert("BeatSync failed to start:\n\n" + msg, "BeatSync");
            return null;
        }
    };
})((typeof $ !== "undefined" && $.global) ? $.global : this);
