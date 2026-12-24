import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // O driver mongodb só corre no servidor; não entra no bundle do browser.
  serverExternalPackages: ['mongodb'],
  poweredByHeader: false,
  // O build leva só o necessário para correr (.next/standalone), para a imagem Docker (deploy/comgo).
  output: 'standalone',
  async headers() {
    return [
      {
        source: '/:caminho*',
        headers: [
          // A senha de entrada vem no endereço (/api/auth/entrada?t=...): nunca sai para outro site pelo Referer.
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
};

export default nextConfig;
