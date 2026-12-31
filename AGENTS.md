# AGENTS.md

Serve `effect/rpc` contracts as Next.js Server Actions. This library owns only the boundary between Effect and Next.js.

## Language

- Code comments, README, issues, pull requests, and commit messages: English.
- Conversation with the maintainer: Japanese.

## Rules

- The `./client` entry (the light client) must never import a value from `effect`. Type-only imports are fine. CI checks the built page for this.
- Keep every use of `effect/rpc` internals in one file. The module is marked `@stability unstable`.
- The wire format is the schema's `Encoded` type. Do not wrap it in `toCodecJson`: that erases the types the light client relies on.
- Expected failures travel in the result. Defects are thrown to Next.js. Never serialize a defect to the client.
- Treat every action argument as untrusted, including the previous state passed by `useActionState`.
- Do not add React hooks without asking.
- Do not trust memory for Effect v4 or Next.js 16 APIs. Read `node_modules/effect/AGENTS.md`, `node_modules/effect/ai-docs/`, and `node_modules/next/dist/docs/`.

## Verify

- `vp pack` first: the example imports the built package, so its types come from `dist/`.
- `vp check` (format, lint, types). `test/types.ts` holds the type-level tests.
- `vp test run`. `test/type-cost.test.ts` limits how much work the types give the compiler. If it fails, look for a type that is computed again for every path that leads to it, before you raise the limit.
- `node test/e2e/run.ts` packs the tarball, installs it in a copy of `examples/next-app`, and drives it with Google Chrome under `next start` and `next dev`. To try other versions: `E2E_VERSIONS="next@16.1.0 effect@4.2.0" node test/e2e/run.ts`.
- `E2E_FRAMEWORK=vinext node test/e2e/run.ts` does the same with vinext, on Node.js and in the local Cloudflare Workers runtime. The versions are in `test/e2e/overlays/*/package.json`. Update them by hand.

After changing any `uses:` in a workflow, run `gh actions-lock` (extension `github/gh-actions-lock`) and commit `actions.lock`.

`vite-plus` in `package.json` and the `vite` override in `pnpm-workspace.yaml` move together. Update both by hand.

The local Workers runtime is more forgiving than the real one. After changing how services are built or shared, send concurrent first requests to a real deployment too.

## Releases

Do not publish, push release tags, or change repository visibility unless asked.
