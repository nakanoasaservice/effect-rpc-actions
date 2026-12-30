import * as ActionServer from "@nakanoaas/effect-rpc-actions/server";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import {
  Auth,
  CurrentUser,
  Todo,
  TodoLimitReached,
  Unauthorized,
} from "./contracts.ts";

/** What happened on the server, for the page to show. */
export const log: Array<string> = [];

export class TodoRepo extends Context.Service<
  TodoRepo,
  {
    create(title: string): Effect.Effect<Todo, TodoLimitReached>;
    remove(id: number): Effect.Effect<void>;
    readonly count: Effect.Effect<number>;
    transaction<A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R>;
  }
>()("app/TodoRepo") {
  static readonly layer = Layer.effect(
    TodoRepo,
    Effect.sync(() => {
      const rows = new Map<number, Todo>();
      let nextId = 1;
      return TodoRepo.of({
        create: Effect.fn("TodoRepo.create")(function* (title) {
          if (rows.size >= 3) return yield* new TodoLimitReached({ max: 3 });
          const todo = new Todo({ id: nextId++, title, createdAt: new Date() });
          rows.set(todo.id, todo);
          return todo;
        }),
        remove: (id) => Effect.sync(() => void rows.delete(id)),
        count: Effect.sync(() => rows.size),
        transaction: Effect.onExit((exit) =>
          Effect.sync(() => {
            log.push(exit._tag === "Success" ? "COMMIT" : "ROLLBACK");
          }),
        ),
      });
    }),
  );
}

const AuthLive = Layer.succeed(Auth, (effect, { headers }) => {
  const id = /user=([^;]+)/.exec(headers["cookie"] ?? "")?.[1];
  return id === undefined
    ? Effect.fail(new Unauthorized())
    : Effect.provideService(effect, CurrentUser, { id });
});

const AppLive = Layer.mergeAll(TodoRepo.layer, AuthLive);

export const runtime = ManagedRuntime.make(AppLive);

// `next dev` evaluates this module again after an edit. Closing the previous
// runtime releases what its layers hold, such as database connections.
if (process.env.NODE_ENV === "development") {
  const previous = globalThis as { __runtime?: typeof runtime };
  void previous.__runtime?.dispose();
  previous.__runtime = runtime;
}

export const server = ActionServer.make(runtime);
