/** Where an action gets its services, and how long they live. */
import { Effect, Exit, Layer, Scope } from "effect";
import type { ManagedRuntime } from "effect";

/**
 * - A `ManagedRuntime` builds its layers once and shares them between actions.
 * - A `Layer` is built for each action, and released when the action and its
 *   `after` effects are done.
 */
export type Services<R, E> =
  | ManagedRuntime.ManagedRuntime<R, E>
  | Layer.Layer<R, E>;

/** The services of one action. */
export interface Session<R, ER> {
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, R>,
  ) => Promise<Exit.Exit<A, E | ER>>;
  /** Keeps the services alive until the returned function is called. */
  readonly hold: () => () => Promise<void>;
}

/** Returns a function that opens a session for each action. */
export const sessions = <R, E>(
  services: Services<R, E>,
): (() => Session<R, E>) =>
  "runPromiseExit" in services ? shared(services) : () => perAction(services);

const shared = <R, E>(
  runtime: ManagedRuntime.ManagedRuntime<R, E>,
): (() => Session<R, E>) => {
  let built = false;
  const session: Session<R, E> = {
    run: async (effect) => {
      // The first requests wait for the same layers. Two things about Cloudflare
      // Workers matter here. A fiber woken by another request goes on as that
      // request, with its headers, so wait before the fiber starts. And a request
      // with nothing pending of its own is canceled, so keep a timer meanwhile.
      // It also ends the wait if the request that was building them is gone.
      if (!built) {
        const timer = setTimeout(() => {}, 10_000);
        try {
          await runtime.context();
          built = true;
        } finally {
          clearTimeout(timer);
        }
      }
      return runtime.runPromiseExit(effect);
    },
    // The runtime outlives every action.
    hold: () => async () => {},
  };
  return () => session;
};

const perAction = <R, E>(layer: Layer.Layer<R, E>): Session<R, E> => {
  const scope = Scope.makeUnsafe();
  let holders = 0;
  const hold = () => {
    holders++;
    return async () => {
      if (--holders === 0) {
        await Effect.runPromise(Scope.close(scope, Exit.void));
      }
    };
  };
  return {
    hold,
    run: async (effect) => {
      const release = hold();
      try {
        return await Effect.runPromiseExit(
          Effect.flatMap(Layer.buildWithScope(layer, scope), (context) =>
            Effect.provideContext(effect, context),
          ),
        );
      } finally {
        await release();
      }
    },
  };
};
