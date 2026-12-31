import { AsyncLocalStorage } from "node:async_hooks";
import {
  Context,
  Effect,
  Layer,
  ManagedRuntime,
  Redacted,
  Schema,
  Semaphore,
} from "effect";
import { Rpc, RpcMiddleware } from "effect/rpc";
import { notFound, redirect } from "next/navigation";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { fieldErrors } from "../src/client.ts";
import * as ActionServer from "../src/server.ts";
import {
  CreateTodo,
  CurrentUser,
  DeleteTodo,
  server,
  Todo,
  TodoRepo,
} from "./fixtures.ts";

const request = new AsyncLocalStorage<{ user: string | undefined }>();
const afterTasks: Array<() => Promise<void>> = [];

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => {
    const user = request.getStore()?.user;
    return new Headers(user === undefined ? {} : { cookie: `user=${user}` });
  },
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => afterTasks.push(task),
}));

afterEach(() => {
  afterTasks.length = 0;
  vi.restoreAllMocks();
});

const as = <A>(user: string | undefined, f: () => Promise<A>) =>
  request.run({ user }, f);

const formData = (entries: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(entries)) form.append(name, value);
  return form;
};

const createHandler = Effect.fnUntraced(function* (payload: {
  readonly title: string;
}) {
  return yield* (yield* TodoRepo).create(1, payload.title);
});
const createTodo = server.action(CreateTodo, createHandler);
const createTodoForm = server.stateAction(CreateTodo, createHandler);

describe("results", () => {
  test("a success is encoded into plain values", async () => {
    const wire = await as("alice", () => createTodo({ title: "hello" }));
    expect(wire).toEqual({
      _tag: "Success",
      value: { id: 1, title: "hello", createdAt: new Date(0) },
    });
    // React refuses class instances.
    if (wire._tag === "Success") expect(wire.value).not.toBeInstanceOf(Todo);
  });

  test("a contract error is returned with its fields", async () => {
    const wire = await as("alice", () => createTodo({ title: "one too many" }));
    expect(wire).toEqual({
      _tag: "Failure",
      error: { _tag: "TodoLimitReached", max: 3 },
    });
  });

  test("only the fields that the contract declares are sent", async () => {
    const User = Schema.Struct({ id: Schema.Int });
    class Locked extends Schema.TaggedError<Locked>()("Locked", {
      id: Schema.Int,
    }) {}
    const GetTeam = Rpc.make("GetTeam", {
      payload: { locked: Schema.Boolean },
      success: Schema.Struct({
        owner: User,
        members: Schema.Array(User),
        byName: Schema.ReadonlyMap(Schema.String, User),
      }),
      error: Locked,
    });
    const row = { id: 1, passwordHash: "secret" };
    const getTeam = server.action(GetTeam, ({ locked }) =>
      locked
        ? Effect.fail(Object.assign(new Locked({ id: 1 }), row))
        : Effect.succeed({
            ...row,
            owner: row,
            members: [row],
            byName: new Map([["alice", row]]),
          }),
    );
    expect(await getTeam({ locked: false })).toEqual({
      _tag: "Success",
      value: {
        owner: { id: 1 },
        members: [{ id: 1 }],
        byName: new Map([["alice", { id: 1 }]]),
      },
    });
    expect(await getTeam({ locked: true })).toEqual({
      _tag: "Failure",
      error: { _tag: "Locked", id: 1 },
    });
  });

  test("invalid input is returned as InvalidInput", async () => {
    const wire = await as("alice", () => createTodo({ title: "x" }));
    expect(wire).toEqual({
      _tag: "Failure",
      error: {
        _tag: "InvalidInput",
        issues: [
          {
            path: ["title"],
            message: "Expected a value with a length of at least 3",
          },
        ],
      },
    });
  });

  test.each([undefined, null, "text", 1, { title: 1 }, new FormData()])(
    "untrusted input %o does not reach the handler",
    async (input) => {
      const call = createTodo as (
        input: unknown,
      ) => ReturnType<typeof createTodo>;
      const wire = await as("alice", () => call(input));
      expect(wire).toMatchObject({ error: { _tag: "InvalidInput" } });
    },
  );
});

