import "server-only";
import { Cause, Context, Effect, Exit, Schema } from "effect";
import type { Scope } from "effect";
import { Headers } from "effect/http";
import { headers as nextHeaders } from "next/headers";
import { redirect, unstable_rethrow as rethrow } from "next/navigation";
import { after as nextAfter } from "next/server";
import { applyMiddleware, schemasOf } from "./contract.ts";
import type {
  AnyContract,
  ClientMiddleware,
  ContractError,
  ContractErrorEncoded,
  IsStream,
  Payload,
  PayloadEncoded,
  Provided,
  Required,
  Success,
  SuccessEncoded,
} from "./contract.ts";
import type { Find } from "./find.ts";
import { sessions } from "./services.ts";
import type { Services, Session } from "./services.ts";
import { parseOptions, toInvalidInput, wireCodec } from "./wire.ts";
import type {
  ActionErrorEncoded,
  ActionFn,
  FormActionFn,
  InputName,
  RestoredValues,
  StateActionFn,
} from "./wire.ts";

// An app with `declaration: true` that exports an action needs a name for every
// type in its signature, and can only take it from the entry it imports.
export type {
  ActionErrorEncoded,
  ActionFn,
  FormActionFn,
  InputName,
  StateActionFn,
  StateWire,
  Wire,
} from "./wire.ts";

// ---- Next.js features -------------------------------------------------------

/** The action being run. `redirectOnSuccess` needs it. */
export class ActionRequest extends Context.Service<
  ActionRequest,
  {
    redirectTo: string | undefined;
    readonly hold: Session<never, never>["hold"];
  }
>()("@nakanoaas/effect-rpc-actions/ActionRequest") {}

/**
 * Redirects once the handler has succeeded.
 *
 * This only records the URL. The handler runs to its end, so a surrounding
 * transaction commits. `redirect()` from `next/navigation` throws instead, which
 * rolls the transaction back.
 */
export const redirectOnSuccess = (
  url: string,
): Effect.Effect<void, never, ActionRequest> =>
  ActionRequest.use((request) =>
    Effect.sync(() => {
      request.redirectTo = url;
    }),
  );

/**
 * Runs an effect after the response has been sent, with the services of the
 * caller. Next.js reports its failures, as it does for its own `after`.
 */
export const after = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<void, never, Exclude<R, Scope.Scope>> =>
  Effect.contextWith((context: Context.Context<Exclude<R, Scope.Scope>>) =>
    Effect.sync(() => {
      let release = async () => {};
      nextAfter(async () => {
        try {
          // The action's own scope is closed by the time this runs.
          await Effect.runPromiseWith(context)(Effect.scoped(effect));
        } finally {
          await release();
        }
      });
      // Only once Next.js has accepted the task, or nothing would release it.
      release =
        Context.getOrUndefined(context, ActionRequest)?.hold() ?? release;
    }),
  );

// ---- Types --------------------------------------------------------------------

export type Handler<R extends AnyContract, RR> = (
  payload: Payload<R>,
) => Effect.Effect<
  Success<R>,
  ContractError<R>,
  RR | Provided<R> | ActionRequest | Scope.Scope
>;

// One `Find` for each. In a union, an `unknown` success would hide the error.
type NotSerializable<R extends AnyContract> =
  | Find<PayloadEncoded<R>, "unsendable">
  | Find<SuccessEncoded<R>, "unsendable">
  | Find<ActionErrorEncoded<R>, "unsendable">;

type Revealed<R extends AnyContract> =
  | Find<Success<R>, "redacted">
  | Find<ContractError<R>, "redacted">;

type MissingServices<R extends AnyContract, RR> = Exclude<
  Required<R>,
  RR | ActionRequest
>;

/**
 * `unknown` when the contract can be served as an action. Otherwise an object no
 * contract has, whose property name is the reason in the compiler's error.
 */
