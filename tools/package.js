#!/usr/bin/env node
/*
 * Builds a distributable copy of BeatSync:
 *
 *   dist/BeatSync-<version>/
 *     ScriptUI Panels/
 *       BeatSync.jsx            launcher
 *       BeatSync/src/*.jsx      the modules listed in src/main.jsx
 *     Docs/                     README, installation, user guide, changelog
 *     INSTALL.txt
 *   dist/BeatSync-<version>.zip (when the `zip` command is available)
 *
 * Deliberately simple: no installer. The user copies the contents of
 * "ScriptUI Panels" into After Effects' ScriptUI Panels folder
 * (docs/INSTALLATION.md).
 *
 * Usage: node tools/package.js [--out <dir>] [--no-zip]
 * Fails (non-zero exit) if a module is missing or a source file is not ASCII.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");

function fail(msg) {
    throw new Error("package: " + msg);
}

/** Reads BeatSync.VERSION from src/utils.jsx (the single source of truth). */
function readVersion() {
    const m = /BeatSync\.VERSION\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(SRC, "utils.jsx"), "utf8"));
    if (!m) { fail("BeatSync.VERSION not found in src/utils.jsx"); }
    return m[1];
}

/** Reads BeatSync.MODULES from src/main.jsx so only loaded files ship. */
function readModules() {
    const text = fs.readFileSync(path.join(SRC, "main.jsx"), "utf8");
    const m = /BeatSync\.MODULES\s*=\s*\[([\s\S]*?)\]/.exec(text);
    if (!m) { fail("BeatSync.MODULES not found in src/main.jsx"); }
    return m[1].match(/"[^"]+"/g).map((s) => s.slice(1, -1));
}

function copyChecked(from, to) {
    if (!fs.existsSync(from)) { fail("missing file " + path.relative(ROOT, from)); }
    const buf = fs.readFileSync(from);
    if (/\.jsx$/.test(from)) {
        for (let i = 0; i < buf.length; i++) {
            if (buf[i] > 127) { fail(path.relative(ROOT, from) + " contains non-ASCII bytes (offset " + i + ")"); }
        }
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, buf);
}

function installText(version) {
    return [
        "BeatSync " + version + " (development preview)",
        "",
        "BeatSync has not yet been verified in Adobe After Effects.",
        "See Docs/TESTING.md before relying on it.",
        "",
        "Install:",
        "1. Quit After Effects.",
        "2. Copy everything inside the \"ScriptUI Panels\" folder of this package",
        "   (BeatSync.jsx and the BeatSync folder) into After Effects' own",
        "   ScriptUI Panels folder:",
        "     Windows: C:\\Program Files\\Adobe\\Adobe After Effects <version>\\Support Files\\Scripts\\ScriptUI Panels\\",
        "     macOS:   /Applications/Adobe After Effects <version>/Scripts/ScriptUI Panels/",
        "3. Start After Effects and choose Window > BeatSync.jsx.",
        "",
        "Details and troubleshooting: Docs/INSTALLATION.md",
        ""
    ].join("\r\n");
}

function build(outDir, makeZip) {
    const version = readVersion();
    const name = "BeatSync-" + version;
    const dest = path.join(outDir, name);
    fs.rmSync(dest, { recursive: true, force: true });

    const panels = path.join(dest, "ScriptUI Panels");
    copyChecked(path.join(ROOT, "BeatSync.jsx"), path.join(panels, "BeatSync.jsx"));
    const modules = ["main.jsx"].concat(readModules());
    modules.forEach((m) => copyChecked(path.join(SRC, m), path.join(panels, "BeatSync", "src", m)));

    ["README.md", "CHANGELOG.md"].forEach((f) => copyChecked(path.join(ROOT, f), path.join(dest, "Docs", f)));
    // All docs sit side by side in Docs/, so README's docs/ links lose the prefix.
    const readme = path.join(dest, "Docs", "README.md");
    fs.writeFileSync(readme, fs.readFileSync(readme, "utf8").replace(/\]\(docs\//g, "]("));
    ["INSTALLATION.md", "USER_GUIDE.md", "TESTING.md"].forEach((f) =>
        copyChecked(path.join(ROOT, "docs", f), path.join(dest, "Docs", f)));
    fs.writeFileSync(path.join(dest, "INSTALL.txt"), installText(version));

    let zipPath = null;
    if (makeZip) {
        zipPath = path.join(outDir, name + ".zip");
        fs.rmSync(zipPath, { force: true });
        try {
            execFileSync("zip", ["-r", "-q", "-X", zipPath, name], { cwd: outDir, stdio: "pipe" });
        } catch (e) {
            console.warn("package: `zip` is not available or failed; only the folder was built.");
            zipPath = null;
        }
    }
    return { version, dest, zipPath, modules };
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const outIdx = args.indexOf("--out");
    const outDir = path.resolve(outIdx >= 0 ? args[outIdx + 1] : path.join(ROOT, "dist"));
    let res;
    try {
        res = build(outDir, args.indexOf("--no-zip") < 0);
    } catch (e) {
        console.error(e.message);
        process.exit(1);
    }
    console.log("Built " + path.relative(process.cwd(), res.dest) + " (" + res.modules.length + " modules)");
    if (res.zipPath) { console.log("Zipped " + path.relative(process.cwd(), res.zipPath)); }
}

module.exports = { build, readVersion, readModules };