describe("middleware", () => {
  test("its error wins over invalid input", async () => {
    const unauthorized = {
      _tag: "Failure",
      error: { _tag: "Unauthorized" },
    };
    expect(await as(undefined, () => createTodo({ title: "x" }))).toEqual(
      unauthorized,
    );
    expect(
      await as(undefined, () => createTodoForm(null, formData({}))),
    ).toEqual({ ...unauthorized, values: {} });
  });

  test("the one added last runs first, as in RpcServer", async () => {
    const calls: Array<string> = [];
    class Inner extends RpcMiddleware.Service<Inner>()("test/Inner") {}
    class Outer extends RpcMiddleware.Service<Outer>()("test/Outer") {}
    const nested = ActionServer.make(
      ManagedRuntime.make(
        Layer.mergeAll(
          Layer.succeed(Inner, (effect, { payload }) => {
            calls.push(`inner ${JSON.stringify(payload)}`);
            return effect;
          }),
          Layer.succeed(Outer, (effect, { rpc }) => {
            calls.push(`outer ${rpc._tag}`);
            return effect;
          }),
        ),
      ),
    );
    const Nested = Rpc.make("Nested", { payload: { n: Schema.Int } })
      .middleware(Inner)
      .middleware(Outer);
    await nested.action(Nested, () => Effect.void)({ n: 1 });
    expect(calls).toEqual(["outer Nested", 'inner {"n":1}']);
  });
});

describe("defects", () => {
  test("are thrown to Next.js, which logs them", async () => {
    const bug = new Error("secret db password");
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    const boom = server.action(DeleteTodo, () => Effect.die(bug));
    await expect(as("alice", () => boom({ id: 1 }))).rejects.toBe(bug);
    // Logging here too would record every defect twice.
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  test("include a layer that fails to build", async () => {
    class Db extends Context.Service<Db, object>()("test/Db") {}
    const broken = ActionServer.make(
      ManagedRuntime.make(Layer.effect(Db, Effect.fail("no connection"))),
    );
    const Ping = Rpc.make("Ping");
    await expect(broken.action(Ping, () => Effect.void)()).rejects.toBe(
      "no connection",
    );
  });
});

describe("navigation", () => {
  const transaction = <A, E, R>(
    log: Array<string>,
    effect: Effect.Effect<A, E, R>,
  ) =>
    Effect.onExit(effect, (exit) =>
      Effect.sync(() =>
        log.push(exit._tag === "Success" ? "COMMIT" : "ROLLBACK"),
      ),
    );

  test("redirectOnSuccess redirects after the transaction commits", async () => {
    const log: Array<string> = [];
    const remove = server.action(DeleteTodo, () =>
      transaction(log, ActionServer.redirectOnSuccess("/done")),
    );
    await expect(as("alice", () => remove({ id: 1 }))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;.*;\/done;/),
    });
    expect(log).toEqual(["COMMIT"]);
  });

  test("redirectOnSuccess does nothing when the handler fails later", async () => {
    const create = server.action(CreateTodo, (payload) =>
      Effect.andThen(
        ActionServer.redirectOnSuccess("/done"),
        createHandler(payload),
      ),
    );
    const wire = await as("alice", () => create({ title: "one too many" }));
    expect(wire).toMatchObject({ error: { _tag: "TodoLimitReached" } });
  });

  test("redirect() and notFound() reach Next.js as they were thrown", async () => {
    const log: Array<string> = [];
    const raw = server.action(DeleteTodo, ({ id }) =>
      transaction(
        log,
        Effect.sync(() => (id === 1 ? redirect("/done") : notFound())),
      ),
    );
    await expect(as("alice", () => raw({ id: 1 }))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;.*;\/done;/),
    });
    await expect(as("alice", () => raw({ id: 2 }))).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
    expect(log).toEqual(["ROLLBACK", "ROLLBACK"]);
  });
});

describe("after", () => {
  test("keeps the caller's services, in a scope that is still open", async () => {
    const events: Array<string> = [];
    const remove = server.action(DeleteTodo, () =>
      ActionServer.after(
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          yield* Effect.acquireRelease(
            Effect.sync(() => events.push("open")),
            () => Effect.sync(() => events.push("close")),
          );
          events.push(`use as ${user.id}`);
        }),
      ),
    );
    await as("alice", () => remove({ id: 1 }));
    expect(events).toEqual([]);
    for (const task of afterTasks) await task();
    expect(events).toEqual(["open", "use as alice", "close"]);
  });

  test("leaves its failures to Next.js", async () => {
    const remove = server.action(DeleteTodo, () =>
      ActionServer.after(Effect.fail("mail server is down")),
    );
    await as("alice", () => remove({ id: 1 }));
    await expect(afterTasks[0]?.()).rejects.toBe("mail server is down");
  });
});

