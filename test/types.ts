/**
 * Type-level tests. Nothing here runs: `vp check` fails when a
 * `@ts-expect-error` no longer has an error to expect.
 */
import {
  Context,
  Effect,
  Layer,
  ManagedRuntime,
  Option,
  Redacted,
  Schema,
  Scope,
} from "effect";
import { Rpc, RpcMiddleware } from "effect/rpc";
import { useActionState, type ComponentProps } from "react";
import * as ActionClient from "../src/client-effect.ts";
import type { Find } from "../src/find.ts";
import type { ActionFn, InvalidInput } from "../src/index.ts";
import * as ActionServer from "../src/server.ts";
import type { InputName } from "../src/wire.ts";
import {
  AuthLive,
  CreateTodo,
  CurrentUser,
  DeleteTodo,
  server,
  Todo,
  TodoLimitReached,
  TodoRepo,
  Unauthorized,
} from "./fixtures.ts";

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/** The reason `server.action` gives for refusing a contract. */
type Refusal<R extends Rpc.Any> = Exclude<
  keyof Parameters<typeof server.action<R>>[0],
  keyof R
>;

class Mailer extends Context.Service<Mailer, { send: Effect.Effect<void> }>()(
  "test/Mailer",
) {}
class Oops {
  readonly _tag = "Oops";
}

export const ok = server.action(DeleteTodo, ({ id }) =>
  Effect.flatMap(CurrentUser, (user) =>
    TodoRepo.use((repo) => repo.remove(user.id, id)),
  ),
);

// 1. A handler cannot use a service the runtime does not have.
// @ts-expect-error
server.action(DeleteTodo, () => Mailer.use((mailer) => mailer.send));

// 2. A handler cannot fail with an error the contract does not declare.
// @ts-expect-error
server.action(DeleteTodo, () => Effect.fail(new Oops()));

// 3. The runtime must implement the contract's middleware.
const bare = ActionServer.make(ManagedRuntime.make(Layer.empty));
// @ts-expect-error
bare.action(DeleteTodo, () => Effect.void);

// The same goes for a layer.
// @ts-expect-error
ActionServer.make(TodoRepo.layer).action(DeleteTodo, () => Effect.void);
export const fromLayer = ActionServer.make(
  Layer.mergeAll(TodoRepo.layer, AuthLive),
).action(DeleteTodo, ({ id }) => TodoRepo.use((repo) => repo.remove("a", id)));

// 4. An action cannot be paired with another contract.
// @ts-expect-error
ActionClient.make(CreateTodo, ok);

// 5. The Effect client's error type lists every failure.
declare const createTodo: ActionFn<typeof CreateTodo>;
export const create = ActionClient.make(CreateTodo, createTodo);
type Created = ReturnType<typeof create>;
export const clientError: Equals<
  Effect.Error<Created>,
  | Unauthorized
  | TodoLimitReached
  | InvalidInput
  | ActionClient.ActionUnavailable
> = true;
export const clientSuccess: Equals<Effect.Success<Created>, Todo> = true;

// 6. The light client reads typed fields without decoding.
type CreatedWire = Awaited<ReturnType<typeof createTodo>>;
type WireValue = Extract<CreatedWire, { _tag: "Success" }>["value"];
type WireError = Extract<CreatedWire, { _tag: "Failure" }>["error"];
export const wireDate: Equals<WireValue["createdAt"], Date> = true;
export const wireTags: Equals<
  WireError["_tag"],
  "InvalidInput" | "TodoLimitReached" | "Unauthorized"
> = true;
export const wireMax: Equals<
  Extract<WireError, { _tag: "TodoLimitReached" }>["max"],
  number
> = true;

// 7. A contract React cannot serialize is refused where it is served.
const Unserializable = Rpc.make("Unserializable", {
  success: Schema.Option(Schema.String),
});
// @ts-expect-error
server.action(Unserializable, () => Effect.succeed(Option.some("x")));
export const unserializable: Equals<
  Refusal<typeof Unserializable>,
  "React cannot serialize this Encoded type"
