/** What the server and the clients share about a contract. */
import { Schema, SchemaIssue } from "effect";
import type { SchemaAST } from "effect";
import { fieldErrors } from "./client.ts";
import { schemasOf } from "./contract.ts";
import type {
  AnyContract,
  ContractError,
  ContractErrorEncoded,
  PayloadEncoded,
  Success,
  SuccessEncoded,
} from "./contract.ts";

/**
 * The input did not match the contract's payload schema.
 *
 * Both the server and the Effect client report validation problems with this
 * error, so there is one case to handle wherever the check ran.
 */
export class InvalidInput extends Schema.TaggedError<InvalidInput>()(
  "InvalidInput",
  {
    issues: Schema.Array(
      Schema.Struct({
        path: Schema.Array(Schema.Union([Schema.String, Schema.Finite])),
        message: Schema.String,
      }),
    ),
  },
) {
  /** The messages grouped by field. See `fieldErrors` in `./client`. */
  get fieldErrors(): Partial<Record<string, ReadonlyArray<string>>> {
    return fieldErrors(this);
  }
}

const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

export const toInvalidInput = (error: Schema.SchemaError): InvalidInput =>
  new InvalidInput({
    issues: formatIssue(error.issue).issues.map((issue) => ({
      message: issue.message,
      path: (issue.path ?? []).map((segment) => {
        const key = typeof segment === "object" ? segment.key : segment;
        return typeof key === "number" ? key : String(key);
      }),
    })),
  });

/** Reports every problem, so a form can show all of its errors at once. */
export const parseOptions: SchemaAST.ParseOptions = { errors: "all" };

// ---- Decoded: what the Effect client returns ----------------------------------

export type ActionError<R extends AnyContract> =
  | ContractError<R>
  | InvalidInput;

/** The decoded result of an action. */
export type Outcome<R extends AnyContract> =
  | { readonly _tag: "Success"; readonly value: Success<R> }
  | { readonly _tag: "Failure"; readonly error: ActionError<R> };

// ---- Encoded: what crosses the network ------------------------------------------

export type ActionErrorEncoded<R extends AnyContract> =
  | ContractErrorEncoded<R>
  | (typeof InvalidInput)["Encoded"];

/**
 * The result of an action as it crosses the network.
 *
 * The values are exactly the schemas' `Encoded` types, so a client can branch on
 * `_tag` and read the fields without decoding anything.
 */
export type Wire<R extends AnyContract> =
  | { readonly _tag: "Success"; readonly value: SuccessEncoded<R> }
  | { readonly _tag: "Failure"; readonly error: ActionErrorEncoded<R> };

/** A Server Action called as `await action(input)`. */
export interface ActionFn<R extends AnyContract> {
  (input: PayloadEncoded<R>): Promise<Wire<R>>;
  /** Never set. It keeps an action from being paired with another contract. */
  readonly "~rpc"?: (_: R) => R;
}

type FieldName<P> = P extends unknown ? Extract<keyof P, string> : never;

/**
 * The names a form may give the inputs of a contract: a field of the payload,
 * and optionally a path into it, as in `"tags[]"` or `"address[city]"`.
 *
 * It does not say which paths exist. Listing them all takes exponential time for
 * types that refer to each other, so `names.ts` follows the ones that are used.
 */
export type InputName<R extends AnyContract> =
  FieldName<PayloadEncoded<R>> extends infer Field extends string
    ? Field | `${Field}[${string}]`
    : never;

/**
 * The submitted text of the inputs named in `restore`. An input that sent
 * nothing is absent. One whose name ends in `[]` is a list, empty in that case.
 */
export type RestoredValues<Name extends string> = {
  readonly [N in Name]?: N extends `${string}[]`
    ? ReadonlyArray<string>
    : string;
};

/** The state of a form. A failure also has the values to restore. */
export type StateWire<R extends AnyContract, Name extends string = never> =
  | Extract<Wire<R>, { readonly _tag: "Success" }>
  | (Extract<Wire<R>, { readonly _tag: "Failure" }> & {
      readonly values: RestoredValues<Name>;
    });

/** A Server Action for `useActionState`. */
export interface StateActionFn<
  R extends AnyContract,
  Name extends string = never,
> {
  (
    prev: StateWire<R, Name> | null,
    form: FormData,
  ): Promise<StateWire<R, Name>>;
  /** Never set. It keeps an action from being paired with another contract. */
  readonly "~rpc"?: (_: R) => R;
}

/** A Server Action for `<form action>` and `<button formAction>`. */
export interface FormActionFn<R extends AnyContract> {
  (form: FormData): Promise<void>;
  /** Never set. It keeps an action from being paired with another contract. */
  readonly "~rpc"?: (_: R) => R;
}

const codecs = new WeakMap<AnyContract, Schema.Top>();

/** The schema between `Outcome` and `Wire`, built once per contract. */
export const wireCodec = <R extends AnyContract>(
  contract: R,
): Schema.Codec<Outcome<R>, Wire<R>> => {
  let codec = codecs.get(contract);
  if (codec === undefined) {
    const { success, errors } = schemasOf(contract);
    codec = Schema.Union([
      Schema.Struct({ _tag: Schema.tag("Success"), value: success }),
      Schema.Struct({
        _tag: Schema.tag("Failure"),
        error: Schema.Union([InvalidInput, ...errors]),
      }),
    ]);
    codecs.set(contract, codec);
  }
  // `schemasOf` returns untyped schemas. The types above are read from the same
  // contract, which is what makes this cast right.
  return codec as unknown as Schema.Codec<Outcome<R>, Wire<R>>;
};
