import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { builtinModules } from "node:module";

// Import boundaries from docs/architecture.md section 2. Each block names the folder it applies to and the
// imports that folder may not make. Both the "@/" alias and the relative forms ("../storage/x") are matched.
// Under src/core the folder name "domain" is a real sub-folder, so "@/domain" (the retired shim) is only
// blocked in its alias form.
const UI_FRAMEWORK = ["react", "react/**", "react-dom", "react-dom/**", "next", "next/**"];

// Every Node built-in, bare and with the node: scheme. Exact names go in `paths`, the scheme in `patterns`.
const NODE_BUILTIN_PATHS = [...new Set(builtinModules.flatMap((m) => [{ name: m }, { name: `node:${m}` }]))].map((p) => ({
  ...p,
  message: "Node built-ins are not available in the browser; src/core, src/storage, src/components and src/app run there.",
}));
const NODE_SCHEME = "node:*";

/** "@/x", "@/x/**", and the relative forms "../x", "../../x/y". */
const layer = (name) => [`@/${name}`, `@/${name}/**`, `**/${name}`, `**/${name}/**`];
/** Only the alias forms of a retired folder. */
const retired = (name) => [`@/${name}`, `@/${name}/**`];
const restrict = (group, message, extra = {}) => ({ group, message, ...extra });

const SHIM_GROUP = [...retired("data"), ...retired("domain")];
const SHIM_MESSAGE = "The sample-data shims (@/data, @/domain) are gone: read the dataset through useDataset() and import types from @/core/domain/types.";
const shims = restrict(SHIM_GROUP, SHIM_MESSAGE);
const NO_UP = ["../*", "../**"];
// The app never imports the Node jobs, whatever the path form. Code both need lives in src/core. A later
// "no-restricted-imports" block replaces an earlier one, so every src/ block below repeats this.
const noJobs = restrict(["**/jobs", "**/jobs/**"], "src/ must not import jobs/: put shared code in src/core (architecture section 2).");

const boundaries = [
  {
    // Everything under src/, including folders and tests that no block below covers.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [noJobs] }],
    },
  },
  {
    // Pure domain engine: runs unchanged in the browser and in jobs/.
    files: ["src/core/**/*.{ts,tsx}"],
    ignores: ["src/core/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: NODE_BUILTIN_PATHS,
        patterns: [
          noJobs,
          restrict(
            [
              ...layer("storage"),
              ...layer("features"),
              ...layer("components"),
              ...layer("app"),
              ...layer("lib"),
              ...UI_FRAMEWORK,
              NODE_SCHEME,
            ],
            "src/core may import only src/core and zod (architecture section 2).",
          ),
          shims,
          restrict(layer("data"), "src/core has no data folder: sample data lives in src/core/testing/sample and is read through the store."),
        ],
      }],
    },
  },
  {
    // The GitHub client, IndexedDB and sync layer. Depends on core only.
    files: ["src/storage/**/*.{ts,tsx}"],
    ignores: ["src/storage/**/*.test.ts", "src/storage/testing/**"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: NODE_BUILTIN_PATHS,
        patterns: [
          noJobs,
          restrict(
            [
              ...layer("features"),
              ...layer("components"),
              ...layer("app"),
              ...layer("lib"),
              ...UI_FRAMEWORK,
              NODE_SCHEME,
            ],
            "src/storage may import only src/core (architecture section 2).",
          ),
          shims,
          restrict(layer("data"), "src/storage may import only src/core (architecture section 2)."),
        ],
      }],
    },
  },
  {
    // Feature screens: core, the store interface and components only.
    files: ["src/features/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          noJobs,
          restrict(
            [
              "@/storage/github", "@/storage/idb", "@/storage/sync", "@/storage/merge",
              "@/storage/treeDiff", "@/storage/fake", "@/storage/paths",
              "**/storage/github", "**/storage/idb", "**/storage/sync", "**/storage/merge",
              "**/storage/treeDiff", "**/storage/fake", "**/storage/paths",
              ...layer("app"),
            ],
            "src/features may import src/core, the NookiStore interface and src/components only; screens get data from useDataset().",
          ),
          shims,
        ],
      }],
    },
  },
  {
    // Components: no climbing out of the folder by relative path, no storage, no routes, no Node.
    // Type-only imports from src/core are allowed (props are typed with the domain types).
    files: ["src/components/**/*.{ts,tsx}"],
    ignores: ["src/components/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: NODE_BUILTIN_PATHS,
        patterns: [
          noJobs,
          restrict(["@/core", "@/core/**", "**/core/**"], "src/components may import src/core types only (import type).", { allowTypeImports: true }),
          restrict(
            [
              ...layer("storage"),
              ...layer("features"),
              ...layer("app"),
              ...NO_UP,
              NODE_SCHEME,
            ],
            "src/components import by the @/ alias, and never storage, features or routes (architecture section 2).",
          ),
          shims,
        ],
      }],
    },
  },
  {
    // Routes: thin wrappers around features. No data layers, no relative climbing, no Node.
    files: ["src/app/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: NODE_BUILTIN_PATHS,
        patterns: [
          noJobs,
          restrict(
            [
              "@/core", "@/core/**", "**/core/**",
              ...layer("storage"),
              ...NO_UP,
              NODE_SCHEME,
            ],
            "src/app routes import src/features and src/components only (architecture section 2).",
          ),
          shims,
        ],
      }],
    },
  },
  {
    // Node jobs: core and Node only; no UI, no browser storage layer.
    files: ["jobs/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          restrict(
            [
              ...layer("storage"),
              ...layer("features"),
              ...layer("components"),
              ...layer("app"),
              ...UI_FRAMEWORK,
            ],
            "jobs/ may import src/core and Node only (architecture section 2).",
          ),
        ],
      }],
    },
  },
];

// Architecture S1: React escaping only. No raw HTML sinks and no string-to-code anywhere in the app or the jobs.
const HTML_SINK = "Raw HTML sinks are banned (architecture S1): render text through React.";
const security = {
  files: ["src/**/*.{ts,tsx}", "jobs/**/*.ts"],
  // Tests feed hostile strings on purpose (javascript: URLs) and run the shipped inline script text.
  ignores: ["**/*.test.ts", "**/testing/**"],
  rules: {
    "react/no-danger": "error",
    "no-eval": "error",
    "no-implied-eval": "error",
    "no-new-func": "error",
    "no-script-url": "error",
    "no-restricted-properties": ["error",
      ...["innerHTML", "outerHTML"].map((property) => ({ property, message: HTML_SINK })),
      ...["insertAdjacentHTML", "createContextualFragment"].map((property) => ({ property, message: HTML_SINK })),
      ...["write", "writeln"].map((property) => ({ object: "document", property, message: HTML_SINK })),
    ],
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...boundaries,
  security,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    ".claude/**",
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
