/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/api/tenders": ["./data/latest.json"],
  },
};

export default nextConfig;
