import { Effect, Exit, Schema } from "effect";
import { expect, test } from "vite-plus/test";

/**
 * How `formAction` and `stateAction` read a form. The README's advice on checkboxes and multiple
 * selections rests on this table, so a change in Effect should fail here first.
 */
const decode = (
  fields: Schema.Struct.Fields,
  entries: ReadonlyArray<readonly [name: string, value: string]>,
): unknown => {
  const form = new FormData();
  for (const [name, value] of entries) form.append(name, value);
  const codec = Schema.fromFormData(
    Schema.toCodecStringTree(Schema.Struct(fields)),
  );
  // None of the fields below need services.
  const exit = Schema.decodeUnknownExit(
    codec as unknown as Schema.Codec<Record<string, unknown>, FormData>,
  )(form);
  return Exit.isSuccess(exit) ? exit.value : "invalid";
};

const Tags = { tags: Schema.Array(Schema.String) };
const TagsEnsure = { tags: Schema.ArrayEnsure(Schema.String) };

test.each([
  ["Array", Tags, ["tags", "tags"], { tags: ["0", "1"] }],
  ["Array", Tags, ["tags"], "invalid"],
  ["Array", Tags, ["tags[]"], { tags: ["0"] }],
  ["Array", Tags, ["tags[0]"], { tags: ["0"] }],
  ["Array", Tags, ["tags[]", "tags[]"], { tags: ["0", "1"] }],
  ["Array", Tags, [], "invalid"],
  ["ArrayEnsure", TagsEnsure, ["tags", "tags"], { tags: ["0", "1"] }],
  ["ArrayEnsure", TagsEnsure, ["tags"], { tags: ["0"] }],
  ["ArrayEnsure", TagsEnsure, ["tags[]"], { tags: ["0"] }],
  ["ArrayEnsure", TagsEnsure, [], "invalid"],
] as const)(
  "%s from inputs named %#: %j",
  (_label, fields, names, expected) => {
    const entries = names.map((name, i) => [name, String(i)] as const);
    expect(decode(fields, entries)).toEqual(expected);
  },
);

test("nested fields use brackets or dots", () => {
  const fields = { address: Schema.Struct({ city: Schema.String }) };
  const expected = { address: { city: "Kyoto" } };
  expect(decode(fields, [["address[city]", "Kyoto"]])).toEqual(expected);
  expect(decode(fields, [["address.city", "Kyoto"]])).toEqual(expected);
});

test("a checkbox sends its value, or nothing", () => {
  const Done = { done: Schema.Boolean };
  expect(decode(Done, [["done", "true"]])).toEqual({ done: true });
  // "on" is what a checkbox without a `value` sends.
  expect(decode(Done, [["done", "on"]])).toBe("invalid");
  expect(decode(Done, [])).toBe("invalid");
});

test("defaults cover checkboxes that send nothing", () => {
  const fields = {
    done: Schema.Boolean.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(false)),
    ),
    tags: Schema.Array(Schema.String).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed([])),
    ),
  };
  expect(decode(fields, [])).toEqual({ done: false, tags: [] });
  expect(
    decode(fields, [
      ["done", "true"],
      ["tags[]", "a"],
    ]),
  ).toEqual({ done: true, tags: ["a"] });
});
