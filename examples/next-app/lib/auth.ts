// Shared by every feature that needs a signed-in user.
import { Context, Schema } from "effect";
import { RpcMiddleware } from "effect/rpc";

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
) {}

export class CurrentUser extends Context.Service<
  CurrentUser,
  { readonly id: string }
>()("app/CurrentUser") {}

export class Auth extends RpcMiddleware.Service<
  Auth,
  { provides: CurrentUser }
>()("app/Auth", { error: Unauthorized }) {}