describe("stateAction", () => {
  test("decodes strings into the payload's types", async () => {
    const ids: Array<number> = [];
    const remove = server.stateAction(DeleteTodo, ({ id }) =>
      Effect.sync(() => void ids.push(id)),
    );
    await as("alice", () => remove(null, formData({ id: "42" })));
    expect(ids).toEqual([42]);
  });

  test("works for a contract without a payload", async () => {
    const signOut = server.stateAction(Rpc.make("SignOut"), () => Effect.void);
    expect(await signOut(null, formData({ $ACTION_KEY: "k" }))).toEqual({
      _tag: "Success",
      value: undefined,
    });
  });

  test("ignores the previous state, which the client controls", async () => {
    const forged = { _tag: "Success", value: { id: 1 } };
    const call = createTodoForm as (
      prev: unknown,
      form: unknown,
    ) => ReturnType<typeof createTodoForm>;
    const wire = await as("alice", () => call(forged, "not a form"));
    expect(wire).toMatchObject({ error: { _tag: "InvalidInput" }, values: {} });
  });
});

describe("formAction", () => {
  const Remove = Rpc.make("Remove", { payload: { id: Schema.Int } });

  test("takes only the form, and answers nothing", async () => {
    const ids: Array<number> = [];
    const remove = server.formAction(Remove, ({ id }) =>
      Effect.sync(() => void ids.push(id)),
    );
    expect(await remove(formData({ id: "42" }))).toBeUndefined();
    expect(ids).toEqual([42]);
  });

  test("redirects", async () => {
    const remove = server.formAction(Remove, () =>
      ActionServer.redirectOnSuccess("/done"),
    );
    await expect(remove(formData({ id: "1" }))).rejects.toMatchObject({
      digest: expect.stringContaining("/done"),
    });
  });

  test("throws for invalid input, without running the handler", async () => {
    let ran = false;
    const remove = server.formAction(Remove, () =>
      Effect.sync(() => void (ran = true)),
    );
    await expect(remove(formData({ id: "x" }))).rejects.toThrow(
      /does not match the contract "Remove".*"id"/,
    );
    expect(ran).toBe(false);
  });
});

// What the README says about messages and text.
test("stateAction reports the contract's own messages, by field", async () => {
  const Join = Rpc.make("Join", {
    payload: {
      title: Schema.Trim.check(
        Schema.isMinLength(3, { message: "At least 3 characters" }),
      ),
      format: Schema.Literals(["online", "onsite"]).pipe(
        Schema.annotateKey({ messageMissingKey: "Choose a format" }),
      ),
      topics: Schema.Array(Schema.Literals(["effect", "react"])),
    },
    success: Schema.String,
  });
  const join = server.stateAction(Join, ({ title }) => Effect.succeed(title));
  const invalid = await join(
    null,
    formData({ title: "  ab  ", "topics[0]": "effect", "topics[1]": "vue" }),
  );
  if (invalid._tag !== "Failure") throw new Error("expected a failure");
  expect(fieldErrors(invalid.error)).toEqual({
    title: ["At least 3 characters"],
    format: ["Choose a format"],
    "topics.1": [expect.any(String)],
  });
  const valid = await join(
    null,
    formData({ title: "  abc  ", format: "online", "topics[]": "react" }),
  );
  expect(valid).toEqual({ _tag: "Success", value: "abc" });
});

