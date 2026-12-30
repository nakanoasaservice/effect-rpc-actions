"use client";

// The light client: no Effect code reaches the browser. The types come from
// `createTodo` itself.
import { fieldErrors } from "@nakanoaas/effect-rpc-actions/client";
import { useActionState, useState, useTransition } from "react";
import { createTodo, createTodoForm } from "../actions.ts";

export function Plain() {
  const [state, formAction, pending] = useActionState(createTodoForm, null);
  const [out, setOut] = useState("");
  const [busy, startTransition] = useTransition();

  const call = (title: string) => () =>
    startTransition(async () => {
      const result = await createTodo({ title });
      if (result._tag === "Success") {
        const { title, createdAt } = result.value;
        return setOut(`ok:${title}:${createdAt instanceof Date}`);
      }
      switch (result.error._tag) {
        case "TodoLimitReached":
          return setOut(`limit:${result.error.max}`);
        case "Unauthorized":
          return setOut("unauthorized");
        case "InvalidInput":
          return setOut(`invalid:${fieldErrors(result.error)["title"]?.[0]}`);
        default:
          return result.error satisfies never;
      }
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
      <button id="ok" disabled={busy} onClick={call("plain")}>
        ok
      </button>
      <button id="ng" disabled={busy} onClick={call("x")}>
        ng
      </button>
      <output id="out">{out}</output>
    </>
  );
}
