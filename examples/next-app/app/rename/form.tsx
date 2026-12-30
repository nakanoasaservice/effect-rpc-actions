"use client";

import { fieldErrors } from "@nakanoaas/effect-rpc-actions/client";
import { useActionState } from "react";
import { renameTodo } from "../actions.ts";

export function RenameForm({ id }: { id: number }) {
  const [state, action, pending] = useActionState(renameTodo, null);
  const failure = state?._tag === "Failure" ? state : undefined;

  return (
    <form action={action} id="form">
      <input type="hidden" name="id" value={id} />
      <input name="title" defaultValue={failure?.values.title} />
      <button disabled={pending}>Rename</button>
      <output id="out">
        {state?._tag === "Success" && `ok:${state.value}`}
        {failure?.error._tag === "InvalidInput" &&
          `invalid:${Object.keys(fieldErrors(failure.error)).join()}`}
      </output>
    </form>
  );
}
