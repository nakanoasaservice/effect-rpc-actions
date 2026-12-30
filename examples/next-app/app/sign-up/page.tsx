import { connection } from "next/server";
import { SignUpForm } from "./form.tsx";

export default async function Page() {
  await connection();
  return <SignUpForm />;
}
