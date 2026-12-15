/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/api/tenders": ["./data/latest.json", "./data/subjects.json"],
  },
};

export default nextConfig;
