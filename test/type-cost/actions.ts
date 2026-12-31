/** Uses each function of the library. Its types are what the test measures. */
import { Effect, Layer } from "effect";
import * as ActionClient from "../../src/client-effect.ts";
import * as ActionServer from "../../src/server.ts";
import * as Contracts from "./contracts.ts";

declare const layer: Layer.Layer<Contracts.Auth>;
const server = ActionServer.make(layer);
const handler = () => Effect.never;

export const getUser = server.action(Contracts.GetUser, handler);
export const getTask = server.action(Contracts.GetTask, handler);
export const getProject = server.action(Contracts.GetProject, handler);
export const listProjects = server.action(Contracts.ListProjects, handler);
export const addTask = server.action(Contracts.AddTask, handler);
export const addComment = server.action(Contracts.AddComment, handler);
export const removeTask = server.action(Contracts.RemoveTask, handler);
export const renameProject = server.stateAction(
  Contracts.RenameProject,
  handler,
  { restore: ["name"] },
);

export const ownerName = async () => {
  const result = await getProject({ id: 1 });
  return result._tag === "Success"
    ? result.value.owner.name
    : result.error._tag;
};

export const project = ActionClient.make(
  Contracts.GetProject,
  getProject,
)({ id: 1 }).pipe(Effect.map(({ owner }) => owner.name));