describe("stateAction with restore", () => {
  const SignUp = Rpc.make("SignUp", {
    payload: {
      name: Schema.String.check(Schema.isMinLength(3)),
      password: Schema.String.check(Schema.isMinLength(8)),
      topics: Schema.Array(Schema.String).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed([])),
      ),
    },
    error: Schema.Struct({ _tag: Schema.tag("NameTaken") }),
  });
  const signUp = server.stateAction(
    SignUp,
    ({ name }) =>
      name === "taken"
        ? Effect.fail({ _tag: "NameTaken" as const })
        : Effect.void,
    { restore: ["name", "topics[]"] },
  );
  const form = (name: string, password: string, topics: Array<string>) => {
    const data = formData({ name, password });
    for (const topic of topics) data.append("topics[]", topic);
    return data;
  };

  test("returns the named inputs, and not the password", async () => {
    const wire = await signUp(null, form("x", "hunter2", ["a"]));
    expect(wire).toMatchObject({ error: { _tag: "InvalidInput" } });
    expect(wire).toHaveProperty("values", { name: "x", "topics[]": ["a"] });
    expect(JSON.stringify(wire)).not.toContain("hunter2");
  });

  test("does so for the contract's errors too", async () => {
    const wire = await signUp(null, form("taken", "long enough", []));
    expect(wire).toEqual({
      _tag: "Failure",
      error: { _tag: "NameTaken" },
      values: { name: "taken", "topics[]": [] },
    });
  });

  test("a success has no values", async () => {
    const wire = await signUp(null, form("alice", "long enough", []));
    expect(wire).toEqual({ _tag: "Success", value: undefined });
  });

  test("files and missing inputs are left out", async () => {
    const data = new FormData();
    data.append("name", new File(["x"], "x.txt"));
    const wire = await signUp(null, data);
    expect(wire).toHaveProperty("values", { "topics[]": [] });
  });

  // The types read a name on their own. Effect has to read it the same way.
  test("Effect reads the names that the types accept", async () => {
    const inputs = {
      "address[city]": "Tokyo",
      "range[0]": "1",
      "range[1]": "2",
      "items[0][name]": "pen",
      "items[0][tags][]": "blue",
      "items[1][name]": "ink",
      "extra[note]": "hi",
      "labels[]": "new",
    } as const;
    const names = Object.keys(inputs) as Array<keyof typeof inputs>;
    const payloads: Array<unknown> = [];
    const order = server.stateAction(
      Rpc.make("Order", {
        payload: {
          address: Schema.Struct({ city: Schema.String }),
          range: Schema.Tuple([Schema.Int, Schema.Int]),
          items: Schema.Array(
            Schema.Struct({
              name: Schema.String,
              tags: Schema.Array(Schema.String).pipe(
                Schema.withDecodingDefaultKey(Effect.succeed([])),
              ),
            }),
          ),
          extra: Schema.Record(Schema.String, Schema.String),
          labels: Schema.ReadonlySet(Schema.String),
        },
        error: Schema.Struct({ _tag: Schema.tag("SoldOut") }),
      }),
      (payload) => {
        payloads.push(payload);
        return Effect.fail({ _tag: "SoldOut" as const });
      },
      { restore: names },
    );

    const wire = await order(null, formData(inputs));
    expect(payloads).toEqual([
      {
        address: { city: "Tokyo" },
        range: [1, 2],
        items: [
          { name: "pen", tags: ["blue"] },
          { name: "ink", tags: [] },
        ],
        extra: { note: "hi" },
        labels: new Set(["new"]),
      },
    ]);
    expect(wire).toHaveProperty("values", {
      ...inputs,
      "items[0][tags][]": ["blue"],
      "labels[]": ["new"],
    });
  });

  test("a Redacted input reaches the handler wrapped, and is not sent back", async () => {
    const passwords: Array<Redacted.Redacted> = [];
    const signIn = server.stateAction(
      Rpc.make("SignIn", {
        payload: {
          name: Schema.String,
          password: Schema.RedactedFromValue(
            Schema.String.check(Schema.isMinLength(8)),
          ),
        },
        error: Schema.Struct({ _tag: Schema.tag("Refused") }),
      }),
      ({ password }) => {
        passwords.push(password);
        return Effect.fail({ _tag: "Refused" as const });
      },
      { restore: ["name"] },
    );

    const refused = await signIn(null, form("alice", "long enough", []));
    expect(refused).toEqual({
      _tag: "Failure",
      error: { _tag: "Refused" },
      values: { name: "alice" },
    });
    expect(passwords.map(Redacted.value)).toEqual(["long enough"]);

    // The messages about invalid input do not repeat it either.
    const invalid = await signIn(null, form("alice", "hunter2", []));
    expect(invalid).toMatchObject({ error: { _tag: "InvalidInput" } });
    expect(JSON.stringify(invalid)).not.toContain("hunter2");
  });
});

