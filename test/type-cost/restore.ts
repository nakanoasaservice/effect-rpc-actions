/** Restores inputs with long names. The types that check them are measured. */
import { Effect, Layer } from "effect";
import * as ActionServer from "../../src/server.ts";
import * as Forms from "./forms.ts";

const server = ActionServer.make(Layer.empty);
const handler = () => Effect.never;

export const saveLinked = server.stateAction(Forms.SaveLinked, handler, {
  restore: ["first[text]", "first[links][b2][links][c3][text]"],
});
export const placeOrder = server.stateAction(Forms.PlaceOrder, handler, {
  restore: [
    "customer[name]",
    "customer[address][city]",
    "customer[address][zip]",
    "items[0][name]",
    "items[0][count]",
    "items[0][tags][]",
  ],
});
