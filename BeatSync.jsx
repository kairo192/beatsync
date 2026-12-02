/*
 * BeatSync - launcher
 * --------------------------------------------------------------------------
 * This is the only file After Effects needs to see. Install it in
 *   <After Effects>/Scripts/ScriptUI Panels/BeatSync.jsx
 * next to a folder
 *   <After Effects>/Scripts/ScriptUI Panels/BeatSync/src/   (the modules)
 * and open it from the Window menu. See docs/INSTALLATION.md.
 *
 * During development you can also run this file directly from the repository
 * with File > Scripts > Run Script File: it then finds ./src next to itself
 * and opens BeatSync as a floating palette.
 *
 * `this` must be captured here, at the top level of the file that AE runs:
 * in the ScriptUI Panels folder it is the dockable Panel BeatSync builds into.
 */
(function (thisObj) {
    var here = File($.fileName).parent;
    var candidates = [
        here.fullName + "/BeatSync/src",   // installed layout
        here.fullName + "/beatsync/src",   // same, git clone name on case-sensitive disks
        here.fullName + "/src"             // running from the repository
    ];

    var srcFolder = null;
    for (var i = 0; i < candidates.length; i++) {
        var main = new File(candidates[i] + "/main.jsx");
        if (main.exists) {
            srcFolder = main.parent;
            break;
        }
    }

    if (!srcFolder) {
        alert("BeatSync could not find its program files.\n\nExpected a folder named \"BeatSync\" " +
            "(containing \"src/main.jsx\") next to:\n" + File($.fileName).fsName +
            "\n\nSee docs/INSTALLATION.md.", "BeatSync");
        return;
    }

    try {
        $.evalFile(new File(srcFolder.fullName + "/main.jsx"));
        $.global.BeatSync.boot(srcFolder, thisObj);
    } catch (e) {
        alert("BeatSync failed to load:\n\n" + (e && e.message ? e.message : String(e)) +
            (e && e.line !== undefined ? " (line " + e.line + ")" : ""), "BeatSync");
    }
})(this);
