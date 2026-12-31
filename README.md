# effect-rpc-actions

Serve [`effect/rpc`](https://effect.website) contracts as Next.js Server Actions.

Write a contract and a handler with Effect. Call it from a Client Component as an ordinary Server Action, with typed results and typed errors, and **without sending Effect to the browser**.

```tsx
const result = await createTodo({ title });
if (result._tag === "Success") return show(result.value.title);
switch (result.error._tag) {
  case "TodoLimitReached":
    return show(`You can have ${result.error.max} todos`);
  case "Unauthorized":
    return show("Please sign in");
  case "InvalidInput":
    return show(fieldErrors(result.error)["title"]?.[0]);
}
```

- **Every failure is in the type.** The contract's errors, its middleware's errors and invalid input arrive as one union. Bugs do not: Next.js logs them and hides their message from the client, as it does for any action.
- **Only what the contract declares is sent.** A handler can return a whole database row, and the other columns stay on the server. A result with a `Redacted` value [does not compile](#secrets).
- **About 1 KB on the page.** The client reads plain values, so there is nothing to decode.
- **Only the boundary.** Services, middleware, validation and errors are Effect's own. The same contract and handler also run in a test, or over HTTP.

## Install

```sh
npm install @nakanoaas/effect-rpc-actions effect
```

It needs Next.js 16.1 or a later 16.x with the App Router, React 19, and Effect 4.2 or a later 4.x. It also runs on [vinext](https://vinext.dev), [on Node.js and on Cloudflare Workers](#vinext-and-cloudflare-workers).

## AI coding agents

The package includes this README, so an agent can read the documentation of the installed version. Paste this prompt into your agent:

```text
Add this section to AGENTS.md at the root of this project, or to CLAUDE.md if the project uses that instead:

## Server Actions

Write Next.js Server Actions with `@nakanoaas/effect-rpc-actions`. Before you write or change one, read `node_modules/@nakanoaas/effect-rpc-actions/README.md`. It matches the installed version, so follow it over what you remember. The contracts and handlers are Effect 4 code, which differs from Effect 3: read `node_modules/effect/AGENTS.md` too.
```

## Quick start

The library does not care where files go. The paths below are examples, so follow the structure of your project.

**1. Write the contract.** Keep it out of `"use server"` files, which can only export async functions.

```ts
// app/todos/contracts.ts
import { Schema } from "effect";
import { Rpc } from "effect/rpc";

export class Todo extends Schema.Class<Todo>("Todo")({
  id: Schema.Int,
  title: Schema.String,
  createdAt: Schema.Date,
}) {}

export class TodoLimitReached extends Schema.TaggedError<TodoLimitReached>()(
  "TodoLimitReached",
  { max: Schema.Int },
) {}

export const CreateTodo = Rpc.make("CreateTodo", {
  payload: { title: Schema.String.check(Schema.isMinLength(3)) },
  success: Todo,
  error: TodoLimitReached,
});
```

Leave out `payload`, `success` or `error` when there is none. Combine several errors with `Schema.Union([TodoLimitReached, TodoNotFound])`.

**2. Make a runtime** with the services your handlers use. Combine several with `Layer.mergeAll`. One runtime can serve every action of the app. Each further one opens its own connections.

```ts
// lib/runtime.ts
import * as ActionServer from "@nakanoaas/effect-rpc-actions/server";
import { ManagedRuntime } from "effect";
import { TodoRepo } from "../app/todos/todo-repo";

export const runtime = ManagedRuntime.make(TodoRepo.layer);

// `next dev` evaluates this module again after an edit. Closing the previous
// runtime releases what its layers hold, such as database connections.
if (process.env.NODE_ENV === "development") {
  const previous = globalThis as { __runtime?: typeof runtime };
  void previous.__runtime?.dispose();
  previous.__runtime = runtime;
}

export const server = ActionServer.make(runtime);
```

<details>
<summary>If you use webpack instead of Turbopack</summary>

webpack evaluates this module once for pages and once for actions, so each would close the other's runtime. Share one instead, and restart `next dev` after editing a layer:

```ts
const shared = globalThis as { __runtime?: ReturnType<typeof makeRuntime> };
const makeRuntime = () => ManagedRuntime.make(TodoRepo.layer);

export const runtime = (shared.__runtime ??= makeRuntime());
```

</details>

**3. Serve the contract.**

```ts
// app/todos/actions.ts
"use server";

import { Effect } from "effect";
import { server } from "../../lib/runtime";
import { CreateTodo } from "./contracts";
import { TodoRepo } from "./todo-repo";

export const createTodo = server.action(
  CreateTodo,
  Effect.fn(function* ({ title }) {
    const repo = yield* TodoRepo;
    return yield* repo.create(title);
  }),
);
```

It does not compile when the handler uses a service the runtime lacks, fails with an error the contract does not declare, or returns something React cannot serialize. Nor does it when the result would [reveal a secret](#secrets).

**4. Call it.** The types come from `createTodo`.

```tsx
// app/todos/new-todo.tsx
"use client";

import { fieldErrors } from "@nakanoaas/effect-rpc-actions/client";
import { useState, useTransition } from "react";
import { createTodo } from "./actions";

export function NewTodo() {
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  const add = () =>
    startTransition(async () => {
      const result = await createTodo({ title: "Buy milk" });
      if (result._tag === "Success") {
        return setMessage(`Added ${result.value.title}`);
      }
      switch (result.error._tag) {
        case "TodoLimitReached":
          return setMessage(`You can have ${result.error.max} todos`);
        case "InvalidInput":
          return setMessage(fieldErrors(result.error)["title"]?.[0] ?? "");
      }
    });

  return (
    <button onClick={add} disabled={pending}>
      Add {message}
    </button>
  );
}
```

The values are the schemas' `Encoded` types. React carries `Date`, `Map`, `Set` and `bigint` as they are, so `createdAt` above is a `Date`. For an optional value choose a schema with a plain encoding, such as `Schema.OptionFromNullOr`.

Import only types from `contracts.ts` in a Client Component, unless it uses the [Effect client](#effect-client). Anything else brings Effect to the browser. Values that both sides need, such as the options of a `<select>`, go in a file that does not import `effect`.

### When there is no answer

The promise rejects when the action cannot answer: the network is down, the page is older than the deployment, or the handler has a bug. Catch it to say so:

```tsx
import {
  unstable_isUnrecognizedActionError,
  unstable_rethrow,
} from "next/navigation";

startTransition(async () => {
  try {
    const result = await createTodo({ title });
    // …
  } catch (error) {
    unstable_rethrow(error); // Next.js redirects by throwing.
    setMessage(
      unstable_isUnrecognizedActionError(error)
        ? "This page is out of date. Please reload it."
        : "Something went wrong. Please try again.",
    );
  }
});
```

Without a `catch`, and for a form, the nearest `error.tsx` is shown. A form that was sent without JavaScript gets the framework's plain "Internal Server Error" page instead.

## Reading data

Actions are for changes. A page reads through the same services:

```tsx
// app/todos/page.tsx
import { connection } from "next/server";

export default async function Page() {
  await connection(); // Otherwise Next.js may read once, at build time.
  const todos = await runtime.runPromise(TodoRepo.use((repo) => repo.list));
  // …
}
```

If you gave `make` a layer, run it with `Effect.runPromise` and `Effect.provide(TodoRepo.layer)` instead.

A page does not notice a change by itself. Call `revalidatePath` in the handler, before a redirect too: `yield* Effect.sync(() => revalidatePath("/todos"))`.

## Forms

Three functions serve a contract. Choose by where the action goes:

| Function      | Goes into                                | When                             |
| ------------- | ---------------------------------------- | -------------------------------- |
| `stateAction` | `useActionState`                         | The form shows errors or results |
| `formAction`  | `<form action>` or `<button formAction>` | There is nothing to show         |
| `action`      | Your own code, such as an event handler  | There is no form                 |

Both kinds of form also work before JavaScript loads, or without it. Most forms can fail, so most need `stateAction`:

```ts
// app/sign-up/actions.ts
export const signUp = server.stateAction(SignUp, handler, {
  restore: ["name", "plan", "topics[]"],
});
```

```tsx
// app/sign-up/form.tsx
"use client";

import { fieldErrors } from "@nakanoaas/effect-rpc-actions/client";
import { useActionState } from "react";
import { signUp } from "./actions";

const topics = ["effect", "nextjs", "react"];

export function SignUpForm() {
  const [state, action, pending] = useActionState(signUp, null);
  const failure = state?._tag === "Failure" ? state : undefined;
  const values = failure?.values;
  const errors =
    failure?.error._tag === "InvalidInput" ? fieldErrors(failure.error) : {};

  return (
    <form action={action}>
      <input name="name" defaultValue={values?.name} />
      <p>{errors["name"]?.[0]}</p>

      <input name="password" type="password" />
      <p>{errors["password"]?.[0]}</p>

      {/* The key is needed for <select> only. See below. */}
      <select key={values?.plan} name="plan" defaultValue={values?.plan}>
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>

      {topics.map((topic) => (
        <label key={topic}>
          <input
            type="checkbox"
            name="topics[]"
            value={topic}
            defaultChecked={values?.["topics[]"]?.includes(topic) ?? false}
          />
          {topic}
        </label>
      ))}

      <button disabled={pending}>Sign up</button>
    </form>
  );
}
```

A button in each row of a list can be a small form too. Make the row a component with its own `useActionState`.

### Forms without a result

`formAction` suits a form that has nothing to show, such as a sign-out button. The form can be in a Server Component:

```ts
// app/sign-out/actions.ts
export const signOut = server.formAction(SignOut, () =>
  Effect.andThen(endSession, redirectOnSuccess("/")),
);
```

```tsx
<form action={signOut}>
  <button>Sign out</button>
</form>
```

The result is dropped, so a contract with an `error` or a `success` does not compile here, nor does one whose middleware has an error. Use `stateAction` for those. Input that does not match the contract throws, so [the visitor sees an error page](#when-there-is-no-answer).

### Keeping what the user typed

React clears a form after every action. The `restore` option of `stateAction` names the inputs whose text a failure sends back in `values`. Nothing else is sent, so a password stays out unless you name it.

Each name in `restore` must be the `name` of the input, letter for letter. The compiler checks it against the contract: `address[ctiy]` does not compile, nor does `topics` for a list, which needs `topics[]`. An input that becomes a `Redacted` value [is refused too](#secrets).

`values` has the same names. One that ends in `[]` holds a list. The others hold text, so a checked box is `values?.done === "true"`. In a form that edits something, fall back to what is saved: `defaultValue={values?.title ?? todo.title}`.

React resets a `<select>` to the default it had when it was first rendered. Give it a `key`, as above, or it silently goes back to its first value.

### Input names

A form sends text. The contract's payload schema turns it into numbers, booleans, dates and so on.

| Payload                                           | Input                           |
| ------------------------------------------------- | ------------------------------- |
| `title: Schema.String`                            | `name="title"`                  |
| `address: Schema.Struct({ city: … })`             | `name="address[city]"`          |
| `topics: Schema.Array(Schema.String)`             | `name="topics[]"` on each input |
| `items: Schema.Array(Schema.Struct({ name: … }))` | `name="items[0][name]"`         |
| `done: Schema.Boolean`                            | `name="done" value="true"`      |

Use brackets, not dots. Effect also reads `address.city`, but `restore` does not take it.

Text arrives as it was typed, and an empty field as `""`. `Schema.Trim` removes the spaces around it. (`Schema.Trimmed` only refuses them.)

Two things to know about checkboxes and multiple selections:

- Write `topics[]`, not `topics`. With `topics`, choosing a single one sends text, not a list, and `Schema.Array` refuses it.
- An unchecked box sends nothing at all, so the field needs a default. A checkbox also needs `value="true"`, because it sends `"on"` otherwise.

```ts
payload: {
  topics: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  done: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
}
```

### Messages

The default messages are technical, such as "Expected a value with a length of at least 3". Write your own in the contract, and `fieldErrors` returns them:

```ts
payload: {
  title: Schema.Trim.check(
    Schema.isMinLength(3, { message: "At least 3 characters" }),
  ),
  // A group of radio buttons sends nothing when none is chosen.
  format: Schema.Literals(["online", "onsite"]).pipe(
    Schema.annotateKey({ messageMissingKey: "Choose a format" }),
  ),
}
```

The keys of `fieldErrors` are paths: `"address.city"` for a nested field, `"topics.0"` for an item of a list.

### Values the user does not type

Send an ID, or anything else the form knows already, in a hidden input. The contract gives it its type, like any other field, and it works without JavaScript.

```tsx
<form action={action}>
  <input type="hidden" name="id" value={todo.id} />
  <input name="title" defaultValue={todo.title} />
  <button>Rename</button>
</form>
```

Anyone can edit a hidden input, so check in the handler that the user may change that record.

`action.bind(null, todo.id)` does not compile. Everything an action takes is in its contract, and a bound argument is not.

## Authentication

Use `RpcMiddleware`. It runs before the handler, and can provide a service to it or refuse the call.

```ts
// lib/auth.ts
import { Context, Schema } from "effect";
import { RpcMiddleware } from "effect/rpc";

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
) {}

export class CurrentUser extends Context.Service<
  CurrentUser,
  { readonly id: string }
>()("app/CurrentUser") {}

export class Auth extends RpcMiddleware.Service<
  Auth,
  { provides: CurrentUser }
>()("app/Auth", { error: Unauthorized }) {}
```

```ts
// app/todos/contracts.ts
export const CreateTodo = Rpc.make("CreateTodo", {/* … */}).middleware(Auth);
```

```ts
// lib/runtime.ts
const AuthLive = Layer.effect(
  Auth,
  Effect.map(Sessions, (sessions) =>
    Effect.fnUntraced(function* (effect) {
      const jar = yield* Effect.promise(() => cookies());
      const user = yield* sessions.find(jar.get("session")?.value);
      if (user === undefined) return yield* new Unauthorized();
      return yield* Effect.provideService(effect, CurrentUser, user);
    }),
  ),
);

const AppLive = Layer.mergeAll(
  TodoRepo.layer,
  AuthLive.pipe(Layer.provide(Sessions.layer)),
);

export const runtime = ManagedRuntime.make(AppLive);
```

Handlers of `CreateTodo` can now use `yield* CurrentUser`, and callers have an `Unauthorized` case to handle.

The middleware's error wins over invalid input, so a caller who is not signed in learns nothing about the schema. In that case the middleware's `payload` is `undefined`.

`cookies()` is the one from `next/headers`. It works in handlers too, also to set a cookie. For other headers, such as an IP address, the middleware has a second argument: `(effect, { headers }) => …`. Cookies in there are still encoded.

Check in the action even if the page checks too, since anyone can call an action. And do not redirect visitors away from a page with a form because they are signed out: without JavaScript, the page renders again after the action, and the redirect discards what they typed. Show a link to sign in instead.

## Secrets

An action sends only the fields that its contract declares. If a handler returns a user with a `passwordHash` that the `success` schema does not have, the browser does not get it.

That leaves the secrets that a contract declares by mistake. Keep API keys and the like in Effect's `Redacted`, and the compiler finds them. A contract does not compile here when its `success` or `error`, or an error of its middleware, holds a `Redacted` value:

```ts
export const GetSetting = Rpc.make("GetSetting", {
  success: Schema.Struct({
    model: Schema.String,
    apiKey: Schema.RedactedFromValue(Schema.String), // Refused
  }),
});
```

Encoding unwraps the value, so the browser would get plain text. Most pages only need to know that there is a key: send `hasApiKey: Schema.Boolean`.

Some secrets are for the browser, such as a new API key that is shown once. Declare the plain schema, and unwrap the value in the handler, where a reviewer can see it:

```ts
export const CreateKey = Rpc.make("CreateKey", {
  success: Schema.Struct({ apiKey: Schema.String }),
});

export const createKey = server.action(
  CreateKey,
  Effect.fn(function* () {
    const keys = yield* ApiKeys;
    const key = yield* keys.create;
    return { apiKey: Redacted.value(key) };
  }),
);
```

A payload may hold `Redacted` values. The handler then gets a password already wrapped, which keeps it out of logs. And `restore` cannot name that input, so a failure does not send the password back:

```ts
export const SignIn = Rpc.make("SignIn", {
  payload: {
    email: Schema.String,
    password: Schema.RedactedFromValue(Schema.String),
  },
});

export const signIn = server.stateAction(SignIn, handler, {
  restore: ["email", "password"], // Refused
});
```

To keep such an input anyway, declare the plain schema and wrap the value in the handler with `Redacted.make(...)`.

Two things are still up to you. A secret that you put in a `Schema.String` is sent like any other text, and a `Schema.Unknown` or `Schema.Any` sends everything inside it.

The check for `Redacted` is only for actions: the same contract can still be served over HTTP, between two servers for example.

## Redirects and work after the response

```ts
import { after, redirectOnSuccess } from "@nakanoaas/effect-rpc-actions/server";

export const deleteTodo = server.action(
  DeleteTodo,
  Effect.fn(function* ({ id }) {
    const repo = yield* TodoRepo;
    yield* repo.remove(id);
    yield* after(repo.reindex);
    yield* Effect.sync(() => revalidatePath("/todos"));
    yield* redirectOnSuccess("/todos");
  }),
);
```

`redirectOnSuccess` redirects once the handler has succeeded. Next.js's own `redirect()` works too, but it throws. **Inside a transaction, that rolls the transaction back.**

`after` runs an effect once the response has been sent, with the same services.

Call other Next.js functions with `Effect.sync`, as with `revalidatePath` above, or with `Effect.promise` if they are async.

## Effect client

Use this when the page needs more: decoded values such as class instances, validation before sending, or actions that compose with other effects.

```ts
import * as ActionClient from "@nakanoaas/effect-rpc-actions/client/effect";

const create = ActionClient.make(CreateTodo, createTodo);
// (payload) => Effect<Todo, TodoLimitReached | InvalidInput | ActionUnavailable>

const createAtom = Atom.fn(create);
```

`ActionUnavailable` means the action gave no answer. Its `reason` is `"network"`, or `"stale-deployment"` when the page is older than the server and needs a reload.

With `useActionState`, decode the state with `ActionClient.decode(CreateTodo, state)`.

This sends Effect to the browser, about 110 KB in all with `@effect/atom-react` (gzip).

## The same contract elsewhere

A handler that uses no Next.js features is not tied to Server Actions. Pass it to `RpcGroup.toLayer`, then test it with `RpcTest`, or serve it over HTTP with `RpcServer.layerHttp`.

## vinext and Cloudflare Workers

[vinext](https://vinext.dev) runs Next.js applications on Vite. Everything on this page works there too, and the `next` package does not need to be installed.

**On Cloudflare Workers, give `make` a layer, not a runtime:**

```ts
// lib/runtime.ts
export const server = ActionServer.make(TodoRepo.layer);
```

The layer is then built for each action, and released once the action and its `after` effects are done.

Bindings such as D1 come from `cloudflare:workers`, and fit in a layer:

```ts
// app/todos/todo-repo.ts
import { env } from "cloudflare:workers";
import { Context, Effect, Layer } from "effect";

interface TodoRow {
  readonly id: number;
  readonly title: string;
}

export class TodoRepo extends Context.Service<
  TodoRepo,
  { readonly list: Effect.Effect<ReadonlyArray<TodoRow>> }
>()("app/TodoRepo") {
  static readonly layer = Layer.succeed(TodoRepo, {
    list: Effect.promise(async () => {
      const todos = env.DB.prepare("SELECT id, title FROM todos");
      return (await todos.all<TodoRow>()).results;
    }),
  });
}
```

How to declare a binding, and the rest of the setup, is in vinext's own documentation: `node_modules/vinext/README.md`.

A `ManagedRuntime` builds its layers once and shares them between requests. On Workers that fails in ways you will not see on your machine:

- A request cannot use a connection that another request opened, or wait for a lock that another one holds.
- If the visitor whose request builds the layers leaves before they are ready, later requests to the same instance fail as well.

Sharing is safe when the layers build without waiting for anything and hold no connection or lock, such as a wrapper around a D1 or KV binding.

A layer works on any platform. It suits services that are cheap to build. For a connection pool on a Node.js server, use a runtime.

In `vite dev`, the very first submit without JavaScript can fail with "Server Action payload parsing error", because Vite discovers a dependency at that moment and reloads. Name it in `vite.config.ts` to prevent that:

```ts
export default defineConfig({
  environments: {
    rsc: {
      optimizeDeps: { include: ["@nakanoaas/effect-rpc-actions/server"] },
    },
  },
  plugins: [vinext()],
});
```

## Limits

- **`effect/rpc` is marked unstable.** A minor release of Effect may change it. This library reads it in a single file, to keep up quickly.
- **Actions run one at a time.** Next.js sends the actions of a page in sequence, so `Promise.all` does not run them in parallel. Serve the contract over HTTP for that, and for streaming: `stream: true` does not compile here.
- **The Effect client is heavy**, as measured above. The light client is the default for that reason.
- **Middleware with `requiredForClient: true`** does not compile. Actions have no client side for it to run on.
- **On Cloudflare Workers, a `ManagedRuntime` is not safe to share** unless its layers are trivial. [Use a layer](#vinext-and-cloudflare-workers). This was tested with vinext, not with OpenNext.

## License

MIT