> = true;

const Nullable = Rpc.make("Nullable", {
  success: Schema.OptionFromNullOr(Schema.String),
});
export const nullable = server.action(Nullable, () =>
  Effect.succeed(Option.some("x")),
);

// 8. A streaming contract is refused, and the reason says so.
const Watch = Rpc.make("Watch", { success: Schema.String, stream: true });
export const streaming: Equals<
  Refusal<typeof Watch>,
  "Server Actions cannot stream. Serve this contract over HTTP"
> = true;

// 9. So is middleware that must also run in the client.
class Signed extends RpcMiddleware.Service<Signed>()("test/Signed", {
  requiredForClient: true,
}) {}
const SignedCall = Rpc.make("SignedCall").middleware(Signed);
export const clientMiddleware: Equals<
  Refusal<typeof SignedCall>,
  "Client middleware (requiredForClient) is not supported"
> = true;

// 10. Recursive data is checked without the compiler giving up.
interface Comment {
  readonly text: string;
  readonly replies: ReadonlyArray<Comment>;
}
interface BadComment {
  readonly render: () => string;
  readonly replies: ReadonlyArray<BadComment>;
}
export const recursive: Equals<Find<Comment, "unsendable">, never> = true;
export const recursiveBad: Equals<
  Find<BadComment, "unsendable">,
  () => string
> = true;
const Comment = Schema.Struct({
  text: Schema.String,
  replies: Schema.Array(Schema.suspend((): Schema.Codec<Comment> => Comment)),
});
export const comments = server.action(
  Rpc.make("Comments", { success: Comment }),
  () => Effect.succeed({ text: "a", replies: [] }),
);

// 11. A contract without a payload is called without arguments.
const SignOut = Rpc.make("SignOut");
export const signOut = server.action(SignOut, () => Effect.void);
export const signedOut = () => signOut();

// 12. `after` runs in a scope of its own, not in the action's.
export const afterScope: Equals<
  Effect.Services<ReturnType<typeof afterScoped>>,
  Mailer
> = true;
const afterScoped = () =>
  ActionServer.after(
    Effect.andThen(
      Scope.Scope,
      Mailer.use((mailer) => mailer.send),
    ),
  );

// 13. A state action returns the inputs it was told to restore, and only those.
const SignUp = Rpc.make("SignUp", {
  payload: {
    name: Schema.String,
    password: Schema.String,
    topics: Schema.Array(Schema.String),
    address: Schema.Struct({ city: Schema.String }),
  },
});
export const signUp = server.stateAction(SignUp, () => Effect.void, {
  restore: ["name", "topics[]", "address[city]"],
});
type SignUpFailure = Extract<
  Awaited<ReturnType<typeof signUp>>,
  { _tag: "Failure" }
>;
export const restored: Equals<
  SignUpFailure["values"],
  {
    readonly name?: string;
    readonly "topics[]"?: ReadonlyArray<string>;
    readonly "address[city]"?: string;
  }
> = true;
// @ts-expect-error: not a field of the contract
server.stateAction(SignUp, () => Effect.void, { restore: ["nmae"] });
const signUpPlain = server.stateAction(SignUp, () => Effect.void);
type PlainFailure = Extract<
  Awaited<ReturnType<typeof signUpPlain>>,
  { _tag: "Failure" }
>;
export const restoredNothing: Equals<keyof PlainFailure["values"], never> =
  true;
// The Effect client accepts the state of a form.
declare const signUpState: Awaited<ReturnType<typeof signUp>> | null;
export const decoded = () => ActionClient.decode(SignUp, signUpState);

// 14. `bind` is refused. Its argument would arrive as the previous state.
const Rename = Rpc.make("Rename", {
  payload: { id: Schema.Int, title: Schema.String },
});
const rename = server.stateAction(Rename, () => Effect.void);
// @ts-expect-error
rename.bind(null, 42);
// @ts-expect-error
rename.bind(null, "42");

