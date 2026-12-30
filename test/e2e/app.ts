import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

export const run = (cwd: string, command: string, ...args: Array<string>) =>
  execFileSync(command, args, { cwd, stdio: ["ignore", "pipe", "inherit"] })
    .toString()
    .trim();

/**
 * Installs the packed tarball in a copy of the example, outside the workspace.
 * What runs is then what npm would serve, not `src/`.
 */
export const installExample = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "effect-rpc-actions-"));
  const tarball = join(dir, "package.tgz");
  run(root, "pnpm", "pack", "--out", tarball);

  const app = join(dir, "app");
  cpSync(join(root, "examples/next-app"), app, {
    recursive: true,
    filter: (path) =>
      !path.endsWith(`${sep}node_modules`) && !path.endsWith(`${sep}.next`),
  });
  // Brings the version catalog that the example's package.json refers to.
  cpSync(join(root, "pnpm-workspace.yaml"), join(app, "pnpm-workspace.yaml"));

  const manifest = join(app, "package.json");
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  pkg.dependencies["@nakanoaas/effect-rpc-actions"] = `file:${tarball}`;
  // For example "next@16.1.0 effect@4.2.0", to test other supported versions.
  for (const spec of process.env["E2E_VERSIONS"]?.match(/\S+/g) ?? []) {
    const at = spec.lastIndexOf("@");
    const name = spec.slice(0, at);
    const group =
      name in pkg.devDependencies ? pkg.devDependencies : pkg.dependencies;
    group[name] = spec.slice(at + 1);
  }
  writeFileSync(manifest, JSON.stringify(pkg, null, 2));
  run(app, "pnpm", "install", "--no-frozen-lockfile");
  return app;
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

export interface RunningApp {
  readonly url: string;
  /** Everything the server has printed so far. */
  readonly output: () => string;
  readonly stop: () => Promise<void>;
}

/** Runs `next start` or `next dev`, and waits until it answers. */
export const startApp = async (
  app: string,
  mode: "start" | "dev",
  ...flags: Array<string>
): Promise<RunningApp> => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", mode, "-p", String(port), ...flags],
    { cwd: app, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  server.stdout.on("data", (chunk) => (output += chunk));
  server.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise<void>((resolve) => server.once("exit", resolve));

  const deadline = Date.now() + 60_000;
  while (!(await fetch(`${url}/result`).catch(() => undefined))?.ok) {
    if (server.exitCode !== null || Date.now() > deadline) {
      server.kill();
      throw new Error(`next ${mode} did not start:\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return {
    url,
    output: () => output,
    stop: async () => {
      server.kill();
      // A server stuck in a loop never sees the first signal.
      const force = setTimeout(() => server.kill("SIGKILL"), 5_000);
      await exited;
      clearTimeout(force);
    },
  };
};
