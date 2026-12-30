import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";

const src = new URL("../src/", import.meta.url);
const files = readdirSync(src);
const read = (file: string) => readFileSync(new URL(file, src), "utf8");

test("the light client imports nothing", () => {
  // Stronger than "nothing from effect": a relative import could bring it in.
  expect(read("client.ts")).not.toMatch(/\bimport\b[^;]*["']/);
  expect(read("client.ts")).not.toMatch(/\bfrom\s*["']/);
});

test("only contract.ts touches effect/rpc", () => {
  const users = files.filter((file) => read(file).includes('"effect/rpc"'));
  expect(users).toEqual(["contract.ts"]);
});
