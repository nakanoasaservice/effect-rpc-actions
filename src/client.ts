/**
 * The light client. This file is the whole of what it adds to a page, so it
 * must not import anything from `effect`, not even indirectly.
 */

/** One validation problem, and where it is in the input. */
export interface Issue {
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
}

/**
 * Groups the messages of an `InvalidInput` error by field.
 *
 * Nested fields are joined with dots, as in `"tags.1"`. Problems with the input
 * as a whole are under `""`.
 */
export const fieldErrors = (error: {
  readonly issues: ReadonlyArray<Issue>;
}): Partial<Record<string, ReadonlyArray<string>>> => {
  // No prototype: field names come from the client, and "constructor" is one.
  const out: Record<string, Array<string>> = Object.create(null);
  for (const issue of error.issues) {
    (out[issue.path.join(".")] ??= []).push(issue.message);
  }
  return out;
};

type FlightPrimitive =
  | null
  | undefined
  | void
  | string
  | number
  | boolean
  | bigint
  | Date;

/**
 * Values React can send between the server and the browser unchanged. Class
 * instances, functions and symbols are not among them.
 */
export type FlightSafe =
  | FlightPrimitive
  | ReadonlyArray<any>
  | ReadonlyMap<any, any>
  | ReadonlySet<any>
  | { readonly [key: string]: any };

/**
 * The part of `T` that React cannot send, or `never` when all of `T` is fine.
 *
 * `Seen` holds the objects already being checked, so a recursive type (a
 * comment with replies, say) ends instead of recursing forever.
 */
export type Unsafe<T, Seen = never> = 0 extends 1 & T
  ? never // `any` cannot be checked
  : T extends FlightPrimitive | Seen
    ? never
    : T extends ((...args: any) => any) | symbol
      ? T
      : T extends ReadonlyMap<infer K, infer V>
        ? Unsafe<K, Seen | T> | Unsafe<V, Seen | T>
        : T extends ReadonlySet<infer V>
          ? Unsafe<V, Seen | T>
          : T extends ReadonlyArray<infer V>
            ? Unsafe<V, Seen | T>
            : T extends object
              ? Extract<keyof T, symbol> extends never
                ? { [K in keyof T]-?: Unsafe<T[K], Seen | T> }[keyof T]
                : T
              : never;