// 15. A form action goes straight into a form, so nothing may be lost there.
const Refresh = Rpc.make("Refresh", { payload: { id: Schema.Int } });
export const refresh = server.formAction(Refresh, () => Effect.void);
type FormAction = NonNullable<ComponentProps<"form">["action"]>;
export const inForm = refresh satisfies FormAction;
// @ts-expect-error: it is not for `useActionState`
export const notState = () => useActionState(refresh, null);
// @ts-expect-error
refresh.bind(null, 42);

type FormRefusal<R extends Rpc.Any> = Exclude<
  keyof Parameters<typeof server.formAction<R>>[0],
  keyof R
>;
type DropsResult =
  "formAction drops the result. Use stateAction for a contract with an error or a success value";
export const formSuccess: Equals<
  FormRefusal<typeof Nullable>,
  DropsResult
> = true;
const Failing = Rpc.make("Failing", { error: TodoLimitReached });
export const formError: Equals<FormRefusal<typeof Failing>, DropsResult> = true;
// The error of its middleware counts too.
export const formMiddlewareError: Equals<
  FormRefusal<typeof DeleteTodo>,
  DropsResult
> = true;

// 16. A result with a `Redacted` value is refused. Encoding would unwrap it.
type Reveals =
  "The browser would get this Redacted value as plain text. If it should, declare the plain schema and return Redacted.value(...)";
const Key = Schema.RedactedFromValue(Schema.String);
const GetKey = Rpc.make("GetKey", { success: Key });
// @ts-expect-error
server.action(GetKey, () => Effect.succeed(Redacted.make("x")));
export const revealed: Equals<Refusal<typeof GetKey>, Reveals> = true;
class Setting extends Schema.Class<Setting>("Setting")({
  keys: Schema.Array(Schema.Struct({ value: Schema.OptionFromNullOr(Key) })),
}) {}
const GetSetting = Rpc.make("GetSetting", { success: Setting });
export const revealedInside: Equals<Refusal<typeof GetSetting>, Reveals> = true;
class BadKey extends Schema.TaggedError<BadKey>()("BadKey", { key: Key }) {}
const UseKey = Rpc.make("UseKey", { error: BadKey });
export const revealedError: Equals<Refusal<typeof UseKey>, Reveals> = true;
class KeyAuth extends RpcMiddleware.Service<KeyAuth>()("test/KeyAuth", {
  error: BadKey,
}) {}
const WithKeyAuth = Rpc.make("WithKeyAuth").middleware(KeyAuth);
export const revealedMiddlewareError: Equals<
  Refusal<typeof WithKeyAuth>,
  Reveals
> = true;

// In a payload it goes to the server, which is fine.
const SaveKey = Rpc.make("SaveKey", { payload: { key: Key } });
export const saveKey = server.action(SaveKey, ({ key }) =>
  Effect.sync(() => void Redacted.value(key)),
);

// A plain schema sends one on purpose.
const CreateKey = Rpc.make("CreateKey", { success: Schema.String });
export const createKey = server.action(CreateKey, () =>
  Effect.succeed(Redacted.value(Redacted.make("x"))),
);

// 17. Nothing hides a `Redacted` value: not depth, not a parent of the same
// shape, not an `unknown` next to it.
const inList = <S extends Schema.Top>(schema: S) =>
  Schema.Struct({ items: Schema.Array(schema) });
