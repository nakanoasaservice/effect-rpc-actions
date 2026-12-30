/**
 * End-to-end tests against the packed tarball. Run `vp pack` first.
 *
 * `E2E_FRAMEWORK` is `next` (the default) or `vinext`. The servers of a framework
 * run side by side, each in its own copy of the example.
 */
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "playwright-core";
import { installExample, run, startApp } from "./app.ts";
import {
  checkBehavior,
  checkClientSize,
  checkConcurrency,
  checkLayerReload,
  type Report,
} from "./checks.ts";

interface Target {
  readonly name: string;
  readonly mode: "start" | "dev";
  readonly build?: ReadonlyArray<ReadonlyArray<string>>;
  readonly serve: (port: string) => ReadonlyArray<string>;
  readonly overlays?: ReadonlyArray<string>;
}

const next = "node_modules/next/dist/bin/next";
const vinext = "node_modules/vinext/dist/cli.js";
const vite = "node_modules/vite/bin/vite.js";
const tsc = "node_modules/typescript/bin/tsc";

const targets: Record<"next" | "vinext", ReadonlyArray<Target>> = {
  next: [
    {
      name: "next start",
      mode: "start",
      overlays: ["declarations"],
      build: [
        // Also checks the types of the example against the packed declarations.
        [next, "build"],
        // One program per entry, or an entry could name the types of another.
        [tsc, "-p", "declarations/server.json"],
        [tsc, "-p", "declarations/client-effect.json"],
      ],
      serve: (port) => [next, "start", "-p", port],
    },
    {
      name: "next dev",
      mode: "dev",
      serve: (port) => [next, "dev", "-p", port],
    },
  ],
  vinext: [
    {
      name: "vinext start",
      overlays: ["vinext"],
      mode: "start",
      // The build writes the types of `next/*` that the type check needs.
      build: [
        [vite, "build"],
        [tsc, "-p", "."],
      ],
      serve: (port) => [vinext, "start", "--port", port],
    },
    {
      name: "vinext dev",
      overlays: ["vinext"],
      mode: "dev",
      serve: (port) => [vite, "dev", "--port", port],
    },
    {
      name: "vinext on Workers",
      mode: "start",
      overlays: ["vinext", "workers"],
      build: [[vite, "build"]],
      serve: (port) => [vite, "preview", "--port", port],
    },
  ],
};

const framework = process.env["E2E_FRAMEWORK"] || "next";
if (framework !== "next" && framework !== "vinext") {
  throw new Error(`Unknown E2E_FRAMEWORK: ${framework}`);
}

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

// Google Chrome, which GitHub's runners also have.
const browser = await chromium.launch({ channel: "chrome" });

const test = async ({
  name,
  mode,
  build = [],
  serve,
  overlays = [],
}: Target) => {
  const dir = await installExample(overlays);
  try {
    for (const command of build) await run(dir, process.execPath, command);
    const app = await startApp(dir, serve);
    try {
      if (framework === "vinext") await checkConcurrency(app, report(name));
      if (mode === "start") await checkClientSize(browser, app, report(name));
      await checkBehavior(browser, app, mode, report(name));
      if (mode === "dev") {
        await checkLayerReload(browser, app, dir, report(name));
      }
    } finally {
      await app.stop();
    }
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true });
  }
};

try {
  const results = await Promise.allSettled(targets[framework].map(test));
  for (const result of results) {
    if (result.status === "rejected") {
      console.error(result.reason);
      failures.push(String(result.reason));
    }
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:\n${failures.join("\n")}`);
  process.exit(1);
}
console.log("\nAll end-to-end checks passed.");
