import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Import boundaries from docs/architecture.md section 2. Each block names the
// folder it applies to and the imports that folder may not make. Both the
// "@/" alias and relative paths are matched, so "../storage/x" is caught too.
const UI_FRAMEWORK = ["react", "react/**", "react-dom", "react-dom/**", "next", "next/**"];
const NODE_BUILTINS = [
  "node:*",
  "fs", "fs/**", "path", "path/**", "os", "os/**", "child_process", "net", "http", "https",
  "crypto", "stream", "stream/**", "url", "worker_threads", "zlib",
];
const restrict = (group, message) => ({
  group,
  message,
});

const boundaries = [
  {
    // Pure domain engine: runs unchanged in the browser and in jobs/.
    files: ["src/core/**/*.{ts,tsx}"],
    ignores: ["src/core/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          restrict(
            [
              "@/storage", "@/storage/**", "**/storage", "**/storage/**",
              "@/features", "@/features/**", "**/features/**",
              "@/components", "@/components/**", "**/components/**",
              "@/app", "@/app/**", "**/app/**",
              "@/lib/**", "**/jobs/**",
              ...UI_FRAMEWORK,
              ...NODE_BUILTINS,
            ],
            "src/core may import only src/core and zod (architecture section 2).",
          ),
        ],
      }],
    },
  },
  {
    // The GitHub client, IndexedDB and sync layer. Depends on core only.
    files: ["src/storage/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          restrict(
            [
              "@/features", "@/features/**", "**/features/**",
              "@/components", "@/components/**", "**/components/**",
              "@/app", "@/app/**", "**/app/**",
              ...UI_FRAMEWORK,
            ],
            "src/storage may import only src/core (architecture section 2).",
          ),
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
          restrict(
            [
              "@/storage/github", "@/storage/idb", "@/storage/sync", "@/storage/merge",
              "@/storage/treeDiff", "@/storage/fake", "@/storage/paths",
              "**/storage/github", "**/storage/idb", "**/storage/sync", "**/storage/merge",
              "**/storage/treeDiff", "**/storage/fake", "**/storage/paths",
              "@/app", "@/app/**", "**/app/**",
            ],
            "src/features may import src/core, the NookiStore interface and src/components only.",
          ),
        ],
      }],
    },
  },
  {
    // Design system: nothing app-specific.
    files: ["src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          restrict(
            [
              "@/core", "@/core/**", "**/core/**",
              "@/storage", "@/storage/**", "**/storage/**",
              "@/features", "@/features/**", "**/features/**",
              "@/app", "@/app/**", "**/app/**",
            ],
            "src/components must stay app-agnostic (architecture section 2).",
          ),
        ],
      }],
    },
  },
  {
    // Routes: thin wrappers around features and components.
    files: ["src/app/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          restrict(
            [
              "@/core", "@/core/**", "**/core/**",
              "@/storage", "@/storage/**", "**/storage/**",
            ],
            "src/app routes import src/features and src/components only (architecture section 2).",
          ),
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
              "@/storage", "@/storage/**", "**/storage/**",
              "@/features", "@/features/**", "**/features/**",
              "@/components", "@/components/**", "**/components/**",
              "@/app", "@/app/**", "**/app/**",
              ...UI_FRAMEWORK,
            ],
            "jobs/ may import src/core and Node only (architecture section 2).",
          ),
        ],
      }],
    },
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...boundaries,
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
