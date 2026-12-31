import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

/**
 * How many types the compiler has to work out for a program.
 *
 * Unlike the time it takes, this is the same number on every machine. With
 * several threads it would depend on how many there are.
 */
const instantiations = (project: string): number => {
  const output = execFileSync(
    process.execPath,
    [
      path("../node_modules/typescript/bin/tsc"),
      "-p",
      path(`./type-cost/${project}.json`),
      "--extendedDiagnostics",
      "--singleThreaded",
    ],
    { encoding: "utf8" },
  );
  return Number(/^Instantiations:\s+(\d+)$/m.exec(output)?.[1]);
};

/**
 * About a fifth above the cost when this was written. If a change needs more,
 * raise it in the same commit, so that a reviewer sees it.
 */
const limit = 17_500;

test("the types of an action are cheap to check", () => {
  // Leaves out what Effect's own types cost, which its releases may change.
  const cost = instantiations("actions") - instantiations("contracts");
  expect(cost).toBeGreaterThan(0);
  expect(cost).toBeLessThanOrEqual(limit);
}, 60_000);
