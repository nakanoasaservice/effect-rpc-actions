/** Follows the name of an input, such as `"address[city]"`, through a payload. */
import type { Redacted } from "effect";
import type { Find, Plain } from "./find.ts";

/**
 * `"items[0][tags][]"` as `["items", "0", "tags", ""]`, or `never` when there is
 * something between or after the brackets.
 *
 * It follows how Effect reads the names of a `FormData`, except that Effect also
 * takes dots. With one way to write a name, the one in `restore` is more likely to
 * be the one in the form.
 */
type Keys<Name extends string> = Name extends `${infer Field}[${infer Rest}`
  ? [Field, ...Brackets<`[${Rest}`>]
  : [Name];
type Brackets<Path extends string> = Path extends ""
  ? []
  : Path extends `[${infer Key}]${infer Rest}`
    ? [Key, ...Brackets<Rest>]
    : never;

/** What `T` holds under a key, or `never`. */
type Under<T, Key extends string> = unknown extends T
  ? T
  : T extends Plain
    ? never
    : T extends ReadonlyArray<infer Item>
      ? Key extends "" | `${number}`
        ? Key extends keyof T
          ? T[Key]
          : number extends T["length"]
            ? Item
            : Key extends ""
              ? Item
              : never
        : never
      : Key extends keyof T
        ? T[Key]
        : never;

type Collection = ReadonlyMap<any, any> | ReadonlySet<any>;

/** The types do not say how the form names the items of these. */
type Unnamed<T> = [Extract<T, Collection>] extends [never] ? never : unknown;

type Value<T, Path> = Path extends [infer Key extends string, ...infer Rest]
  ? Value<Under<T, Key> | Unnamed<T>, Rest>
  : T;

type IsText<T> = unknown extends T
  ? true
  : [Extract<T, Exclude<Plain, null | undefined | void>>] extends [never]
    ? false
    : true;

/** The names that lead to no text in the payload's `Encoded` type. */
export type Missing<Encoded, Name extends string> = Name extends unknown
  ? [Keys<Name>] extends [never]
    ? Name
    : IsText<Value<Encoded, Keys<Name>>> extends true
      ? never
      : Name
  : never;

type KeyOf<T> = T extends unknown ? keyof T : never;

/**
 * What an input may become when the decoded value has no such key. A key of a
 * struct can have another name in the form (`Schema.encodeKeys`), and the types do
 * not say which. Anything else, such as an `Option` or a set, counts as a whole.
 */
type Renamed<Decoded, Encoded> = [
  Extract<
    keyof Decoded,
    KeyOf<Exclude<Encoded, Collection | ReadonlyArray<any>>>
  >,
] extends [never]
  ? Decoded
  : Decoded[Exclude<keyof Decoded, KeyOf<Encoded>>];

type RedactedAt<Decoded, Encoded, Path> = Decoded extends unknown
  ? Path extends [infer Key extends string, ...infer Rest]
    ? Decoded extends Redacted.Redacted<unknown>
      ? Decoded
      : [Under<Decoded, Key>] extends [never]
        ? Find<Renamed<Decoded, Encoded>, "redacted">
        : RedactedAt<Under<Decoded, Key>, Under<Encoded, Key>, Rest>
    : Find<Decoded, "redacted">
  : never;

/** The names of inputs that become a `Redacted` value, or a part of one. */
export type Secret<Decoded, Encoded, Name extends string> = Name extends unknown
  ? [RedactedAt<Decoded, Encoded, Keys<Name>>] extends [never]
    ? never
    : Name
  : never;
