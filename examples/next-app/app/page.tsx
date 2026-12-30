import { connection } from "next/server";
import { log, runtime, TodoRepo } from "../lib/runtime.ts";
import { Client } from "./client.tsx";

export default async function Page() {
  await connection();
  const count = await runtime.runPromise(TodoRepo.use((repo) => repo.count));
  return (
    <>
      <p id="count">{count}</p>
      <pre id="log">{log.join(",")}</pre>
      <Client />
    </>
  );
}
