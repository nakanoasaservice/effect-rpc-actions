import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Browser, BrowserContextOptions, Page } from "playwright-core";
import type { RunningApp } from "./app.ts";

export interface Report {
  readonly check: (
    name: string,
    actual: unknown,
    expected: string | RegExp,
  ) => void;
  readonly info: (message: string) => void;
}

interface Visit {
  readonly user?: string;
  readonly path?: string;
  readonly context?: BrowserContextOptions;
}

const visitor =
  (browser: Browser, app: RunningApp) =>
  async ({ user, path = "/", context }: Visit = {}): Promise<Page> => {
    const session = await browser.newContext(context);
    if (user !== undefined) {
      await session.addCookies([{ name: "user", value: user, url: app.url }]);
    }
    const page = await session.newPage();
    await page.goto(app.url + path, { waitUntil: "networkidle" });
    return page;
  };

/** The element's text once it matches, or whatever it is after the timeout. */
const textOf = async (page: Page, selector: string, expected: RegExp) => {
  const element = page.locator(selector);
  await element
    .filter({ hasText: expected })
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  return element.textContent();
};

const submit = async (page: Page, title: string) => {
  await page.fill("#form input[name=title]", title);
  await page.click("#form button");
};

const transactions = async (page: Page) =>
  ((await page.textContent("#log")) ?? "")
    .split(",")
    .filter((entry) => entry === "COMMIT" || entry === "ROLLBACK")
    .join();

