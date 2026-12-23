import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Files read at runtime with fs: the seed corpus and the recorded example runs.
  outputFileTracingIncludes: { "/**": ["./corpus/**", "./examples/**"] },
  cacheComponents: true,
  partialPrefetching: true,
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
