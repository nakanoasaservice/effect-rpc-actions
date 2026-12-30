import { connection } from "next/server";
import { Plain } from "./plain.tsx";

export default async function Page() {
  await connection();
  return <Plain />;
}
