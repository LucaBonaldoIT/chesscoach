import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Pi runs this as a single container, so the server bundle ships with
  // only the dependencies it actually traced.
  output: "standalone",

  cacheComponents: true,
  partialPrefetching: true,

  // Both of these are native or self-loading and must not be bundled:
  // better-sqlite3 is a compiled addon, and stockfish resolves its own engine
  // files relative to its package directory at runtime.
  serverExternalPackages: ["better-sqlite3", "stockfish"],

  // `serverExternalPackages` copies whole packages into the standalone output,
  // and stockfish ships five engines totalling 200MB. Only the small ones are
  // any use here, so the two 95MB builds are dropped: setting
  // STOCKFISH_FLAVOR to "full" or "single" works from a source checkout but
  // not from the Docker image.
  outputFileTracingExcludes: {
    "/**": [
      "./node_modules/stockfish/bin/stockfish-19.wasm",
      "./node_modules/stockfish/bin/stockfish-19.js",
      "./node_modules/stockfish/bin/stockfish-19-single.wasm",
      "./node_modules/stockfish/bin/stockfish-19-single.js",
    ],
  },

  outputFileTracingIncludes: {
    "/**": [
      // The bundled Lichess slice, imported into SQLite on first run.
      "./assets/lichess-slice.csv.gz",
      "./node_modules/stockfish/index.js",
      "./node_modules/stockfish/package.json",
      "./node_modules/stockfish/scripts/**",
      // Only the small single-threaded builds. The full engine is 94MB of wasm
      // and is far stronger than this app has any use for; set
      // STOCKFISH_FLAVOR to one of these names, or mount your own file.
      "./node_modules/stockfish/bin/stockfish-19-lite-single.js",
      "./node_modules/stockfish/bin/stockfish-19-lite-single.wasm",
      "./node_modules/stockfish/bin/stockfish-19-lite.js",
      "./node_modules/stockfish/bin/stockfish-19-lite.wasm",
      "./node_modules/stockfish/bin/stockfish-19-asm.js",
    ],
  },

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
