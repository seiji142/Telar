import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Playwright and its browser automation layer must stay outside the bundler:
  // they load native binaries and resolve paths relative to their own install.
  // ESLint and its parser/plugin load rules from disk the same way: the static
  // jsx-a11y check runs in the server process, not inside the bundle.
  serverExternalPackages: [
    "playwright-core",
    "@axe-core/playwright",
    "eslint",
    "eslint-plugin-jsx-a11y",
    "@typescript-eslint/parser",
  ],
};

export default nextConfig;
