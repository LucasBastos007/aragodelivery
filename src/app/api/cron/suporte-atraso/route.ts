// Aviso de atraso antes do cliente reclamar (pedido do Lucas, 28/11/2026). A cada 3 minutos:
// pedido em andamento que passou 5 min da previsão e ainda não recebeu aviso → o robô escreve no
// chat do cliente ("vi que seu pedido está atrasando, nossa equipe já está vendo") e manda push.
// Um aviso só por pedido. Também avisa o admin.
export const dynamic = "force-dynamic"
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { entregaMax } from "@/lib/tempoEntrega"
import { chovendo, falar, pushCliente, type Conversa } from "@/lib/suporteRobo"
import { enviarPushAdmin } from "@/lib/pushAdmin"

const ANDAMENTO = ["pendente", "aceito", "preparando", "pronto", "aguardando_aceite", "indo_para_loja", "na_loja", "coletado", "em_rota"]
const FOLGA_MIN = 5

export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: "não autorizado" }, { status: 401 })
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
  const desde = new Date(Date.now() - 4 * 3600000).toISOString()
  const { data: peds } = await sb.from("pedidos").select("id, codigo, status, criado_em, previsao_entrega_em, cliente_id, loja_id, tipo, nome_cliente, loja:lojas(tempo_min, tempo_max)").in("status", ANDAMENTO).gte("criado_em", desde).not("cliente_id", "is", null).limit(200)
  const agora = Date.now(), avisados: string[] = []
  let chuva: boolean | null = null
  for (const p of (peds ?? []) as any[]) {
    if (p.tipo === "retirada") continue
    const prev = p.previsao_entrega_em ? Date.parse(p.previsao_entrega_em) : Date.parse(p.criado_em) + entregaMax(p.loja) * 60000
    if (agora < prev + FOLGA_MIN * 60000) continue
    // já avisou esse pedido?
    const { data: ja } = await sb.from("suporte_conversas").select("id").eq("pedido_id", p.id).contains("dados", { aviso_atraso: true }).limit(1)
    if (ja?.length) continue
    if (chuva === null) chuva = await chovendo(sb)
    // usa a conversa aberta do pedido se existir; senão cria uma
    const { data: aberta } = await sb.from("suporte_conversas").select("*").eq("pedido_id", p.id).neq("estado", "encerrada").order("atualizado_em", { ascending: false }).limit(1).maybeSingle()
    let c = aberta as Conversa | null
    if (!c) {
      const { data: nova, error } = await sb.from("suporte_conversas").insert({ cliente_id: p.cliente_id, pedido_id: p.id, assunto: "atraso", etapa: "fim", dados: { aviso_atraso: true } }).select("*").single()
      if (error || !nova) break // tabela ainda não existe: não faz nada
      c = nova as Conversa
    } else await sb.from("suporte_conversas").update({ dados: { ...(c.dados || {}), aviso_atraso: true } }).eq("id", c.id)
    const nome = String(p.nome_cliente ?? "").trim().split(/\s+/)[0]
    const onde = ["pendente", "aceito", "preparando"].includes(p.status) ? "a loja" : "a entrega"
    const texto = `Oi${nome ? `, ${nome}` : ""}! Vi que o seu pedido #${p.codigo} está passando do horário previsto. Nossa equipe já está vendo com ${onde} e te dou notícia aqui.${chuva ? " Está chovendo por aqui, então as entregas estão um pouco mais lentas." : ""} Desculpa a demora! 🙏`
    await falar(sb, c, "robo", texto, [{ id: "a:atraso", texto: "Onde está meu pedido?" }, { id: "fim:equipe", texto: "Falar com a equipe" }])
    await sb.from("suporte_conversas").update({ nao_lidas_cliente: (c.nao_lidas_cliente || 0) + 1, atualizado_em: new Date().toISOString() }).eq("id", c.id)
    await pushCliente(sb, p.cliente_id, { title: "Seu pedido está atrasando", body: `Nossa equipe já está vendo o pedido #${p.codigo}.`, url: `/cliente/suporte?pedido=${p.codigo}`, tag: `atraso-${p.id}` })
    await enviarPushAdmin(sb, { title: "Pedido atrasado", body: `#${p.codigo} passou da previsão (${p.status}). Cliente avisado no chat.`, tag: `atraso-${p.id}`, url: `/chego-ctrl/atendimento?c=${c.id}` })
    avisados.push(p.codigo)
  }
  return NextResponse.json({ ok: true, avisados })
}