/** Every behavior the design promises, in a real browser. */
export const checkBehavior = async (
  browser: Browser,
  app: RunningApp,
  mode: "start" | "dev",
  { check }: Report,
): Promise<void> => {
  const open = visitor(browser, app);
  const tooShort = /^invalid:Expected a value with a length of at least 3/;

  let page = await open();
  await submit(page, "x");
  check(
    "signed out with invalid input: Unauthorized wins",
    await textOf(page, "#form-out", /./),
    "error:Unauthorized",
  );

  page = await open({ user: "alice" });
  await submit(page, "x");
  check("form: invalid input", await textOf(page, "#form-out", /./), tooShort);

  let posts = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") posts++;
  });
  await page.click("#short");
  check(
    "Effect client: the same InvalidInput",
    await textOf(page, "#out", /./),
    /InvalidInput/,
  );
  check("Effect client: without a round trip", posts, "0");

  await page.click("#atom");
  check(
    "Atom.fn: Schema.Class and Date are restored",
    await textOf(page, "#atom-out", /Success.*true$/),
    "Success:from atom:true",
  );
  check(
    "revalidatePath updates the page",
    await textOf(page, "#count", /1/),
    "1",
  );
  await submit(page, "from form");
  check(
    "form: success",
    await textOf(page, "#form-out", /^ok/),
    "ok:from form:true",
  );
  await page.click("#ok");
  check(
    "Effect client: success",
    await textOf(page, "#out", /^ok/),
    /"title":"hello"/,
  );
  await page.click("#ok");
  check(
    "Effect client: the contract's error",
    await textOf(page, "#out", /Limit/),
    /TodoLimitReached/,
  );

  await page.click("#boom");
  const defect = await textOf(page, "#out", /Die/);
  check("a defect reaches the client as a defect", defect, /Die/);
  // `next dev` shows the message on purpose.
  if (mode === "start") {
    check("without its message", /secret/.test(defect ?? ""), "false");
  }
  const logged = app.output().split("Error: secret db password").length - 1;
  check("the server logs it once", logged, "1");

  await page.click("#del");
  await page.waitForURL("**/result").catch(() => undefined);
  check("redirectOnSuccess", new URL(page.url()).pathname, "/result");
  page = await open({ user: "alice" });
  check("  after a commit", await transactions(page), "COMMIT");
  check(
    "after() has the caller's services",
    await page.textContent("#log"),
    /after:alice:/,
  );
  await page.click("#delraw");
  await page.waitForURL("**/result").catch(() => undefined);
  check("redirect()", new URL(page.url()).pathname, "/result");
  page = await open({ user: "alice" });
  check("  rolls back", await transactions(page), "COMMIT,ROLLBACK");

  page = await open({ user: "bob", context: { javaScriptEnabled: false } });
  await submit(page, "x");
  await page.waitForLoadState();
  check(
    "form: works without JavaScript",
    await page.textContent("#form-out"),
    tooShort,
  );

  for (const javaScriptEnabled of [true, false]) {
    const label = javaScriptEnabled ? "restore" : "restore without JavaScript";
    page = await open({ path: "/sign-up", context: { javaScriptEnabled } });
    await page.fill("[name=name]", "x");
    await page.fill("[name=password]", "hunter2");
    await page.selectOption("[name=plan]", "pro");
    await page.check("[value=nextjs]");
    await page.check("[name=newsletter]");
    const answered = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await page.click("#form button");
    const body = await (await answered).text();
    check(
      `${label}: every field has its error`,
      `${await textOf(page, "#name-error", /./)}, ${await textOf(page, "#password-error", /./)}`,
      "At least 3 characters, At least 8 characters",
    );
    const values = async () =>
      [
        await page.inputValue("[name=name]"),
        await page.inputValue("[name=password]"),
        await page.inputValue("[name=plan]"),
        await page.locator("[name='topics[]']:checked").count(),
        await page.isChecked("[value=nextjs]"),
        await page.isChecked("[name=newsletter]"),
      ].join();
    check(
      `${label}: all but the password`,
      await values(),
      "x,,pro,1,true,true",
    );
    check(
      `${label}: the password is not in the response`,
      body.includes("hunter2"),
      "false",
    );
    await page.fill("[name=name]", "alice");
    await page.fill("[name=password]", "long enough");
    await page.click("#form button");
    check(
      `${label}: the corrected form is accepted`,
      await textOf(page, "#out", /ok/),
      "ok:alice,pro,nextjs,true",
    );
  }

  for (const javaScriptEnabled of [true, false]) {
    const label = javaScriptEnabled
      ? "hidden input"
      : "hidden input without JavaScript";
    page = await open({ path: "/rename", context: { javaScriptEnabled } });
    await submit(page, "x");
    check(
      `${label}: only the title is invalid`,
      await textOf(page, "#out", /./),
      "invalid:title",
    );
    check(
      `${label}: the title is restored`,
      await page.inputValue("[name=title]"),
      "x",
    );
    // The second submit shows that the hidden value survived the reset.
    await submit(page, "hello");
    check(
      `${label}: arrives with its type`,
      await textOf(page, "#out", /ok/),
      "ok:number:42:hello",
    );
  }

  for (const javaScriptEnabled of [true, false]) {
    const label = javaScriptEnabled
      ? "form in a Server Component"
      : "form in a Server Component without JavaScript";
    page = await open({
      user: "erin",
      path: "/sign-out",
      context: { javaScriptEnabled },
    });
    await page.click("#form button");
    await page.waitForURL("**/result").catch(() => undefined);
    check(`${label}: redirects`, new URL(page.url()).pathname, "/result");
    const cookies = await page.context().cookies();
    check(
      `${label}: the handler ran`,
      cookies.some(({ name }) => name === "user"),
      "false",
    );
  }

  page = await open({ user: "carol", path: "/plain" });
  await page.click("#ng");
  check(
    "light client: invalid input",
    await textOf(page, "#out", /invalid/),
    tooShort,
  );
  await page.click("#ok");
  check(
    "light client: success, with a Date",
    await textOf(page, "#out", /ok/),
    "ok:plain:true",
  );
  await page.click("#ok");
  check(
    "light client: the contract's error, with its fields",
    await textOf(page, "#out", /limit/),
    "limit:3",
  );
  page = await open({ path: "/plain" });
  await page.click("#ok");
  check(
    "light client: Unauthorized",
    await textOf(page, "#out", /un/),
    "unauthorized",
  );

  page = await open({ user: "carol", path: "/plain" });
  await page.click("#del");
  await page.waitForURL("**/result").catch(() => undefined);
  check(
    "light client: redirectOnSuccess",
    new URL(page.url()).pathname,
    "/result",
  );

  // How each client reports an action that gives no answer.
  for (const [path, outdated, offline] of [
    ["/", 'ok:"unavailable: stale-deployment"', 'ok:"unavailable: network"'],
    ["/plain", "outdated", "no answer"],
  ] as const) {
    page = await open({ user: "alice", path });
    await page.route("**/*", (route) => {
      const headers = route.request().headers();
      // Next.js uses the first header, vinext the second.
      for (const name of ["next-action", "x-rsc-action"]) {
        // An ID the server does not know, as after a new deployment.
        const unknown = headers[name]?.replace(/.{8}$/, "00000000");
        if (unknown !== undefined) headers[name] = unknown;
      }
      return route.continue({ headers });
    });
    await page.click("#ok");
    check(
      `${path}: an action of an older deployment`,
      await textOf(page, "#out", /./),
      outdated,
    );

    page = await open({ user: "alice", path });
    // Not `setOffline`: a request on an open connection can still get through.
    await page.route("**/*", (route) => route.abort("internetdisconnected"));
    await page.click("#ok");
    check(`${path}: offline`, await textOf(page, "#out", /./), offline);
  }
};

