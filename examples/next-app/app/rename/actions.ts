"use server";

import { Effect } from "effect";
import { server } from "../../lib/runtime.ts";
import { RenameTodo } from "./contracts.ts";

// The form sends `id` in a hidden input, which anyone can edit. A real handler
// checks that the user may rename this todo.
export const renameTodo = server.stateAction(
  RenameTodo,
  ({ id, title }) => Effect.succeed(`${typeof id}:${id}:${title}`),
  { restore: ["title"] },
);
