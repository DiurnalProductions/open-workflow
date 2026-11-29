import { readFileSync, writeFileSync } from "node:fs";
import { defineConfig } from "tsup";

function prependUseClient(filePath: string) {
  const content = readFileSync(filePath, "utf8");
  if (!content.startsWith('"use client"')) {
    writeFileSync(filePath, `"use client";\n${content}`, "utf8");
  }
}

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "adapters/firebase": "src/adapters/firebase.ts",
    "adapters/github": "src/adapters/github.ts",
    "presets/index": "src/presets/index.ts",
    "react/index": "src/react/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  external: [
    "react",
    "react-dom",
    "firebase",
    "firebase/firestore",
    "firebase-admin",
    "firebase-admin/firestore",
  ],
  async onSuccess() {
    prependUseClient("dist/react/index.js");
    prependUseClient("dist/react/index.cjs");
  },
});
