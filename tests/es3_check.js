/*
 * Static compatibility check for the ExtendScript sources.
 *
 * ExtendScript is ECMAScript 3. Code that runs fine in Node can fail in
 * After Effects, so every .jsx file is checked for:
 *   1. ES3 syntax (parsed with acorn in ecmaVersion 3 mode, reserved words
 *      forbidden as property names) - requires the dev dependency `acorn`
 *      (npm install). Without it this part is skipped with a warning.
 *   2. Calls to APIs that do not exist in ExtendScript (forEach, JSON, trim...).
 *   3. Trailing commas in array literals (ES3 engines count an extra element).
 *   4. Non-ASCII characters (ExtendScript's source decoding is platform
 *      dependent; use \uXXXX escapes instead).
 *
 * This is a guard rail, not proof: the real test is running in After Effects.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function listJsx() {
    const files = [path.join(ROOT, "BeatSync.jsx")];
    const src = path.join(ROOT, "src");
    fs.readdirSync(src).filter((f) => /\.jsx$/.test(f)).sort().forEach((f) => files.push(path.join(src, f)));
    const tools = path.join(ROOT, "tools");
    fs.readdirSync(tools).filter((f) => /\.jsx$/.test(f)).sort().forEach((f) => files.push(path.join(tools, f)));
    return files;
}

/* Member names that are ES5+ (or Node/browser) only. `.indexOf` is allowed
 * because String.prototype.indexOf exists in ES3; use utils.indexOf for arrays. */
const FORBIDDEN_MEMBERS = [
    "forEach", "map", "filter", "reduce", "reduceRight", "some", "every", "lastIndexOf",
    "trim", "trimLeft", "trimRight", "trimStart", "trimEnd", "bind", "isArray", "keys",
    "create", "defineProperty", "defineProperties", "getPrototypeOf", "freeze", "seal",
    "toISOString", "padStart", "padEnd", "includes", "startsWith", "endsWith", "repeat",
    "find", "findIndex", "fill", "assign", "entries", "values", "now"
];
/* Identifiers that do not exist in ExtendScript. */
const FORBIDDEN_GLOBALS = ["JSON", "Promise", "Map", "Set", "WeakMap", "Symbol", "console",
    "setTimeout", "setInterval", "require", "module", "exports"];

/* Some names in FORBIDDEN_MEMBERS are legitimate AE/ScriptUI members. */
const ALLOWED_MEMBER_CONTEXT = {
    // e.g. PropertyGroup has no .keys/.values, but keep list explicit if needed
};

let acorn = null;
try { acorn = require("acorn"); } catch (e) { acorn = null; }

function checkFile(file) {
    const problems = [];
    const code = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);

    // 4. ASCII only
    const lines = code.split(/\r?\n/);
    lines.forEach((line, i) => {
        for (let c = 0; c < line.length; c++) {
            if (line.charCodeAt(c) > 127) {
                problems.push(rel + ":" + (i + 1) + " non-ASCII character '" + line[c] + "'");
                break;
            }
        }
    });

    if (!acorn) { return problems; }

    // 1. Syntax
    try {
        acorn.parse(code, { ecmaVersion: 3, allowReserved: "never", sourceType: "script", locations: true });
    } catch (e) {
        problems.push(rel + ":" + (e.loc ? e.loc.line : "?") + " ES3 syntax error: " + e.message);
        return problems; // tokens after a syntax error are unreliable
    }

    // 2 & 3. Token scan
    const tokens = [];
    const tokenizer = acorn.tokenizer(code, { ecmaVersion: 3, locations: true });
    for (const tok of tokenizer) { tokens.push(tok); }
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        const prev = tokens[i - 1];
        const label = tok.type.label;
        if (label === "name") {
            const isMember = prev && prev.type.label === ".";
            // Only calls matter: `.values(` is the missing ES5+ API, while
            // `data.values` is an ordinary property of our own objects.
            const isCall = tokens[i + 1] && tokens[i + 1].type.label === "(";
            if (isMember && isCall && FORBIDDEN_MEMBERS.indexOf(tok.value) !== -1 && !ALLOWED_MEMBER_CONTEXT[tok.value]) {
                problems.push(rel + ":" + tok.loc.start.line + " ." + tok.value +
                    " is not available in ExtendScript (ES3)");
            }
            if (!isMember && FORBIDDEN_GLOBALS.indexOf(tok.value) !== -1) {
                const next = tokens[i + 1];
                const isPropertyKey = next && next.type.label === ":";
                if (!isPropertyKey) {
                    problems.push(rel + ":" + tok.loc.start.line + " " + tok.value +
                        " is not available in ExtendScript");
                }
            }
        }
        if (label === "]" && prev && prev.type.label === ",") {
            problems.push(rel + ":" + tok.loc.start.line + " trailing comma in array literal");
        }
    }
    return problems;
}

function run() {
    const files = listJsx();
    let problems = [];
    files.forEach((f) => { problems = problems.concat(checkFile(f)); });
    if (!acorn) {
        console.log("WARNING: acorn is not installed (run `npm install`); only the ASCII check ran.");
    }
    if (problems.length) {
        console.log("ES3 check: " + problems.length + " problem(s)");
        problems.forEach((p) => console.log("  " + p));
        return false;
    }
    console.log("ES3 check: " + files.length + " file(s) OK" + (acorn ? "" : " (partial)"));
    return true;
}

if (require.main === module) {
    process.exit(run() ? 0 : 1);
}

module.exports = { run, checkFile };
