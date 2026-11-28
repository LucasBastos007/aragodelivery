// Mudanças que o cliente pediu pelo chat de suporte (acrescentar, tirar, trocar, observação) — 28/11/2026.
//   GET                          → pedidos de mudança esperando resposta desta loja
//   POST { id, aceitar: bool }   → loja aceita ou recusa; o cliente recebe a resposta no chat
export const dynamic = "force-dynamic"
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { requireLoja, unauthorized } from "@/lib/session"
import { lojaRespondeu } from "@/lib/suporteRobo"

const sbAdmin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })

export async function GET(req: NextRequest) {
  const s = requireLoja(req); if (!s) return unauthorized()
  const sb = sbAdmin()
  const desde = new Date(Date.now() - 3 * 3600000).toISOString()
  const { data, error } = await sb.from("suporte_alteracoes").select("id, pedido_id, tipo, descricao, valor, criado_em, pedido:pedidos(codigo, status, nome_cliente)").eq("loja_id", s.loja_id).eq("status", "aguardando_loja").gte("criado_em", desde).order("criado_em")
  if (error) return NextResponse.json({ alteracoes: [] })
  return NextResponse.json({ alteracoes: data ?? [] })
}

export async function POST(req: NextRequest) {
  const s = requireLoja(req); if (!s) return unauthorized()
  const b = await req.json().catch(() => ({}))
  if (!b.id || typeof b.aceitar !== "boolean") return NextResponse.json({ error: "dados incompletos" }, { status: 400 })
  const r = await lojaRespondeu(sbAdmin(), String(b.id), s.loja_id, b.aceitar)
  return NextResponse.json(r, { status: r.ok ? 200 : 409 })
}
