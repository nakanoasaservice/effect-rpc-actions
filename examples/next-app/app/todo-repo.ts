import { Context, Effect, Layer } from "effect";
import { Todo, TodoLimitReached } from "./contracts.ts";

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
