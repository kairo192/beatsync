/*
 * BeatSync developer tool - export_amplitude.jsx
 * --------------------------------------------------------------------------
 * Saves the Both Channels keyframes of the selected Audio Amplitude layer
 * as a JSON file in the same format as tests/sample_amplitude_data.json.
 * The file can then be analysed outside After Effects with
 *   node tools/detect_file.js <file.json>
 * and, once its beats have been checked by ear, added to tests/fixtures/ as a
 * regression test for beat detection on real music.
 *
 * NOT part of the plugin: it is not packaged and does not appear in the
 * panel.
 *
 * Use: open the composition, select the Audio Amplitude layer, then
 * File > Scripts > Run Script File... and choose this file from the
 * repository's tools/ folder (it loads ../src next to it). Writing the file
 * needs the After Effects preference "Allow Scripts to Write Files and
 * Access Network". The project is not modified.
 */
(function (g) {
    var here = File($.fileName).parent;
    var src = new Folder(here.fsName + "/../src");
    var needed = ["utils.jsx", "audio_reader.jsx"];
    for (var i = 0; i < needed.length; i++) {
        var f = new File(src.fsName + "/" + needed[i]);
        if (!f.exists) {
            alert("Run this script from the BeatSync repository: " + f.fsName + " was not found.", "BeatSync export");
            return;
        }
        $.evalFile(f);
    }

    var BeatSync = g.BeatSync;
    var utils = BeatSync.utils;
    var reader = BeatSync.audioReader;
    var tool = BeatSync.exportTool = {};

    /** JSON string literal (ES3 has no JSON object). */
    tool.quote = function (s) {
        var text = String(s);
        var out = "\"";
        for (var k = 0; k < text.length; k++) {
            var ch = text.charAt(k);
            var code = text.charCodeAt(k);
            if (ch === "\"" || ch === "\\") { out += "\\" + ch; }
            else if (ch === "\n") { out += "\\n"; }
            else if (ch === "\r") { out += "\\r"; }
            else if (ch === "\t") { out += "\\t"; }
            else if (code < 32 || code > 126) {
                var hex = code.toString(16);
                while (hex.length < 4) { hex = "0" + hex; }
                out += "\\u" + hex;
            }
            else { out += ch; }
        }
        return out + "\"";
    };

    function num(n, digits) {
        var s = String(utils.roundTo(n, digits));
        return s === "-0" ? "0" : s;
    }

    /** Builds the JSON text for a successful audioReader.read() result. */
    tool.toJSON = function (data) {
        var lines = [];
        lines.push("{");
        lines.push("  \"description\": " + tool.quote("Both Channels amplitude exported from After Effects by " +
            "tools/export_amplitude.jsx. Fill expectedBeats with beat times checked by ear to use it as a test fixture.") + ",");
        lines.push("  \"synthetic\": false,");
        lines.push("  \"source\": { \"comp\": " + tool.quote(data.compName) + ", \"layer\": " +
            tool.quote(data.layerName) + ", \"effect\": " + tool.quote(data.effectName) + " },");
        lines.push("  \"frameRate\": " + num(data.frameRate, 6) + ",");
        lines.push("  \"duration\": " + num(data.compDuration, 6) + ",");
        lines.push("  \"expectedBeats\": [],");
        lines.push("  \"keyframes\": [");
        for (var k = 0; k < data.count; k++) {
            lines.push("    { \"time\": " + num(data.times[k], 6) + ", \"value\": " + num(data.values[k], 4) + " }" +
                (k < data.count - 1 ? "," : ""));
        }
        lines.push("  ]");
        lines.push("}");
        return lines.join("\n") + "\n";
    };

    /** Interactive entry point. Returns the saved File or null. */
    tool.run = function () {
        var res = utils.getActiveComp();
        if (!res.comp) { alert(res.error, "BeatSync export"); return null; }
        var comp = res.comp;
        var sel = comp.selectedLayers;
        if (!sel || sel.length !== 1) {
            alert("Select exactly one Audio Amplitude layer in the Timeline.", "BeatSync export");
            return null;
        }
        var data = reader.read(comp, sel[0]);
        if (!data.ok) { alert(data.error, "BeatSync export"); return null; }

        var file = File.saveDialog("Save the amplitude data as JSON");
        if (!file) { return null; }
        if (!/\.json$/i.test(file.name)) { file = new File(file.fsName + ".json"); }
        file.encoding = "UTF-8";
        file.lineFeed = "Unix";
        if (!file.open("w")) {
            alert("Could not write " + file.fsName + ". Turn on the After Effects preference \"Allow Scripts " +
                "to Write Files and Access Network\" and try again.", "BeatSync export");
            return null;
        }
        try {
            file.write(tool.toJSON(data));
        } finally {
            file.close();
        }
        alert("Saved " + data.count + " keyframes to\n" + file.fsName, "BeatSync export");
        return file;
    };

    if (!g.BEATSYNC_EXPORT_NO_RUN) { tool.run(); }
})((typeof $ !== "undefined" && $.global) ? $.global : this);
