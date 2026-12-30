// Answers with the request's own cookie, read by an action's handler after a
// wait. See `checkConcurrency`.
import * as ActionServer from "@nakanoaas/effect-rpc-actions/server";
import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect";
import { Rpc } from "effect/rpc";
import { headers } from "next/headers";

class Service extends Context.Service<Service, object>()("e2e/Service") {}

const layer = (setup: Effect.Effect<void>) =>
  Layer.effect(Service, Effect.as(setup, {}));

const WhoAmI = Rpc.make("WhoAmI", { success: Schema.NullOr(Schema.String) });

const whoAmI = Effect.fnUntraced(function* () {
  yield* Service;
  yield* Effect.sleep(5);
  const current = yield* Effect.promise(() => headers());
  return current.get("cookie");
});

// Long enough for every request to arrive while the first one is building.
const someTurns = Effect.repeat(Effect.yieldNow, { times: 20 });

const actions = {
  runtime: ActionServer.make(
    ManagedRuntime.make(layer(Effect.asVoid(someTurns))),
  ).action(WhoAmI, whoAmI),
  // A `ManagedRuntime` cannot do this one on Workers: the other requests would
  // wait for a timer that belongs to the first.
  layer: ActionServer.make(layer(Effect.sleep(50))).action(WhoAmI, whoAmI),
};

export async function GET(request: Request) {
  const services = new URL(request.url).searchParams.get("services");
  const wire = await actions[services === "layer" ? "layer" : "runtime"]();
  return Response.json(wire._tag === "Success" ? wire.value : wire.error);
}
