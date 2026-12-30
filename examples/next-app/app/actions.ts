"use server";

import { after, redirectOnSuccess } from "@nakanoaas/effect-rpc-actions/server";
import { Effect } from "effect";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  CreateTodo,
  CurrentUser,
  DeleteTodo,
  RenameTodo,
  SignUp,
} from "../lib/contracts.ts";
import { log, server, TodoRepo } from "../lib/runtime.ts";

export const createTodo = server.action(
  CreateTodo,
  Effect.fn(function* ({ title }) {
    const user = yield* CurrentUser;
    const repo = yield* TodoRepo;
    const todo = yield* repo.create(title);
    yield* after(
      Effect.map(repo.count, (count) => log.push(`after:${user.id}:${count}`)),
    );
    yield* Effect.sync(() => revalidatePath("/"));
    return todo;
  }),
);

export const createTodoForm = server.formAction(
  CreateTodo,
  Effect.fn(function* ({ title }) {
    return yield* (yield* TodoRepo).create(title);
  }),
);

export const signUp = server.formAction(
  SignUp,
  ({ name, plan, topics, newsletter }) =>
    Effect.succeed([name, plan, topics.join("+"), newsletter].join()),
  // Sent back when the form has a problem. The password is not.
  { restore: ["name", "plan", "topics[]", "newsletter"] },
);

// The form sends `id` in a hidden input, which anyone can edit. A real handler
// checks that the user may rename this todo.
export const renameTodo = server.formAction(
  RenameTodo,
  ({ id, title }) => Effect.succeed(`${typeof id}:${id}:${title}`),
  { restore: ["title"] },
);

export const deleteAndRedirect = server.action(DeleteTodo, ({ id }) =>
  TodoRepo.use((repo) =>
    repo.transaction(
      Effect.andThen(repo.remove(id), redirectOnSuccess("/result")),
    ),
  ),
);

// Do not do this in an app: `redirect()` throws, so the transaction rolls back.
export const deleteAndRawRedirect = server.action(DeleteTodo, ({ id }) =>
  TodoRepo.use((repo) =>
    repo.transaction(
      Effect.andThen(
        repo.remove(id),
        Effect.sync(() => redirect("/result")),
      ),
    ),
  ),
);

export const boom = server.action(DeleteTodo, () =>
  Effect.die(new Error("secret db password")),
);
