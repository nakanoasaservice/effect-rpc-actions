/**
 * Contracts of forms whose inputs have long names. The types of `Linked` refer to
 * each other, so the number of names they allow is exponential.
 */
import { Schema } from "effect";
import { Rpc } from "effect/rpc";
// Not used here. It is what `restore.ts` loads, so it does not count as a cost.
import "../../src/server.ts";

type Name = `${"a" | "b" | "c" | "d"}${1 | 2 | 3 | 4}`;
interface Linked<N extends Name> {
  readonly name: N;
  readonly text: string;
  readonly links: { readonly [M in Exclude<Name, N>]: Linked<M> | null };
}
declare const LinkedSchema: Schema.Codec<Linked<"a1">>;
export const SaveLinked = Rpc.make("SaveLinked", {
  payload: { first: LinkedSchema },
});

const Address = Schema.Struct({ city: Schema.String, zip: Schema.String });
export const PlaceOrder = Rpc.make("PlaceOrder", {
  payload: {
    customer: Schema.Struct({ name: Schema.String, address: Address }),
    items: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        count: Schema.Int,
        tags: Schema.Array(Schema.String),
      }),
    ),
    card: Schema.RedactedFromValue(Schema.String),
  },
});
