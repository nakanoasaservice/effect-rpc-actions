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
- **About 1 KB on the page.** The client reads plain values, so there is nothing to decode.
- **Only the boundary.** Services, middleware, validation and errors are Effect's own. The same contract and handler also run in a test, or over HTTP.

## Install

```sh
npm install @nakanoaas/effect-rpc-actions effect
```

It needs Next.js 16.1 or a later 16.x with the App Router, React 19, and Effect 4.2 or a later 4.x. It also runs on [vinext](https://vinext.dev), [on Node.js and on Cloudflare Workers](#vinext-and-cloudflare-workers).

## Quick start

**1. Write the contract.** Keep it out of `"use server"` files, which can only export async functions.

```ts
// lib/contracts.ts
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

**2. Make a runtime** with the services your handlers use.

```ts
// lib/runtime.ts
import * as ActionServer from "@nakanoaas/effect-rpc-actions/server";
import { ManagedRuntime } from "effect";
import { TodoRepo } from "./todo-repo";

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
// app/actions.ts
"use server";

import { Effect } from "effect";
import { CreateTodo } from "../lib/contracts";
import { server } from "../lib/runtime";
import { TodoRepo } from "../lib/todo-repo";

export const createTodo = server.action(
  CreateTodo,
  Effect.fn(function* ({ title }) {
    const repo = yield* TodoRepo;
    return yield* repo.create(title);
  }),
);
```

It does not compile when the handler uses a service the runtime lacks, fails with an error the contract does not declare, or returns something React cannot serialize.

**4. Call it.** The types come from `createTodo`.

```tsx
// app/new-todo.tsx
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

## Forms

`formAction` serves a contract for `useActionState`. The form also works before JavaScript loads, or without it.

```ts
// app/actions.ts
export const signUp = server.formAction(SignUp, handler, {
  restore: ["name", "plan", "topics[]"],
});
```

```tsx
"use client";

import { fieldErrors } from "@nakanoaas/effect-rpc-actions/client";
import { useActionState } from "react";
import { signUp } from "./actions";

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

      <button disabled={pending}>Sign up</button>
    </form>
  );
}
```

### Keeping what the user typed

React clears a form after every action. `restore` names the inputs whose text a failure sends back in `values`. Nothing else is sent, so a password stays out unless you name it. The names are checked against the contract.

React resets a `<select>` to the default it had when it was first rendered. Give it a `key`, as above, or it silently goes back to its first value.

### Input names

A form sends text. The contract's payload schema turns it into numbers, booleans, dates and so on.

| Payload                               | Input                           |
| ------------------------------------- | ------------------------------- |
| `title: Schema.String`                | `name="title"`                  |
| `address: Schema.Struct({ city: … })` | `name="address[city]"`          |
| `topics: Schema.Array(Schema.String)` | `name="topics[]"` on each input |
| `done: Schema.Boolean`                | `name="done" value="true"`      |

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

Use `RpcMiddleware`. It gets the request's headers, and can provide a service to the handler.

```ts
// lib/contracts.ts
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

export const CreateTodo = Rpc.make("CreateTodo", {/* … */}).middleware(Auth);
```

```ts
// lib/runtime.ts
const AuthLive = Layer.effect(
  Auth,
  Effect.map(
    Sessions,
    (sessions) =>
      (effect, { headers }) =>
        Effect.flatMap(sessions.find(headers["cookie"]), (user) =>
          user === undefined
            ? Effect.fail(new Unauthorized())
            : Effect.provideService(effect, CurrentUser, user),
        ),
  ),
);
```

Handlers of `CreateTodo` can now use `yield* CurrentUser`, and callers have an `Unauthorized` case to handle.

The middleware's error wins over invalid input, so a caller who is not signed in learns nothing about the schema. In that case the middleware's `payload` is `undefined`.

## Redirects and work after the response

```ts
import { after, redirectOnSuccess } from "@nakanoaas/effect-rpc-actions/server";

export const deleteTodo = server.action(
  DeleteTodo,
  Effect.fn(function* ({ id }) {
    const repo = yield* TodoRepo;
    yield* repo.remove(id);
    yield* after(repo.reindex);
    yield* redirectOnSuccess("/todos");
  }),
);
```

`redirectOnSuccess` redirects once the handler has succeeded. Next.js's own `redirect()` works too, but it throws. **Inside a transaction, that rolls the transaction back.**

`after` runs an effect once the response has been sent, with the same services.

Call other Next.js functions with `Effect.sync(() => revalidatePath("/"))`.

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

A `ManagedRuntime` builds its layers once and shares them between requests. On Workers that fails in ways you will not see on your machine:

- A request cannot use a connection that another request opened, or wait for a lock that another one holds.
- If the visitor whose request builds the layers leaves before they are ready, later requests to the same instance fail as well.

Sharing is safe when the layers build without waiting for anything and hold no connection or lock, such as a wrapper around a D1 or KV binding.

A layer works on any platform. It suits services that are cheap to build. For a connection pool on a Node.js server, use a runtime.

## Limits

- **`effect/rpc` is marked unstable.** A minor release of Effect may change it. This library reads it in a single file, to keep up quickly.
- **Actions run one at a time.** Next.js sends the actions of a page in sequence, so `Promise.all` does not run them in parallel. Serve the contract over HTTP for that, and for streaming: `stream: true` does not compile here.
- **The Effect client is heavy**, as measured above. The light client is the default for that reason.
- **Middleware with `requiredForClient: true`** does not compile. Actions have no client side for it to run on.
- **On Cloudflare Workers, a `ManagedRuntime` is not safe to share** unless its layers are trivial. [Use a layer](#vinext-and-cloudflare-workers). This was tested with vinext, not with OpenNext.

## License

MIT
