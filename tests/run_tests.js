/*
 * Runs all automated BeatSync checks:
 *   1. ES3 compatibility check of the ExtendScript sources.
 *   2. Unit/integration tests against mocked After Effects + ScriptUI.
 *
 * Passing here does NOT mean BeatSync works in After Effects; it means the
 * logic behaves as designed against the documented API. Follow
 * docs/TESTING.md for the in-application checks.
 */
"use strict";

const harness = require("./lib/harness");
const es3 = require("./es3_check");

console.log("== ES3 compatibility ==");
const es3ok = es3.run();

console.log("\n== Tests (mock After Effects) ==");
require("./utils_tests");
require("./audio_reader_tests");
require("./beat_detector_tests");
require("./marker_manager_tests");
require("./animation_engine_tests");
require("./package_tests");
require("./tools_tests");
require("./ui_tests");
const testsOk = harness.run();

process.exit(es3ok && testsOk ? 0 : 1);
