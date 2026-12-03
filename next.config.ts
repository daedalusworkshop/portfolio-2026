import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: '/zinemaker', destination: '/zinemaker/index.html' },
      { source: '/zinemaker/install', destination: '/zinemaker/install/index.html' },
      { source: '/poetry-class', destination: '/poetry-class/index.html' },
      { source: '/poetry-class/screen', destination: '/poetry-class/screen.html' },
      { source: '/poetry-class/control', destination: '/poetry-class/control.html' },
      { source: '/poetry-class/export', destination: '/poetry-class/export.html' },
      { source: '/poetry-class/sim', destination: '/poetry-class/sim.html' },
    ]
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: '*.public.blob.vercel-storage.com' },
    ],
  },
}

export default nextConfig
