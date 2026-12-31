/** Contracts as an app has them: large types that share other types. */
import { Schema } from "effect";
import { Rpc, RpcMiddleware } from "effect/rpc";
// Not used here. It is what `actions.ts` loads, so it does not count as a cost.
import "../../src/server.ts";
import "../../src/client-effect.ts";

class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  {},
) {}
export class Auth extends RpcMiddleware.Service<Auth>()("Auth", {
  error: Unauthorized,
}) {}
class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.Int,
}) {}

class User extends Schema.Class<User>("User")({
  id: Schema.Int,
  name: Schema.String,
  email: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}
class Comment extends Schema.Class<Comment>("Comment")({
  id: Schema.Int,
  author: User,
  text: Schema.String,
  likes: Schema.Array(User),
  editedAt: Schema.OptionFromNullOr(Schema.Date),
}) {}
class Task extends Schema.Class<Task>("Task")({
  id: Schema.Int,
  title: Schema.String,
  assignee: Schema.NullOr(User),
  comments: Schema.Array(Comment),
  labels: Schema.ReadonlyMap(Schema.String, Schema.String),
}) {}
class Project extends Schema.Class<Project>("Project")({
  id: Schema.Int,
  name: Schema.String,
  owner: User,
  tasks: Schema.Array(Task),
  pinned: Schema.OptionFromNullOr(Task),
}) {}
const id = { id: Schema.Int };
export const GetUser = Rpc.make("GetUser", {
  payload: id,
  success: User,
  error: NotFound,
}).middleware(Auth);
export const GetTask = Rpc.make("GetTask", {
  payload: id,
  success: Task,
  error: NotFound,
}).middleware(Auth);
export const GetProject = Rpc.make("GetProject", {
  payload: id,
  success: Project,
  error: NotFound,
}).middleware(Auth);
export const ListProjects = Rpc.make("ListProjects", {
  success: Schema.Array(Project),
}).middleware(Auth);
export const RenameProject = Rpc.make("RenameProject", {
  payload: { id: Schema.Int, name: Schema.String },
  success: Project,
  error: NotFound,
}).middleware(Auth);
export const AddTask = Rpc.make("AddTask", {
  payload: { projectId: Schema.Int, title: Schema.String },
  success: Schema.Struct({ project: Project, task: Task }),
  error: NotFound,
}).middleware(Auth);
export const AddComment = Rpc.make("AddComment", {
  payload: { taskId: Schema.Int, text: Schema.String },
  success: Schema.Struct({ task: Task, comment: Comment }),
  error: NotFound,
}).middleware(Auth);
export const RemoveTask = Rpc.make("RemoveTask", {
  payload: id,
  error: NotFound,
}).middleware(Auth);
