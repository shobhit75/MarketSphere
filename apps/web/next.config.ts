import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@marketsphere/contracts"],
  poweredByHeader: false,
};

export default nextConfig;
