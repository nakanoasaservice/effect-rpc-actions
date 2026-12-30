import { Effect, Schema } from "effect";
import { unstable_isUnrecognizedActionError as isUnrecognizedActionError } from "next/navigation";
import { schemasOf } from "./contract.ts";
import type { AnyContract, Payload, Success } from "./contract.ts";
import { parseOptions, toInvalidInput, wireCodec } from "./wire.ts";
import type { ActionError, ActionFn, Outcome, Wire } from "./wire.ts";

// For apps with `declaration: true`. See `server.ts`.
export type { Payload, Success } from "./contract.ts";
export type {
  ActionError,
  ActionFn,
  InvalidInput,
  Outcome,
  Wire,
} from "./wire.ts";

/** The call got no answer from the action. */
export class ActionUnavailable extends Schema.TaggedError<ActionUnavailable>()(
  "ActionUnavailable",
  {
    /**
     * - `network`: the request failed.
     * - `stale-deployment`: this page is from an older deployment, and the server
     *   no longer knows the action. Reloading the page fixes it.
     */
    reason: Schema.Literals(["network", "stale-deployment"]),
    cause: Schema.Defect(),
  },
) {}

/**
 * Turns a Server Action back into a typed Effect.
 *
 * The payload is validated before it is sent, so invalid input fails with
 * `InvalidInput` without a round trip.
 */
export const make = <R extends AnyContract>(
  contract: R,
  action: ActionFn<R>,
): ((
  payload: Payload<R>,
) => Effect.Effect<Success<R>, ActionError<R> | ActionUnavailable>) => {
  const encode = Schema.encodeUnknownEffect(
    // `schemasOf` returns untyped schemas; `R` has the types.
    schemasOf(contract).payload as unknown as Schema.Codec<
      Payload<R>,
      Parameters<ActionFn<R>>[0]
    >,
    parseOptions,
  );
  const decodeWire = Schema.decodeUnknownEffect(wireCodec(contract));

  return Effect.fnUntraced(function* (payload) {
    const input = yield* Effect.mapError(encode(payload), toInvalidInput);
    const wire = yield* Effect.tryPromise({
      try: () => action(input),
      catch: (error) => error,
    }).pipe(Effect.catch(onReject));
    const outcome = yield* Effect.orDie(decodeWire(wire));
    return outcome._tag === "Success"
      ? outcome.value
      : yield* Effect.fail(outcome.error);
  });
};

const onReject = (error: unknown): Effect.Effect<never, ActionUnavailable> => {
  if (isUnrecognizedActionError(error)) {
    return Effect.fail(
      new ActionUnavailable({ reason: "stale-deployment", cause: error }),
    );
  }
  // Next.js marks what it threw on purpose with a digest: a redirect, or a
  // defect on the server.
  if (typeof error === "object" && error !== null && "digest" in error) {
    return Effect.die(error);
  }
  return Effect.fail(
    new ActionUnavailable({ reason: "network", cause: error }),
  );
};

/** Decodes the state of `useActionState`. */
export const decode = <R extends AnyContract>(
  contract: R,
  wire: Wire<R> | null,
): Outcome<R> | null =>
  wire === null ? null : Schema.decodeUnknownSync(wireCodec(contract))(wire);
