import { Effect, Schema } from "effect";
import { Rpc } from "effect/rpc";

export const SignUp = Rpc.make("SignUp", {
  payload: {
    name: Schema.String.check(
      Schema.isMinLength(3, { message: "At least 3 characters" }),
    ),
    password: Schema.String.check(
      Schema.isMinLength(8, { message: "At least 8 characters" }),
    ),
    plan: Schema.Literals(["free", "pro"]),
    // An unchecked checkbox sends nothing, so these two need a default.
    topics: Schema.Array(Schema.String).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed([])),
    ),
    newsletter: Schema.Boolean.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(false)),
    ),
  },
  success: Schema.String,
});
