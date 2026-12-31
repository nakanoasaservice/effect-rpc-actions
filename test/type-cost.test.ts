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
 * The most each may cost: about a fifth above what it was when this was written.
 * If a change needs more, raise it in the same commit, so that a reviewer sees it.
 *
 * The first program uses the second one, whose cost is left out. That is mostly
 * Effect's own types, which its releases may change.
 */
test.each([
  { what: "an action", uses: "actions", declares: "contracts", limit: 17_500 },
  // Listing every name an input may have, to look one up, costs millions here.
  { what: "restore", uses: "restore", declares: "forms", limit: 19_000 },
])(
  "the types of $what are cheap to check",
  ({ uses, declares, limit }) => {
    const cost = instantiations(uses) - instantiations(declares);
    expect(cost).toBeGreaterThan(0);
    expect(cost).toBeLessThanOrEqual(limit);
  },
  60_000,
);
