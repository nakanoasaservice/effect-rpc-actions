"use client";

import { fieldErrors } from "@nakanoaas/effect-rpc-actions/client";
import { useActionState } from "react";
import { signUp } from "../actions.ts";

const topics = ["effect", "nextjs", "react"];

export function SignUpForm() {
  const [state, action, pending] = useActionState(signUp, null);
  const failure = state?._tag === "Failure" ? state : undefined;
  const values = failure?.values;
  const errors =
    failure?.error._tag === "InvalidInput" ? fieldErrors(failure.error) : {};

  return (
    <form action={action} id="form">
      <input name="name" defaultValue={values?.name} />
      <output id="name-error">{errors["name"]?.[0]}</output>

      <input name="password" type="password" />
      <output id="password-error">{errors["password"]?.[0]}</output>

      {/* React resets a <select> to its first default, whatever `defaultValue`
          is by then. A new `key` makes it start over with the restored one. */}
      <select
        key={values?.plan}
        name="plan"
        defaultValue={values?.plan ?? "free"}
      >
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>

      {topics.map((topic) => (
        <label key={topic}>
          <input
            type="checkbox"
            name="topics[]"
            value={topic}
            defaultChecked={values?.["topics[]"]?.includes(topic) ?? false}
          />
          {topic}
        </label>
      ))}

      <label>
        <input
          type="checkbox"
          name="newsletter"
          value="true"
          defaultChecked={values?.newsletter === "true"}
        />
        newsletter
      </label>

      <button disabled={pending}>Sign up</button>
      <output id="out">
        {state?._tag === "Success" && `ok:${state.value}`}
      </output>
    </form>
  );
}
