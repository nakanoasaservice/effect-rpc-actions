import { signOut } from "./actions.ts";

// A Server Component: the form has no result to show, so it needs no state.
export default function Page() {
  return (
    <form action={signOut} id="form">
      <button>Sign out</button>
    </form>
  );
}
