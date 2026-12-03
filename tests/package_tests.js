"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { describe, test } = require("./lib/harness");
const { createEnvironment, MODULES } = require("./lib/env");
const pkg = require("../tools/package");

/** Builds into a temporary folder, runs fn(result), then deletes the folder. */
function withPackage(fn) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "beatsync-pkg-"));
    try {
        fn(pkg.build(out, false));
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
}

describe("packaging", () => {
    test("ships exactly the launcher, main.jsx and the loaded modules", () => {
        withPackage((res) => {
            const src = path.join(res.dest, "ScriptUI Panels", "BeatSync", "src");
            assert.deepStrictEqual(fs.readdirSync(src).sort(), ["main.jsx"].concat(MODULES).sort());
            assert.ok(fs.existsSync(path.join(res.dest, "ScriptUI Panels", "BeatSync.jsx")));
            ["README.md", "CHANGELOG.md", "INSTALLATION.md", "USER_GUIDE.md", "TESTING.md"].forEach((f) =>
                assert.ok(fs.existsSync(path.join(res.dest, "Docs", f)), f));
            assert.ok(/BeatSync-\d+\.\d+\.\d+$/.test(res.dest));
        });
    });

    test("the packaged launcher finds its modules and builds the panel", () => {
        withPackage((res) => {
            const env = createEnvironment();
            const panel = new env.sui.Panel();
            env.runScript(path.join(res.dest, "ScriptUI Panels", "BeatSync.jsx"), panel);
            assert.strictEqual(env.alerts.length, 0, env.alerts.map((a) => a.message).join("\n"));
            assert.strictEqual(env.global.BeatSync.ui.instance.window, panel);
            assert.strictEqual(env.global.BeatSync.VERSION, res.version);
        });
    });

    test("README links point at the files next to it", () => {
        withPackage((res) => {
            const readme = fs.readFileSync(path.join(res.dest, "Docs", "README.md"), "utf8");
            assert.ok(!/\]\(docs\//.test(readme));
            const links = readme.match(/\]\(([A-Z_]+\.md)/g) || [];
            assert.ok(links.length > 0);
            links.forEach((l) => assert.ok(fs.existsSync(path.join(res.dest, "Docs", l.slice(2))), l));
        });
    });

    test("version comes from src/utils.jsx", () => {
        const env = createEnvironment();
        const BS = env.load(["utils.jsx"]);
        assert.strictEqual(pkg.readVersion(), BS.VERSION);
    });
});
