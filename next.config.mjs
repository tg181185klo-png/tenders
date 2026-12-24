/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/api/tenders": ["./data/archive/**", "./data/latest.json", "./data/subjects.json"],
  },
};

export default nextConfig;
