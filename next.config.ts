import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Do not let `next dev` write an AGENTS.md into the project: agentRules covers the docs block and
  // agentUpgrade the separate upgrade-reminder block, which would otherwise still create the file.
  agentRules: false,
  experimental: { agentUpgrade: false },
  serverExternalPackages: ["mongodb"],
};

export default nextConfig;
