"use server";

import { after, redirectOnSuccess } from "@nakanoaas/effect-rpc-actions/server";
import { Effect } from "effect";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CurrentUser } from "../lib/auth.ts";
import { server } from "../lib/runtime.ts";
import { CreateTodo, DeleteTodo } from "./contracts.ts";
import { log, TodoRepo } from "./todo-repo.ts";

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

export const createTodoForm = server.stateAction(
  CreateTodo,
  Effect.fn(function* ({ title }) {
    return yield* (yield* TodoRepo).create(title);
  }),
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
