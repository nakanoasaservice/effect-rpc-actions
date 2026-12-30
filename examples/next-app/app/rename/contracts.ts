import { Schema } from "effect";
import { Rpc } from "effect/rpc";

export const RenameTodo = Rpc.make("RenameTodo", {
  payload: {
    id: Schema.Int,
    title: Schema.String.check(Schema.isMinLength(3)),
  },
  success: Schema.String,
});
