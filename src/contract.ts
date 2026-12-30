/**
 * The only file that touches `effect/rpc`.
 *
 * That module is marked `@stability unstable`, so everything this library needs
 * from it is read here. When a release changes it, this is the file to fix.
 */
import { Effect } from "effect";
import type { Context, Schema, Scope } from "effect";
import type { Headers } from "effect/http";
import { Rpc, RpcMessage } from "effect/rpc";
import type { RpcMiddleware, RpcSchema } from "effect/rpc";

/** Any contract made with `Rpc.make`. */
export type AnyContract = Rpc.Any;

// ---- Decoded types ----------------------------------------------------------

export type Payload<R extends AnyContract> = Rpc.Payload<R>;
export type Success<R extends AnyContract> = Rpc.Success<R>;
/** The contract's own error and the errors of its middleware. */
export type ContractError<R extends AnyContract> = Rpc.Error<R>;

// ---- Encoded types ----------------------------------------------------------

type EncodedOf<S> = S extends Schema.Top ? S["Encoded"] : never;

export type PayloadEncoded<R extends AnyContract> =
  R extends Rpc.Rpc<
    infer _Tag,
    infer P,
    infer _Success,
    infer _Error,
    infer _Middleware,
    infer _Requires
  >
    ? P["Encoded"]
    : never;
export type SuccessEncoded<R extends AnyContract> = Rpc.SuccessEncoded<R>;
export type ContractErrorEncoded<R extends AnyContract> = EncodedOf<
  Rpc.ErrorSchema<R>
>;

// ---- Services ---------------------------------------------------------------

/** What the contract's middleware provides to the handler. */
export type Provided<R extends AnyContract> = Rpc.ExtractProvides<R, R["_tag"]>;

/** What the contract needs on the server: middleware and schema services. */
export type Required<R extends AnyContract> =
  | Rpc.Middleware<R>
  | Rpc.ServicesServer<R>
  | Exclude<Rpc.ExtractRequires<R, R["_tag"]>, Scope.Scope>;

// ---- Features that Server Actions cannot carry --------------------------------

/** `true` for a contract made with `stream: true`. */
export type IsStream<R extends AnyContract> =
  Rpc.SuccessSchema<R> extends RpcSchema.Stream<infer _A, infer _E>
    ? true
    : false;

/** Middleware declared with `requiredForClient: true`, or `never`. */
export type ClientMiddleware<R extends AnyContract> =
  R extends Rpc.Rpc<
    infer _Tag,
    infer _Payload,
    infer _Success,
    infer _Error,
    infer M,
    infer _Requires
  >
    ? M extends { readonly requiredForClient: true }
      ? Context.Service.Identifier<M>
      : never
    : never;

// ---- Runtime ----------------------------------------------------------------

export interface ContractSchemas {
  readonly tag: string;
  readonly payload: Schema.Top;
  readonly success: Schema.Top;
  /** The contract's own error first, then one per middleware. */
  readonly errors: ReadonlyArray<Schema.Top>;
}

export const schemasOf = (contract: AnyContract): ContractSchemas => {
  const rpc = contract as Rpc.AnyWithProps;
  return {
    tag: rpc._tag,
    payload: rpc.payloadSchema,
    success: rpc.successSchema,
    errors: [rpc.errorSchema, ...Array.from(rpc.middlewares, (m) => m.error)],
  };
};

/**
 * Wraps a handler in the contract's middleware, in the order `RpcServer` does:
 * the middleware added last runs first.
 */
export const applyMiddleware = (
  contract: AnyContract,
  // `any` for the services: middleware removes some and adds others, and the
  // set iterated below has lost track of which.
  handler: Effect.Effect<unknown, unknown, any>,
  options: { readonly headers: Headers.Headers; readonly payload: unknown },
): Effect.Effect<unknown, unknown, any> => {
  const rpc = contract as Rpc.AnyWithProps;
  // Middleware sees the success value as an opaque marker type.
  let effect = handler as Effect.Effect<RpcMiddleware.SuccessValue, any, any>;
  for (const service of rpc.middlewares) {
    const next = effect;
    effect = Effect.flatMap(service, (middleware) =>
      middleware(next, {
        client: new Rpc.ServerClient(0),
        requestId: RpcMessage.RequestId(crypto.randomUUID()),
        remoteParentSpan: undefined,
        rpc,
        headers: options.headers,
        payload: options.payload,
      }),
    );
  }
  return effect;
};
