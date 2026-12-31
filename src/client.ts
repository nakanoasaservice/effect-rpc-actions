/**
 * The light client. This file is the whole of what it adds to a page, so it
 * must not import anything from `effect`, not even indirectly.
 */

/** One validation problem, and where it is in the input. */
export interface Issue {
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
}

/**
 * Groups the messages of an `InvalidInput` error by field.
 *
 * Nested fields are joined with dots, as in `"tags.1"`. Problems with the input
 * as a whole are under `""`.
 */
export const fieldErrors = (error: {
  readonly issues: ReadonlyArray<Issue>;
}): Partial<Record<string, ReadonlyArray<string>>> => {
  // No prototype: field names come from the client, and "constructor" is one.
  const out: Record<string, Array<string>> = Object.create(null);
  for (const issue of error.issues) {
    (out[issue.path.join(".")] ??= []).push(issue.message);
  }
  return out;
};