describe("make with a layer", () => {
  /** A connection that logs its life, and refuses work once closed. */
  class Connection extends Context.Service<
    Connection,
    { readonly query: (sql: string) => Effect.Effect<void> }
  >()("test/Connection") {}
  const setup = () => {
    const log: Array<string> = [];
    let opened = 0;
    const layer = Layer.effect(
      Connection,
      Effect.gen(function* () {
        const id = ++opened;
        let open = true;
        log.push(`open ${id}`);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            open = false;
            log.push(`close ${id}`);
          }),
        );
        return {
          query: (sql) =>
            Effect.sync(() => log.push(open ? `${sql} ${id}` : `LOST ${sql}`)),
        };
      }),
    );
    return { log, server: ActionServer.make(layer) };
  };
  const Ping = Rpc.make("Ping");
  const query = (sql: string) => Connection.use((db) => db.query(sql));

  test("builds the services for each action, and releases them", async () => {
    const { log, server } = setup();
    const ping = server.action(Ping, () => query("select"));
    await ping();
    await ping();
    expect(log).toEqual([
      "open 1",
      "select 1",
      "close 1",
      "open 2",
      "select 2",
      "close 2",
    ]);
  });

  test("releases them after a defect too", async () => {
    const { log, server } = setup();
    const boom = server.action(Ping, () => Effect.die("bug"));
    await expect(boom()).rejects.toBe("bug");
    expect(log).toEqual(["open 1", "close 1"]);
  });

  test("keeps them open for after(), even a nested or failing one", async () => {
    const { log, server } = setup();
    const ping = server.action(Ping, () =>
      ActionServer.after(
        Effect.gen(function* () {
          yield* query("outer");
          yield* ActionServer.after(
            Effect.andThen(query("inner"), Effect.fail("no")),
          );
        }),
      ),
    );
    await ping();
    expect(log).toEqual(["open 1"]);
    await afterTasks[0]?.();
    expect(log).toEqual(["open 1", "outer 1"]);
    await expect(afterTasks[1]?.()).rejects.toBe("no");
    expect(log).toEqual(["open 1", "outer 1", "inner 1", "close 1"]);
  });

  test("a layer that fails to build is a defect", async () => {
    const broken = ActionServer.make(
      Layer.effect(Connection, Effect.fail("no connection")),
    );
    await expect(broken.action(Ping, () => Effect.void)()).rejects.toBe(
      "no connection",
    );
  });
});

// Effect v3 had releases that lost AsyncLocalStorage under concurrency. Next.js
// keeps the request in one, so mixing them up would leak data between users.
test("500 concurrent requests keep their own request context", async () => {
  const wrong = new Map<string, number>();
  const check = (id: number, where: string) =>
    Effect.gen(function* () {
      const user = yield* CurrentUser;
      const expected = String(id);
      if (user.id !== expected || request.getStore()?.user !== expected) {
        wrong.set(where, (wrong.get(where) ?? 0) + 1);
      }
    });
  // Shared by every request, so one request's fiber resumes another's.
  const lock = Semaphore.makeUnsafe(1);

  const visit = server.action(
    DeleteTodo,
    Effect.fnUntraced(function* ({ id }) {
      yield* check(id, "start");
      for (let i = 0; i < 20; i++) yield* Effect.yieldNow;
      yield* check(id, "after yieldNow");
      yield* Effect.sleep(Math.random() * 5);
      yield* check(id, "after sleep");
      for (let i = 0; i < 5000; i++) yield* Effect.void;
      yield* check(id, "after a scheduler yield");
      yield* Effect.all(
        [0, 1, 2].map(() =>
          Effect.andThen(Effect.yieldNow, check(id, "in a child fiber")),
        ),
        { concurrency: "unbounded" },
      );
      yield* lock.withPermits(1)(
        Effect.andThen(Effect.yieldNow, check(id, "holding a semaphore")),
      );
      yield* check(id, "after a semaphore");
      yield* Effect.promise(() => new Promise((done) => setTimeout(done, 1)));
      yield* check(id, "after a promise");
    }),
  );
  const wires = await Promise.all(
    Array.from({ length: 500 }, (_, id) => as(String(id), () => visit({ id }))),
  );
  expect(wires.every((wire) => wire._tag === "Success")).toBe(true);
  expect(Object.fromEntries(wrong)).toEqual({});
});

// The first requests all wait for the layers. Whoever builds them must not lend
// its request to the others.
test("requests that wait for the layers keep their own request context", async () => {
  class Slow extends Context.Service<Slow, object>()("test/Slow") {}
  const cold = ActionServer.make(
    ManagedRuntime.make(Layer.effect(Slow, Effect.as(Effect.sleep(20), {}))),
  );
  const whoami = cold.action(
    Rpc.make("WhoAmI", { success: Schema.UndefinedOr(Schema.String) }),
    () => Effect.sync(() => request.getStore()?.user),
  );
  const users = Array.from({ length: 20 }, (_, id) => String(id));
  const wires = await Promise.all(users.map((user) => as(user, whoami)));
  expect(wires).toEqual(users.map((value) => ({ _tag: "Success", value })));
});