export type Servable<R extends AnyContract, RR> =
  IsStream<R> extends true
    ? { "Server Actions cannot stream. Serve this contract over HTTP": never }
    : [ClientMiddleware<R>] extends [never]
      ? [Revealed<R>] extends [never]
        ? [NotSerializable<R>] extends [never]
          ? [MissingServices<R, RR>] extends [never]
            ? unknown
            : {
                "Services missing from the runtime or layer": MissingServices<
                  R,
                  RR
                >;
              }
          : { "React cannot serialize this Encoded type": NotSerializable<R> }
        : {
            "The browser would get this Redacted value as plain text. If it should, declare the plain schema and return Redacted.value(...)": Revealed<R>;
          }
      : {
          "Client middleware (requiredForClient) is not supported": ClientMiddleware<R>;
        };

/**
 * `unknown` when nothing is lost by dropping the contract's result. Otherwise
 * the reason, as in `Servable`.
 */
export type NoResult<R extends AnyContract> = [
  ContractErrorEncoded<R>,
  SuccessEncoded<R>,
] extends [never, void]
  ? unknown
  : {
      "formAction drops the result. Use stateAction for a contract with an error or a success value":
        | ContractErrorEncoded<R>
        | SuccessEncoded<R>;
    };

/** The field of the payload that an input belongs to, as in `InputName`. */
type FieldOf<Name> = Name extends
  | `${infer Field}[${string}`
  | `${infer Field}.${string}`
  ? Field
  : Name;

type KeyOf<T> = T extends unknown ? keyof T : never;

/**
 * What the input becomes. `Schema.encodeKeys` can give a field another name in
 * the form. The types do not say which, so that is any of the renamed fields.
 */
type Decoded<P, Encoded, Field> = P extends unknown
  ? Field extends keyof P
    ? P[Field]
    : P[Exclude<keyof P, KeyOf<Encoded>>]
  : never;

type RestoredSecret<R extends AnyContract, Name> = Name extends unknown
  ? [
      Find<Decoded<Payload<R>, PayloadEncoded<R>, FieldOf<Name>>, "redacted">,
    ] extends [never]
    ? never
    : Name
  : never;

/**
 * `unknown` when `restore` names no secret. Otherwise the reason, as in
 * `Servable`.
 */
export type Restorable<R extends AnyContract, Name extends string> = [
  RestoredSecret<R, Name>,
] extends [never]
  ? unknown
  : {
      "restore would send this Redacted input back to the browser as plain text. If it should, declare the plain schema and wrap the value in the handler": RestoredSecret<
        R,
        Name
      >;
    };

export interface ActionServer<RR> {
  /** Serves a contract as an action called with `await action(input)`. */
  readonly action: <R extends AnyContract>(
    contract: R & Servable<R, RR>,
    handler: Handler<R, RR>,
  ) => ActionFn<R>;
  /**
   * Serves a contract as an action for `<form action>` and `<button formAction>`.
   *
   * Nothing can show its result, so the contract may have neither an error nor a
   * success value. Input that does not match the contract throws.
   */
  readonly formAction: <R extends AnyContract>(
    contract: R & Servable<R, RR> & NoResult<R>,
    handler: Handler<R, RR>,
  ) => FormActionFn<R>;
  /**
   * Serves a contract as an action for `useActionState`, so the form can show
   * the result. It works without JavaScript in the browser.
   */
  readonly stateAction: <
    R extends AnyContract,
    const Name extends InputName<R> = never,
  >(
    contract: R & Servable<R, RR>,
    handler: Handler<R, RR>,
    options?: StateActionOptions<Name> & Restorable<R, Name>,
  ) => StateActionFn<R, Name>;
}

export interface StateActionOptions<Name extends string> {
  /**
   * The inputs whose submitted text a failure sends back, so the form can keep
   * what the user typed. React clears a form after every action.
   *
   * Only the inputs named here are sent. Leave out passwords and other secrets.
   * One that the payload declares as `Redacted` does not compile here.
   */
  readonly restore?: ReadonlyArray<Name>;
}

// ---- Implementation -------------------------------------------------------------

/**
 * Serves contracts as Server Actions.
 *
 * Give it a `ManagedRuntime` to share the services between actions, or a `Layer`
 * to build them for each one. On Cloudflare Workers, use a `Layer`: requests
 * there cannot share connections, or wait for each other.
 */
