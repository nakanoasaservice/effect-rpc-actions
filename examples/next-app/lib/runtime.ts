import * as ActionServer from "@nakanoaas/effect-rpc-actions/server";
import { Effect, Layer, ManagedRuntime } from "effect";
import { TodoRepo } from "../app/todo-repo.ts";
import { Auth, CurrentUser, Unauthorized } from "./auth.ts";

const AuthLive = Layer.succeed(Auth, (effect, { headers }) => {
  const id = /user=([^;]+)/.exec(headers["cookie"] ?? "")?.[1];
  return id === undefined
    ? Effect.fail(new Unauthorized())
    : Effect.provideService(effect, CurrentUser, { id });
});

const AppLive = Layer.mergeAll(TodoRepo.layer, AuthLive);

export const runtime = ManagedRuntime.make(AppLive);

// `next dev` evaluates this module again after an edit. Closing the previous
// runtime releases what its layers hold, such as database connections.
if (process.env.NODE_ENV === "development") {
  const previous = globalThis as { __runtime?: typeof runtime };
  void previous.__runtime?.dispose();
  previous.__runtime = runtime;
}

export const server = ActionServer.make(runtime);
