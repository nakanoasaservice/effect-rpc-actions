"use client";

// The light client: no Effect code reaches the browser. The types come from
// `createTodo` itself.
import { fieldErrors } from "@nakanoaas/effect-rpc-actions/client";
import {
  unstable_isUnrecognizedActionError,
  unstable_rethrow,
} from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { createTodo, createTodoForm, deleteAndRedirect } from "../actions.ts";

export function Plain() {
  const [state, formAction, pending] = useActionState(createTodoForm, null);
  const [out, setOut] = useState("");
  const [busy, startTransition] = useTransition();

  const run = (call: () => Promise<string | undefined>) => () =>
    startTransition(async () => {
      try {
        setOut((await call()) ?? "");
      } catch (error) {
        // Next.js redirects by throwing. Anything else means no answer.
        unstable_rethrow(error);
        setOut(
          unstable_isUnrecognizedActionError(error) ? "outdated" : "no answer",
        );
      }
    });

  const create = (title: string) =>
    run(async () => {
      const result = await createTodo({ title });
      if (result._tag === "Success") {
        const { title, createdAt } = result.value;
        return `ok:${title}:${createdAt instanceof Date}`;
      }
      switch (result.error._tag) {
        case "TodoLimitReached":
          return `limit:${result.error.max}`;
        case "Unauthorized":
          return "unauthorized";
        case "InvalidInput":
          return `invalid:${fieldErrors(result.error)["title"]?.[0]}`;
        default:
          return result.error satisfies never;
      }
    });

  const remove = run(async () => {
    const result = await deleteAndRedirect({ id: 1 });
    return result._tag === "Failure" ? result.error._tag : undefined;
  });

  return (
    <>
      <form action={formAction} id="form">
        <input name="title" />
        <button disabled={pending}>add</button>
        <output id="form-out">
          {state?._tag === "Success"
            ? `ok:${state.value.title}`
            : state?.error._tag}
        </output>
      </form>
      <button id="ok" disabled={busy} onClick={create("plain")}>
        ok
      </button>
      <button id="ng" disabled={busy} onClick={create("x")}>
        ng
      </button>
      <button id="del" disabled={busy} onClick={remove}>
        del
      </button>
      <output id="out">{out}</output>
    </>
  );
}
