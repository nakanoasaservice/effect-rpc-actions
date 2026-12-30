// Contracts live outside "use server" files, which can only export async
// functions. Both the server and the Effect client import this file.
import { Schema } from "effect";
import { Rpc } from "effect/rpc";
import { Auth } from "../lib/auth.ts";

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
}).middleware(Auth);

export const DeleteTodo = Rpc.make("DeleteTodo", {
  payload: { id: Schema.Int },
}).middleware(Auth);
