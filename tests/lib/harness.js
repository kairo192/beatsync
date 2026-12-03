/* Tiny dependency-free test harness (describe/test + node:assert). */
"use strict";

const tests = [];
let currentSuite = "";

function describe(name, fn) {
    const prev = currentSuite;
    currentSuite = name;
    fn();
    currentSuite = prev;
}

function test(name, fn) {
    tests.push({ suite: currentSuite, name, fn });
}

function run() {
    let passed = 0;
    const failures = [];
    let lastSuite = null;
    tests.forEach((t) => {
        if (t.suite !== lastSuite) {
            console.log("\n" + t.suite);
            lastSuite = t.suite;
        }
        try {
            t.fn();
            passed++;
            console.log("  ok   " + t.name);
        } catch (e) {
            failures.push({ t, e });
            console.log("  FAIL " + t.name);
            console.log("       " + String(e && e.stack ? e.stack : e).split("\n").slice(0, 4).join("\n       "));
        }
    });
    console.log("\n" + passed + " passed, " + failures.length + " failed, " + tests.length + " total");
    return failures.length === 0;
}

module.exports = { describe, test, run };
