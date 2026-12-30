// Contracts live outside "use server" files, which can only export async
// functions. Both the server and the Effect client import this file.
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcMiddleware } from "effect/rpc";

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
>()("app/CurrentUser") {}

export class Auth extends RpcMiddleware.Service<
  Auth,
  { provides: CurrentUser }
>()("app/Auth", { error: Unauthorized }) {}

export const CreateTodo = Rpc.make("CreateTodo", {
  payload: { title: Schema.String.check(Schema.isMinLength(3)) },
  success: Todo,
  error: TodoLimitReached,
}).middleware(Auth);

export const DeleteTodo = Rpc.make("DeleteTodo", {
  payload: { id: Schema.Int },
}).middleware(Auth);

export const SignUp = Rpc.make("SignUp", {
  payload: {
    name: Schema.String.check(
      Schema.isMinLength(3, { message: "At least 3 characters" }),
    ),
    password: Schema.String.check(
      Schema.isMinLength(8, { message: "At least 8 characters" }),
    ),
    plan: Schema.Literals(["free", "pro"]),
    // An unchecked checkbox sends nothing, so these two need a default.
    topics: Schema.Array(Schema.String).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed([])),
    ),
    newsletter: Schema.Boolean.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(false)),
    ),
  },
  success: Schema.String,
});

export const RenameTodo = Rpc.make("RenameTodo", {
  payload: {
    id: Schema.Int,
    title: Schema.String.check(Schema.isMinLength(3)),
  },
  success: Schema.String,
});
