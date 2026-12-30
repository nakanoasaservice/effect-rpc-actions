import { defineConfig, type UserConfig } from "vite-plus";

const generated = ["dist/**", "**/.next/**", "**/next-env.d.ts"];

const config: UserConfig = defineConfig({
  pack: {
    entry: [
      "src/index.ts",
      "src/server.ts",
      "src/client.ts",
      "src/client-effect.ts",
    ],
    outDir: "dist",
    format: ["esm"],
    platform: "neutral",
    target: "es2022",
    dts: true,
  },
  test: { include: ["test/**/*.test.ts"] },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: [...generated],
  },
  fmt: {
    printWidth: 80,
    ignorePatterns: [...generated, "pnpm-lock.yaml"],
  },
});

export default config;
