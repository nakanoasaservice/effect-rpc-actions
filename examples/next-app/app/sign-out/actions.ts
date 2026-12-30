"use server";

import { redirectOnSuccess } from "@nakanoaas/effect-rpc-actions/server";
import { Effect } from "effect";
import { cookies } from "next/headers";
import { server } from "../../lib/runtime.ts";
import { SignOut } from "./contracts.ts";

export const signOut = server.formAction(
  SignOut,
  Effect.fn(function* () {
    const jar = yield* Effect.promise(() => cookies());
    yield* Effect.sync(() => jar.delete("user"));
    yield* redirectOnSuccess("/result");
  }),
);