export const make = <RR, ER>(services: Services<RR, ER>): ActionServer<RR> => {
  const openSession = sessions(services);

  const serve = <R extends AnyContract>(
    contract: R,
    handler: Handler<R, RR>,
    payloadCodec: Schema.Top,
  ) => {
    const encodeWire = Schema.encodeUnknownEffect(wireCodec(contract));
    const decodePayload = Schema.decodeUnknownEffect(
      payloadCodec,
      parseOptions,
    );
    const spanName = `Action.${schemasOf(contract).tag}`;

    return async (input: unknown) => {
      const headers = Headers.fromInput(await nextHeaders());
      const session = openSession();
      const request: ActionRequest["Service"] = {
        redirectTo: undefined,
        hold: session.hold,
      };

      const program = Effect.gen(function* () {
        // Decode first, but fail inside the middleware. An unauthenticated caller
        // gets the middleware's error, and learns nothing about the schema.
        const payload = yield* Effect.exit(
          Effect.mapError(decodePayload(input), toInvalidInput),
        );
        const outcome = yield* applyMiddleware(
          contract,
          Exit.isSuccess(payload)
            ? Effect.suspend(() => handler(payload.value as Payload<R>))
            : payload,
          {
            headers,
            payload: Exit.isSuccess(payload) ? payload.value : undefined,
          },
        ).pipe(
          Effect.match({
            onSuccess: (value) => ({ _tag: "Success" as const, value }),
            onFailure: (error) => ({ _tag: "Failure" as const, error }),
          }),
        );
        return yield* Effect.orDie(encodeWire(outcome));
      }).pipe(
        Effect.scoped,
        Effect.withSpan(spanName, { kind: "server" }),
        Effect.provideService(ActionRequest, request),
      );

      const exit = await session.run(program);
      if (Exit.isSuccess(exit)) {
        if (exit.value._tag === "Success" && request.redirectTo !== undefined) {
          redirect(request.redirectTo);
        }
        return exit.value;
      }
      // `redirect()` and `notFound()` arrive as defects. Next.js needs them back
      // as they were thrown.
      for (const reason of exit.cause.reasons) {
        if (Cause.isDieReason(reason)) rethrow(reason.defect);
      }
      // A bug. Next.js logs it, and in production sends only a digest.
      throw Cause.squash(exit.cause);
    };
  };

  return {
    action: (contract, handler) => {
      const run = serve(contract, handler, schemasOf(contract).payload);
      return async (input) => run(input);
    },
    formAction: (contract, handler) => {
      const run = serve(contract, handler, formCodec(contract));
      return async (form) => {
        const wire = await run(form);
        // The form and the contract disagree, or someone edited the form. There
        // is no one to tell, so it goes to the log and to an error page.
        if (wire._tag === "Failure") {
          throw new Error(
            `The form does not match the contract "${schemasOf(contract).tag}": ${JSON.stringify(wire.error)}`,
          );
        }
      };
    },
    stateAction: (contract, handler, options) => {
      const run = serve(contract, handler, formCodec(contract));
      // The previous state comes from the client. Nothing here may trust it.
      return async (_prev, form) => {
        const wire = await run(form);
        return wire._tag === "Success"
          ? wire
          : { ...wire, values: submitted(form, options?.restore ?? []) };
      };
    },
  };
};

const formCodec = (contract: AnyContract) =>
  Schema.fromFormData(Schema.toCodecStringTree(schemasOf(contract).payload));

const submitted = <Name extends string>(
  form: unknown,
  names: ReadonlyArray<Name>,
): RestoredValues<Name> => {
  const values: Record<string, string | ReadonlyArray<string>> = {};
  // The declared type is a promise only the browser made.
  if (form instanceof FormData) {
    for (const name of names) {
      // Files cannot be put back into an input.
      const texts = form
        .getAll(name)
        .filter((value) => typeof value === "string");
      if (name.endsWith("[]")) values[name] = texts;
      else if (texts[0] !== undefined) values[name] = texts[0];
    }
  }
  // `Name` is only known to the caller; the loop above builds this shape.
  return values as RestoredValues<Name>;
};
