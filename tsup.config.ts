import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "adapters/firebase": "src/adapters/firebase.ts",
      "adapters/github": "src/adapters/github.ts",
      "presets/index": "src/presets/index.ts",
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
  },
  {
    entry: {
      "react/index": "src/react/index.ts",
    },
    format: ["esm", "cjs"],
    dts: true,
    sourcemap: true,
    clean: false,
    banner: {
      js: '"use client";',
    },
    external: [
      "react",
      "react-dom",
      "firebase",
      "firebase/firestore",
      "firebase-admin",
      "firebase-admin/firestore",
    ],
  },
]);
