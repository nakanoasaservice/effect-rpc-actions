import { execFile, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));

export const run = (
  cwd: string,
  command: string,
  args: ReadonlyArray<string>,
): Promise<unknown> => promisify(execFile)(command, args, { cwd });

/**
 * Installs the packed tarball in a copy of the example, outside the workspace.
 * What runs is then what npm would serve, not `src/`.
 *
 * Each overlay is a folder of `overlays/` to put on top of the example.
 */
export const installExample = async (
  overlays: ReadonlyArray<string>,
): Promise<string> => {
  const dir = mkdtempSync(join(tmpdir(), "effect-rpc-actions-"));
  const tarball = join(dir, "package.tgz");
  await run(root, "pnpm", ["pack", "--out", tarball]);

  const app = join(dir, "app");
  cpSync(join(root, "examples/next-app"), app, {
    recursive: true,
    filter: (path) =>
      !path.endsWith(`${sep}node_modules`) && !path.endsWith(`${sep}.next`),
  });

  const manifest = join(app, "package.json");
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  pkg.dependencies["@nakanoaas/effect-rpc-actions"] = `file:${tarball}`;
  // Without a version here, Vite+ asks the registry for the latest pnpm each time.
  pkg.packageManager = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ).packageManager;

  // Brings the version catalog that the example's package.json refers to.
  let workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  for (const overlay of overlays) {
    const files = join(root, "test/e2e/overlays", overlay);
    cpSync(files, app, { recursive: true });
    const extra = JSON.parse(readFileSync(join(files, "package.json"), "utf8"));
    Object.assign(pkg.dependencies, extra.dependencies);
    Object.assign(pkg.devDependencies, extra.devDependencies);
  }
  if ("vinext" in pkg.dependencies) {
    // vinext takes the place of `next`, so nothing may depend on it.
    delete pkg.dependencies.next;
    // This repository replaces Vite with Vite+. An app would not.
    workspace = workspace
      .replace(/^overrides:\n(?: .*\n)+/m, "")
      .replace("allowBuilds:", "allowBuilds:\n  workerd: true");
  }
  writeFileSync(join(app, "pnpm-workspace.yaml"), workspace);

  // For example "next@16.1.0 effect@4.2.0", to test other supported versions.
  for (const spec of process.env["E2E_VERSIONS"]?.match(/\S+/g) ?? []) {
    const at = spec.lastIndexOf("@");
    const name = spec.slice(0, at);
    const group =
      name in pkg.devDependencies ? pkg.devDependencies : pkg.dependencies;
    group[name] = spec.slice(at + 1);
  }
  writeFileSync(manifest, JSON.stringify(pkg, null, 2));
  await run(app, "pnpm", ["install", "--no-frozen-lockfile"]);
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

/** Runs a server in the app's folder, and waits until it answers. */
export const startApp = async (
  app: string,
  command: (port: string) => ReadonlyArray<string>,
): Promise<RunningApp> => {
  const port = String(await freePort());
  const url = `http://localhost:${port}`;
  const server = spawn(process.execPath, command(port), {
    cwd: app,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stdout.on("data", (chunk) => (output += chunk));
  server.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise<void>((resolve) => server.once("exit", resolve));
  const stop = async () => {
    server.kill();
    // A server stuck in a loop never sees the first signal.
    const force = setTimeout(() => server.kill("SIGKILL"), 5_000);
    await exited;
    clearTimeout(force);
  };

  const deadline = Date.now() + 60_000;
  while (!(await fetch(`${url}/result`).catch(() => undefined))?.ok) {
    if (server.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(`The server did not start:\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { url, output: () => output, stop };
};
