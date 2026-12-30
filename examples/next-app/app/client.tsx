"use client";

// The Effect client: decoded values, validation before sending, and actions
// that compose with other effects. It adds Effect to the page's JavaScript.
import { useAtom } from "@effect/atom-react";
import * as ActionClient from "@nakanoaas/effect-rpc-actions/client/effect";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { useActionState, useState } from "react";
import { CreateTodo, DeleteTodo } from "../lib/contracts.ts";
import {
  boom,
  createTodo,
  createTodoForm,
  deleteAndRawRedirect,
  deleteAndRedirect,
} from "./actions.ts";

const create = ActionClient.make(CreateTodo, createTodo);
const createAtom = Atom.fn(create);
const createOnline = (title: string) =>
  create({ title }).pipe(
    Effect.catchTag("ActionUnavailable", ({ reason }) =>
      Effect.succeed(`unavailable: ${reason}`),
    ),
  );
const remove = ActionClient.make(DeleteTodo, deleteAndRedirect);
const removeRaw = ActionClient.make(DeleteTodo, deleteAndRawRedirect);
const fail = ActionClient.make(DeleteTodo, boom);

function Form() {
  const [wire, action, pending] = useActionState(createTodoForm, null);
  const outcome = ActionClient.decode(CreateTodo, wire);
  return (
    <form action={action} id="form">
      <input name="title" />
      <button disabled={pending}>add</button>
      <output id="form-out">
        {outcome?._tag === "Success" &&
          `ok:${outcome.value.title}:${outcome.value.createdAt instanceof Date}`}
        {outcome?._tag === "Failure" &&
          (outcome.error._tag === "InvalidInput"
            ? `invalid:${outcome.error.fieldErrors["title"]?.[0]}`
            : `error:${outcome.error._tag}`)}
      </output>
    </form>
  );
}

export function Client() {
  const [created, submit] = useAtom(createAtom);
  const [out, setOut] = useState("");
  const run = (effect: Effect.Effect<unknown, unknown>) => async () => {
    const exit = await Effect.runPromiseExit(effect);
    setOut(
      exit._tag === "Success"
        ? `ok:${JSON.stringify(exit.value)}`
        : String(exit.cause),
    );
  };
  return (
    <>
      <Form />
      <button id="atom" onClick={() => submit({ title: "from atom" })}>
        atom
      </button>
      <output id="atom-out">
        {created._tag}
        {created._tag === "Success" &&
          `:${created.value.title}:${created.value.createdAt instanceof Date}`}
        {created.waiting && ":waiting"}
      </output>
      <button id="short" onClick={run(create({ title: "x" }))}>
        short
      </button>
      <button id="ok" onClick={run(createOnline("hello"))}>
        ok
      </button>
      <button id="del" onClick={run(remove({ id: 1 }))}>
        del
      </button>
      <button id="delraw" onClick={run(removeRaw({ id: 1 }))}>
        delraw
      </button>
      <button id="boom" onClick={run(fail({ id: 1 }))}>
        boom
      </button>
      <output id="out">{out}</output>
    </>
  );
}
