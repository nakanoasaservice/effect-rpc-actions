import { Effect, Layer, Result } from "effect";
import { FetchHttpClient, Headers, HttpRouter, HttpServer } from "effect/http";
import {
  RpcClient,
  RpcGroup,
  RpcSerialization,
  RpcServer,
  RpcTest,
} from "effect/rpc";
import { expect, test, vi } from "vite-plus/test";
import {
  AuthLive,
  CreateTodo,
  CurrentUser,
  Todo,
  Unauthorized,
} from "./fixtures.ts";

vi.mock("server-only", () => ({}));

/** A contract and handler written for an action also work without Next.js. */
const group = RpcGroup.make(CreateTodo);
const handlers = group.toLayer({
  CreateTodo: Effect.fnUntraced(function* ({ title }) {
    const user = yield* CurrentUser;
    return new Todo({
      id: 1,
      title: `${user.id}: ${title}`,
      createdAt: new Date(0),
    });
  }),
});
const expected = new Todo({
  id: 1,
  title: "alice: hello",
  createdAt: new Date(0),
});

test("in a test, with RpcTest", async () => {
  const call = (cookie: string) =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(group);
      return yield* client.CreateTodo(
        { title: "hello" },
        { headers: Headers.fromInput({ cookie }) },
      );
    }).pipe(
      Effect.scoped,
      Effect.provide([handlers, AuthLive]),
      Effect.result,
      Effect.runPromise,
    );
  expect(await call("user=alice")).toEqual(Result.succeed(expected));
  expect(await call("")).toEqual(Result.fail(new Unauthorized()));
});

test("over HTTP, with RpcServer", async () => {
  const { handler, dispose } = HttpRouter.toWebHandler(
    RpcServer.layerHttp({ group, path: "/rpc", protocol: "http" }).pipe(
      Layer.provide([handlers, AuthLive, RpcSerialization.layerJson]),
      Layer.provideMerge(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
  const call = (cookie: string) =>
    Effect.gen(function* () {
      const client = yield* RpcClient.make(group);
      return yield* client.CreateTodo(
        { title: "hello" },
        { headers: Headers.fromInput({ cookie }) },
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        RpcClient.layerProtocolHttp({ url: "http://localhost/rpc" }).pipe(
          Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
        ),
      ),
      Effect.provideService(FetchHttpClient.Fetch, (input, init) =>
        handler(new Request(input, init)),
      ),
      Effect.result,
      Effect.runPromise,
    );
  expect(await call("user=alice")).toEqual(Result.succeed(expected));
  expect(await call("")).toEqual(Result.fail(new Unauthorized()));
  await dispose();
});
