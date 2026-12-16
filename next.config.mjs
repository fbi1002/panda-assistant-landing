/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Android shell loads the exported static bundle from assets/public.
  output: 'export',
  images: { unoptimized: true },
  eslint: { ignoreDuringBuilds: true },
  reactStrictMode: true,
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
};

export default nextConfig;
