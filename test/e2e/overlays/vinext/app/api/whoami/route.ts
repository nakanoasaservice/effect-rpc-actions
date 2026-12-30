// Answers with the request's own cookie, read by an action's handler after a
// wait. See `checkConcurrency`.
import * as ActionServer from "@nakanoaas/effect-rpc-actions/server";
import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect";
import { Rpc } from "effect/rpc";
import { headers } from "next/headers";

class Service extends Context.Service<Service, object>()("e2e/Service") {}

// Takes long enough for every request to arrive while the first one builds it.
const layer = Layer.effect(Service, Effect.as(Effect.sleep(50), {}));

const WhoAmI = Rpc.make("WhoAmI", { success: Schema.NullOr(Schema.String) });

const whoAmI = Effect.fnUntraced(function* () {
  yield* Service;
  yield* Effect.sleep(5);
  const current = yield* Effect.promise(() => headers());
  return current.get("cookie");
});

const actions = {
  runtime: ActionServer.make(ManagedRuntime.make(layer)).action(WhoAmI, whoAmI),
  layer: ActionServer.make(layer).action(WhoAmI, whoAmI),
};

export async function GET(request: Request) {
  const services = new URL(request.url).searchParams.get("services");
  const wire = await actions[services === "layer" ? "layer" : "runtime"]();
  return Response.json(wire._tag === "Success" ? wire.value : wire.error);
}
