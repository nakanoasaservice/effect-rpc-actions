// An app with `declaration: true` must be able to export these without writing
// their types, when `/server` is the only entry it imports.
import { Effect } from "effect";
import { CreateTodo } from "../app/contracts.ts";
import { server } from "../lib/runtime.ts";

export const action = server.action;
export const formAction = server.formAction;

export const create = action(CreateTodo, () => Effect.never);

export const createForm = formAction(CreateTodo, () => Effect.never, {
  restore: ["title"],
});

export const result = () => create({ title: "Milk" });

export const formResult = () => createForm(null, new FormData());

export const error = async () => {
  const wire = await result();
  return wire._tag === "Failure" ? wire.error : null;
};
