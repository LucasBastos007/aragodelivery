import type { NextConfig } from "next"

const securityHeaders = [
  // Impede clickjacking — página não pode ser colocada em iframe de outro domínio
  { key: "X-Frame-Options", value: "DENY" },
  // Impede MIME-type sniffing
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Limita informação de referer ao origin
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Força HTTPS por 1 ano (ativar só após confirmar HTTPS em produção)
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // Desativa permissões de câmera/microfone desnecessárias; geolocation só com permissão
  { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), usb=()" },
  // DNS prefetch para performance
  { key: "X-DNS-Prefetch-Control", value: "on" },
]

const nextConfig: NextConfig = {
  // Esconde o header X-Powered-By: Next.js para não vazar tecnologia
  poweredByHeader: false,

  // só vale no "next dev": deixa abrir o app local pelo celular na mesma rede Wi-Fi
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "*.local"],

  // puppeteer-core/@sparticuz/chromium não podem ser empacotados pelo bundler do
  // Next.js — eles carregam arquivos não-JS (o binário do Chromium) via require
  // dinâmico, que o bundler não rastreia. Sem isso, a função de
  // /api/cron/fechamento-diario falha em produção com "Cannot find module" mesmo com o
  // pacote instalado (achado real, 2026-09-18 — tentei antes com playwright-core, que
  // carregava mas dava "spawn ETXTBSY" ao lançar o Chromium do sparticuz; puppeteer-core
  // é a combinação oficialmente documentada/testada pelo @sparticuz/chromium).
  // serverExternalPackages faz o Next tratar como módulo Node nativo em vez de
  // bundlar, e outputFileTracingIncludes força a inclusão completa dos pacotes na
  // função dessa rota (o file tracing sozinho não detectava tudo).
  serverExternalPackages: ["puppeteer-core", "@sparticuz/chromium"],
  outputFileTracingIncludes: {
    "/api/cron/fechamento-diario/route": ["./node_modules/puppeteer-core/**", "./node_modules/@sparticuz/chromium/**"],
    // relatório semanal (sexta 9h) gera os mesmos PDFs — precisa do mesmo Chromium
    "/api/cron/relatorio-semanal/route": ["./node_modules/puppeteer-core/**", "./node_modules/@sparticuz/chromium/**"],
  },

  async headers() {
    return [
      {
        // Security headers em todas as rotas
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        // sw.js nunca deve ser cacheado — browser precisa buscar a versão mais recente
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        // manifest.json também sempre fresco
        source: "/manifest.json",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ]
  },
}

export default nextConfig
