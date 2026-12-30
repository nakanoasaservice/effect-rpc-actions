/**
 * End-to-end tests against the packed tarball. Run `vp pack` first.
 *
 * `next start` and `next dev` run side by side: they build into different
 * folders, and each has its own server and data.
 */
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "playwright-core";
import { installExample, run, startApp } from "./app.ts";
import {
  checkBehavior,
  checkClientSize,
  checkLayerReload,
  type Report,
} from "./checks.ts";

const failures: Array<string> = [];
const report = (label: string): Report => ({
  check: (name, actual, expected) => {
    const text = String(actual);
    const ok =
      typeof expected === "string" ? text === expected : expected.test(text);
    if (ok) return console.log(`PASS [${label}] ${name}`);
    failures.push(`[${label}] ${name}`);
    console.log(
      `FAIL [${label}] ${name}\n  actual:   ${text}\n  expected: ${expected}`,
    );
  },
  info: (message) => console.log(`     [${label}] ${message}`),
});

const dir = installExample();
// Google Chrome, which GitHub's runners also have.
const browser = await chromium.launch({ channel: "chrome" });
try {
  const inProduction = async () => {
    // Also checks the types of the example against the packed declarations.
    run(dir, process.execPath, "node_modules/next/dist/bin/next", "build");
    const app = await startApp(dir, "start");
    try {
      await checkClientSize(app, report("start"));
      await checkBehavior(browser, app, "start", report("start"));
    } finally {
      await app.stop();
    }
  };
  const inDevelopment = async () => {
    const app = await startApp(dir, "dev");
    try {
      await checkBehavior(browser, app, "dev", report("dev"));
      await checkLayerReload(browser, app, dir, report("dev"));
    } finally {
      await app.stop();
    }
  };
  await Promise.all([inProduction(), inDevelopment()]);
} finally {
  await browser.close();
  rmSync(dirname(dir), { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:\n${failures.join("\n")}`);
  process.exit(1);
}
console.log("\nAll end-to-end checks passed.");
