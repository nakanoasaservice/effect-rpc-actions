/** Finds what an action must not send, in the types of its contract. */
import type { Redacted } from "effect";

export type Plain =
  | null
  | undefined
  | void
  | string
  | number
  | boolean
  | bigint
  | Date;
type AnyFunction = (...args: any) => any;

/** `any` and `unknown` cannot be checked. They would also hide the rest of a union. */
type NotPlain<T> = unknown extends T ? never : Exclude<T, Plain>;

/** What is directly inside `T`, or inside any member of a union. */
type Inside<T> = T extends AnyFunction | symbol
  ? never
  : T extends ReadonlyMap<infer K, infer V>
    ? NotPlain<K> | NotPlain<V>
    : T extends ReadonlySet<infer V>
      ? NotPlain<V>
      : T extends ReadonlyArray<unknown>
        ? { [I in keyof T]: NotPlain<T[I]> }[number]
        : {
            [K in Exclude<keyof T, symbol>]: NotPlain<T[K]>;
          }[Exclude<keyof T, symbol>];

interface Refused<T> {
  /** React cannot send functions, symbols, or objects with symbols as keys. */
  readonly unsendable: T extends AnyFunction | symbol
    ? T
    : T extends ReadonlyMap<any, any> | ReadonlySet<any> | ReadonlyArray<any>
      ? never
      : Extract<keyof T, symbol> extends never
        ? never
        : T;
  /** Encoding unwraps these, and their `Encoded` type does not show it. */
  readonly redacted: Extract<T, Redacted.Redacted<unknown>>;
}

type FindIn<
  T,
  What extends keyof Refused<unknown>,
  Level extends ReadonlyArray<0>,
> = [T] extends [never]
  ? never
  : [Refused<T>[What]] extends [never]
    ? Level["length"] extends 50
      ? never
      : FindIn<Inside<T>, What, [...Level, 0]>
    : Refused<T>[What];

/**
 * The parts of `T` that are refused, or `never`.
 *
 * It looks at one level at a time, as a union. The compiler then reads each type
 * once per level, however many paths lead to it, and a recursive type ends at the
 * last level.
 *
 * Do not end recursion by comparing a type with those already seen. That takes
 * exponential time for types that refer to each other. It also misses things,
 * since the compiler takes deeply nested types for equal without a full look.
 */
export type Find<T, What extends keyof Refused<unknown>> = FindIn<
  NotPlain<T>,
  What,
  []
>;