const Deep = Rpc.make("Deep", {
  success: inList(inList(inList(inList(inList(Key))))),
});
export const revealedDeep: Equals<Refusal<typeof Deep>, Reveals> = true;
const LikeParent = Rpc.make("LikeParent", {
  success: Schema.Struct({
    id: Schema.Int,
    child: Schema.NullOr(
      Schema.Struct({ id: Schema.Int, child: Schema.Null, key: Key }),
    ),
  }),
});
export const revealedChild: Equals<Refusal<typeof LikeParent>, Reveals> = true;
const Pair = Rpc.make("Pair", { success: Schema.Tuple([Schema.Any, Key]) });
export const revealedPair: Equals<Refusal<typeof Pair>, Reveals> = true;
const UnknownSuccess = Rpc.make("UnknownSuccess", {
  success: Schema.Unknown,
  error: BadKey,
});
export const revealedNextToUnknown: Equals<
  Refusal<typeof UnknownSuccess>,
  Reveals
> = true;

// 18. Types that refer to each other do not slow the compiler down. It would
// give up here if it followed every path through them.
type Name = `${"a" | "b" | "c" | "d"}${1 | 2 | 3 | 4}`;
interface Linked<N extends Name> {
  readonly name: N;
  readonly links: { readonly [M in Exclude<Name, N>]: Linked<M> | null };
}
export const linked: Equals<Find<Linked<"a1">, "unsendable">, never> = true;
declare const LinkedSchema: Schema.Codec<Linked<"a1">>;
export const getLinked = server.action(
  Rpc.make("GetLinked", { success: LinkedSchema }),
  () => Effect.never,
);

// 19. `restore` cannot send a `Redacted` input back.
type RestoresSecret =
  "restore would send this Redacted input back to the browser as plain text. If it should, declare the plain schema and wrap the value in the handler";
/** The reason `server.stateAction` gives for refusing `restore: [Name]`. */
type RestoreRefusal<R extends Rpc.Any, Name extends InputName<R>> = Exclude<
  keyof NonNullable<Parameters<typeof server.stateAction<R, Name>>[2]>,
  "restore"
>;
const SignIn = Rpc.make("SignIn", {
  payload: {
    name: Schema.String,
    password: Key,
    pin: Schema.optionalKey(Key),
    codes: Schema.Array(Key),
    login: Schema.Struct({ user: Schema.String, password: Key }),
  },
});
export const signIn = server.stateAction(SignIn, () => Effect.void, {
  restore: ["name"],
});
// @ts-expect-error
server.stateAction(SignIn, () => Effect.void, {
  restore: ["name", "password"],
});
export const restoresPlain: Equals<
  RestoreRefusal<typeof SignIn, "name">,
  never
> = true;
export const restoresSecret: Equals<
  RestoreRefusal<typeof SignIn, "name" | "password">,
  RestoresSecret
> = true;
export const restoresOptional: Equals<
  RestoreRefusal<typeof SignIn, "pin">,
  RestoresSecret
> = true;
export const restoresList: Equals<
  RestoreRefusal<typeof SignIn, "codes[]">,
  RestoresSecret
> = true;
export const restoresPath: Equals<
  RestoreRefusal<typeof SignIn, "login[password]">,
  RestoresSecret
> = true;
export const restoresNextToSecret: Equals<
  RestoreRefusal<typeof SignIn, "login[user]">,
  never
> = true;
// A field may be secret in one member of a union only.
const Connect = Rpc.make("Connect", {
  payload: Schema.Union([
    Schema.Struct({ by: Schema.Literal("key"), value: Key }),
    Schema.Struct({
      by: Schema.Literal("url"),
      value: Schema.String,
      note: Schema.String,
    }),
  ]),
});
export const restoresUnion: Equals<
  RestoreRefusal<typeof Connect, "value">,
  RestoresSecret
> = true;
export const restoresUnionPlain: Equals<
  RestoreRefusal<typeof Connect, "by" | "note">,
  never
> = true;
// The type does not say which field an input with another name becomes. It is
// refused if any of the renamed fields is secret.
const Renamed = Rpc.make("Renamed", {
  payload: Schema.Struct({ name: Schema.String, password: Key }).pipe(
    Schema.encodeKeys({ password: "pass_word" }),
  ),
});
export const restoresRenamed: Equals<
  RestoreRefusal<typeof Renamed, "pass_word">,
  RestoresSecret