/**
 * The first requests arrive together, before the layers are built. On Cloudflare
 * Workers this used to hang them, or answer with the headers of another user.
 */
export const checkConcurrency = async (
  app: RunningApp,
  { check }: Report,
): Promise<void> => {
  const users = Array.from({ length: 20 }, (_, id) => `user=${id}`);
  for (const services of ["runtime", "layer"]) {
    const answers = await Promise.all(
      users.map(async (cookie) => {
        const url = `${app.url}/api/whoami?services=${services}`;
        const response = await fetch(url, { headers: { cookie } });
        return response.ok ? response.json() : response.status;
      }),
    );
    check(
      `20 requests at once with a ${services}: each is itself`,
      answers.join(),
      users.join(),
    );
  }
};

/** An edit to a layer must reach the actions without a restart. */
export const checkLayerReload = async (
  browser: Browser,
  app: RunningApp,
  dir: string,
  { check }: Report,
): Promise<void> => {
  const file = join(dir, "app/todo-repo.ts");
  const source = readFileSync(file, "utf8");
  const edited = source.replaceAll("max: 3", "max: 30");
  writeFileSync(file, edited.replace("rows.size >= 3", "rows.size >= 0"));
  const page = await visitor(browser, app)({ user: "dave", path: "/plain" });
  // The new code may take a moment, so try more than once.
  let out: string | null = null;
  for (let i = 0; i < 10 && out !== "limit:30"; i++) {
    await page.click("#ok");
    out = await textOf(page, "#out", /limit|ok/);
    await page.waitForTimeout(300);
  }
  check("dev: an edited layer takes effect", out, "limit:30");
};

/** The JavaScript each page loads, and whether Effect is in it. */
export const checkClientSize = async (
  browser: Browser,
  app: RunningApp,
  { check, info }: Report,
): Promise<void> => {
  const measure = async (path: string) => {
    const page = await browser.newPage();
    const scripts: Array<Promise<string>> = [];
    page.on("response", (response) => {
      if (response.request().resourceType() === "script") {
        scripts.push(response.text());
      }
    });
    await page.goto(app.url + path, { waitUntil: "networkidle" });
    const sources = await Promise.all(scripts);
    await page.close();
    return {
      gzip: sources.reduce((sum, js) => sum + gzipSync(js).length, 0),
      // Type IDs are strings, so they survive minification.
      hasEffect: sources.some((js) => js.includes("~effect/")),
    };
  };
  const [none, light, effect] = await Promise.all([
    measure("/result"),
    measure("/plain"),
    measure("/"),
  ]);
  const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`;
  info(`no actions      ${kb(none.gzip)}`);
  info(`light client   +${kb(light.gzip - none.gzip)}`);
  info(`Effect client  +${kb(effect.gzip - none.gzip)}`);
  check("the light client's page has no Effect", light.hasEffect, "false");
  // If this fails, the marker has changed and the check above means nothing.
  check("the Effect client's page has Effect", effect.hasEffect, "true");
};
