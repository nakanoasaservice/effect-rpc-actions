import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect";
import { Rpc, RpcMiddleware } from "effect/rpc";
import * as ActionServer from "../src/server.ts";

export class Todo extends Schema.Class<Todo>("Todo")({
  id: Schema.Int,
  title: Schema.String,
  createdAt: Schema.Date,
}) {}

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
) {}

export class TodoLimitReached extends Schema.TaggedError<TodoLimitReached>()(
  "TodoLimitReached",
  { max: Schema.Int },
) {}

export class CurrentUser extends Context.Service<
  CurrentUser,
  { readonly id: string }
>()("test/CurrentUser") {}

export class Auth extends RpcMiddleware.Service<
  Auth,
  { provides: CurrentUser }
>()("test/Auth", { error: Unauthorized }) {}

export const CreateTodo = Rpc.make("CreateTodo", {
  payload: { title: Schema.String.check(Schema.isMinLength(3)) },
  success: Todo,
  error: TodoLimitReached,
}).middleware(Auth);

export const DeleteTodo = Rpc.make("DeleteTodo", {
  payload: { id: Schema.Int },
}).middleware(Auth);

export class TodoRepo extends Context.Service<
  TodoRepo,
  {
    create(id: number, title: string): Effect.Effect<Todo, TodoLimitReached>;
    remove(userId: string, id: number): Effect.Effect<void>;
  }
>()("test/TodoRepo") {
  static readonly layer: Layer.Layer<TodoRepo> = Layer.succeed(TodoRepo, {
    create: (id, title) =>
      title === "one too many"
        ? Effect.fail(new TodoLimitReached({ max: 3 }))
        : Effect.succeed(new Todo({ id, title, createdAt: new Date(0) })),
    remove: () => Effect.void,
  });
}

/** Signs in whoever the `user` cookie names. */
export const AuthLive: Layer.Layer<Auth> = Layer.succeed(
  Auth,
  (effect, { headers }) => {
    const id = /user=([^;]+)/.exec(headers["cookie"] ?? "")?.[1];
    return id === undefined
      ? Effect.fail(new Unauthorized())
      : Effect.provideService(effect, CurrentUser, { id });
  },
);

export const server: ActionServer.ActionServer<TodoRepo | Auth> =
  ActionServer.make(
    ManagedRuntime.make(Layer.mergeAll(TodoRepo.layer, AuthLive)),
  );
