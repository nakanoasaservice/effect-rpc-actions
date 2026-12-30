"use server";

import { Effect } from "effect";
import { server } from "../../lib/runtime.ts";
import { SignUp } from "./contracts.ts";

export const signUp = server.stateAction(
  SignUp,
  ({ name, plan, topics, newsletter }) =>
    Effect.succeed([name, plan, topics.join("+"), newsletter].join()),
  // Sent back when the form has a problem. The password is not.
  { restore: ["name", "plan", "topics[]", "newsletter"] },
);