> = true;
export const restoresNextToRenamed: Equals<
  RestoreRefusal<typeof Renamed, "name">,
  never
> = true;
// So is a path into a value whose own keys are not the ones in the form.
const Wrapped = Rpc.make("Wrapped", {
  payload: {
    set: Schema.ReadonlySet(Key),
    map: Schema.ReadonlyMap(Schema.String, Key),
    all: Schema.RedactedFromValue(Schema.Struct({ label: Schema.String })),
    option: Schema.OptionFromNullOr(
      Schema.Struct({ user: Schema.String, password: Key }),
    ),
  },
});
export const restoresInsideSecret: Equals<
  RestoreRefusal<typeof Wrapped, "all[label]">,
  RestoresSecret
> = true;
export const restoresInsideSet: Equals<
  RestoreRefusal<typeof Wrapped, "set[]">,
  RestoresSecret
> = true;
export const restoresInsideMap: Equals<
  RestoreRefusal<typeof Wrapped, "map[0][1]">,
  RestoresSecret
> = true;
export const restoresInsideOption: Equals<
  RestoreRefusal<typeof Wrapped, "option[password]">,
  RestoresSecret
> = true;

// 20. `restore` names inputs that exist, down to the last bracket.
type NoSuchInput =
  'The payload has no such input. A nested one is written "address[city]", and a list "topics[]"';
interface Reply {
  readonly text: string;
  readonly replies: ReadonlyArray<Reply>;
}
declare const ReplySchema: Schema.Codec<Reply>;
const Order = Rpc.make("Order", {
  payload: {
    name: Schema.String,
    done: Schema.Boolean,
    day: Schema.optionalKey(Schema.Date),
    labels: Schema.ReadonlySet(Schema.String),
    topics: Schema.Array(Schema.String),
    range: Schema.Tuple([Schema.Int, Schema.Int]),
    address: Schema.NullOr(Schema.Struct({ city: Schema.String })),
    items: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        tags: Schema.Array(Schema.String),
      }),
    ),
    extra: Schema.Record(Schema.String, Schema.String),
    other: Schema.Unknown,
    reply: ReplySchema,
  },
});
type OrderRefusal<Name extends InputName<typeof Order>> = RestoreRefusal<
  typeof Order,
  Name
>;
export const orderInputs: Equals<
  OrderRefusal<
    | "name"
    | "done"
    | "day"
    | "labels[]"
    | "topics[]"
    | "topics[0]"
    | "range[1]"
    | "address[city]"
    | "items[0][name]"
    | "items[0][tags][]"
    | "extra[anything]"
    | "other[a][b]"
    | "reply[replies][0][replies][1][text]"
  >,
  never
> = true;
export const misspelled: Equals<
  OrderRefusal<"address[ctiy]">,
  NoSuchInput
> = true;
export const misspelledInList: Equals<
  OrderRefusal<"items[0][nmae]">,
  NoSuchInput
> = true;
export const misspelledAmongOthers: Equals<
  OrderRefusal<"name" | "address[ctiy]">,
  NoSuchInput
> = true;
export const wholeStruct: Equals<OrderRefusal<"address">, NoSuchInput> = true;
export const listWithoutBrackets: Equals<
  OrderRefusal<"topics">,
  NoSuchInput
> = true;
export const textAsList: Equals<OrderRefusal<"name[]">, NoSuchInput> = true;
export const pastTheEnd: Equals<OrderRefusal<"range[2]">, NoSuchInput> = true;
export const textAfterBracket: Equals<
  OrderRefusal<"address[x]city]">,
  NoSuchInput
> = true;
// Effect reads dots too. One way to write a name keeps the form and `restore` alike.
// @ts-expect-error
server.stateAction(Order, () => Effect.void, { restore: ["address.city"] });
// @ts-expect-error
server.stateAction(Order, () => Effect.void, { restore: ["items[0].name"] });
