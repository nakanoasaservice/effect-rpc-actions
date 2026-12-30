// The same as `server.ts`, when `/client/effect` is the only entry.
import * as ActionClient from "@nakanoaas/effect-rpc-actions/client/effect";
import { Effect } from "effect";
import { CreateTodo } from "../app/contracts.ts";

export const make = ActionClient.make;
export const decode = ActionClient.decode;

export const create = make(CreateTodo, async () => ({
  _tag: "Failure",
  error: { _tag: "TodoLimitReached", max: 3 },
}));

export const state = decode(CreateTodo, null);

export const invalid = Effect.catchTag(
  create({ title: "Milk" }),
  ["TodoLimitReached", "Unauthorized"],
  () => Effect.void,
);
