import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Playwright and its browser automation layer must stay outside the bundler:
  // they load native binaries and resolve paths relative to their own install.
  serverExternalPackages: ["playwright-core", "@axe-core/playwright"],
};

export default nextConfig;
