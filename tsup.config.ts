import { readFileSync, writeFileSync } from "node:fs";
import { defineConfig } from "tsup";

function prependUseClient(filePath: string) {
  const content = readFileSync(filePath, "utf8");
  if (!content.startsWith('"use client"')) {
    writeFileSync(filePath, `"use client";\n${content}`, "utf8");
  }
}

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "adapters/firebase": "src/adapters/firebase.ts",
      "adapters/github": "src/adapters/github.ts",
      "adapters/http": "src/adapters/http.ts",
      "adapters/node": "src/adapters/node.ts",
      "presets/index": "src/presets/index.ts",
      "plugins/index": "src/plugins/index.ts",
      "react/index": "src/react/index.ts",
      "server/index": "src/server/index.ts",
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
      "firebase-admin/app",
      "firebase-admin/firestore",
    ],
    async onSuccess() {
      prependUseClient("dist/react/index.js");
      prependUseClient("dist/react/index.cjs");
    },
  },
  {
    entry: {
      "server/client": "src/server/standalone-client.tsx",
    },
    format: ["iife"],
    platform: "browser",
    dts: false,
    sourcemap: true,
    clean: false,
    noExternal: [/.*/],
    define: {
      "process.env.NODE_ENV": '"production"',
    },
  },
]);
