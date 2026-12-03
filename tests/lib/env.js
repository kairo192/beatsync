/*
 * Creates an isolated ExtendScript-like environment (Node `vm` context) with
 * the mocked After Effects DOM and ScriptUI, and loads the real BeatSync
 * .jsx sources into it.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ae = require("./mock_ae");
const sui = require("./mock_scriptui");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(ROOT, "src");

function makeFileClasses() {
    function Folder(p) {
        if (!(this instanceof Folder)) { return new Folder(p); }
        this.fsName = path.resolve(String(p));
        this.fullName = this.fsName.replace(/\\/g, "/");
        this.absoluteURI = this.fullName;
    }
    Object.defineProperty(Folder.prototype, "exists", {
        get() { return fs.existsSync(this.fsName) && fs.statSync(this.fsName).isDirectory(); }
    });
    Object.defineProperty(Folder.prototype, "parent", {
        get() { return new Folder(path.dirname(this.fsName)); }
    });

    function File(p) {
        if (!(this instanceof File)) { return new File(p); }
        this.fsName = path.resolve(String(p));
        this.fullName = this.fsName.replace(/\\/g, "/");
        this.absoluteURI = this.fullName;
        this.name = path.basename(this.fsName);
    }
    Object.defineProperty(File.prototype, "exists", {
        get() { return fs.existsSync(this.fsName) && fs.statSync(this.fsName).isFile(); }
    });
    Object.defineProperty(File.prototype, "parent", {
        get() { return new Folder(path.dirname(this.fsName)); }
    });
    return { File, Folder };
}

function pad(n, w) { return String(n).padStart(w, "0"); }

/**
 * @param {object} [opts]
 * @param {string} [opts.host] BridgeTalk.appName to report (default "aftereffects")
 */
function createEnvironment(opts) {
    const o = opts || {};
    const app = ae.createApp();
    const alerts = [];
    const confirms = [];
    const confirmAnswers = []; // queued answers for confirm(); default true
    const files = makeFileClasses();

    const sandbox = {
        app,
        CompItem: ae.CompItem,
        MarkerValue: ae.MarkerValue,
        KeyframeEase: ae.KeyframeEase,
        PropertyValueType: ae.PropertyValueType,
        KeyframeInterpolationType: ae.KeyframeInterpolationType,
        Window: sui.Window,
        Panel: sui.Panel,
        ScriptUI: sui.ScriptUI,
        BridgeTalk: { appName: o.host || "aftereffects" },
        File: files.File,
        Folder: files.Folder,
        alert(message, title) { alerts.push({ message: String(message), title }); },
        confirm(message, noAsDefault, title) {
            confirms.push({ message: String(message), title });
            return confirmAnswers.length ? confirmAnswers.shift() : true;
        },
        timeToCurrentFormat(t, fps) {
            const total = Math.round(t * fps);
            const f = total % Math.round(fps);
            const s = Math.floor(total / Math.round(fps));
            return pad(Math.floor(s / 3600), 1) + ":" + pad(Math.floor(s / 60) % 60, 2) + ":" +
                pad(s % 60, 2) + ":" + pad(f, 2);
        }
    };
    const context = vm.createContext(sandbox);
    const globalObj = vm.runInContext("this", context);

    sandbox.$ = {
        global: globalObj,
        os: "Mock OS",
        fileName: "",
        evalFile(file) {
            const fsPath = typeof file === "string" ? file : file.fsName;
            const previous = sandbox.$.fileName;
            sandbox.$.fileName = fsPath;
            try {
                return vm.runInContext(fs.readFileSync(fsPath, "utf8"), context, { filename: fsPath });
            } finally {
                sandbox.$.fileName = previous;
            }
        }
    };

    function load(relPaths) {
        relPaths.forEach((p) => {
            const full = path.isAbsolute(p) ? p : path.join(SRC, p);
            sandbox.$.evalFile(full);
        });
        return globalObj.BeatSync;
    }

    /** Runs a script file the way AE does: top-level `this` set to thisObj. */
    function runScript(fsPath, thisObj) {
        sandbox.$.fileName = fsPath;
        const code = fs.readFileSync(fsPath, "utf8");
        const fn = vm.runInContext("(function () {\n" + code + "\n})", context, { filename: fsPath });
        return fn.call(thisObj === undefined ? globalObj : thisObj);
    }

    return { app, sandbox, context, global: globalObj, alerts, confirms, confirmAnswers, load, runScript, ae, sui };
}

/** The module list in load order (mirrors BeatSync.MODULES in main.jsx). */
const MODULES = [
    "utils.jsx", "audio_reader.jsx", "beat_detector.jsx", "marker_manager.jsx",
    "animation_engine.jsx", "ui.jsx"
];

module.exports = { createEnvironment, MODULES, ROOT, SRC };
