import { connection } from "next/server";
import { RenameForm } from "./form.tsx";

export default async function Page() {
  await connection();
  return <RenameForm id={42} />;
}
