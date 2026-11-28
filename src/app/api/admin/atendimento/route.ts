// Atendimento (chat de suporte) no admin — 28/11/2026.
//   GET                → conversas (as que esperam a equipe primeiro) + mudanças esperando loja
//   GET ?c=<id>        → uma conversa com todas as mensagens (inclui o resumo do robô)
//   POST { acao: "responder", c, texto } | { acao: "encerrar", c } | { acao: "robo", c }
export const dynamic = "force-dynamic"
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { requireAdmin, unauthorized } from "@/lib/session"
import { falar, pushCliente, ASSUNTOS, type Conversa } from "@/lib/suporteRobo"

const sbAdmin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })

export async function GET(req: NextRequest) {
  if (!requireAdmin(req)) return unauthorized()
  const sb = sbAdmin(), id = req.nextUrl.searchParams.get("c")
  if (id) {
    const { data: c } = await sb.from("suporte_conversas").select("*").eq("id", id).maybeSingle()
    if (!c) return NextResponse.json({ error: "não encontrada" }, { status: 404 })
    const [{ data: msgs }, { data: cli }, { data: ped }] = await Promise.all([
      sb.from("suporte_mensagens").select("id, autor, texto, botoes, criado_em").eq("conversa_id", id).order("id").limit(500),
      sb.from("clientes").select("nome, telefone").eq("id", c.cliente_id).maybeSingle(),
      c.pedido_id ? sb.from("pedidos").select("codigo, status, total, forma_pagamento, criado_em, loja:lojas(nome, telefone)").eq("id", c.pedido_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    if (c.nao_lidas_equipe) await sb.from("suporte_conversas").update({ nao_lidas_equipe: 0 }).eq("id", id)
    return NextResponse.json({ conversa: c, mensagens: msgs ?? [], cliente: cli, pedido: ped })
  }
  const { data: convs, error } = await sb.from("suporte_conversas").select("id, cliente_id, pedido_id, assunto, estado, nao_lidas_equipe, atualizado_em, criado_em").order("atualizado_em", { ascending: false }).limit(150)
  if (error) return NextResponse.json({ error: "Rode o SQL do chat (suporte_conversas) no Supabase." }, { status: 503 })
  const ids = [...new Set((convs ?? []).map(c => c.cliente_id))], peds = [...new Set((convs ?? []).map(c => c.pedido_id).filter(Boolean))]
  const [{ data: clis }, { data: ps }, { data: ultimas }, { data: alts }] = await Promise.all([
    ids.length ? sb.from("clientes").select("id, nome").in("id", ids) : Promise.resolve({ data: [] as any[] }),
    peds.length ? sb.from("pedidos").select("id, codigo, status, loja:lojas(nome)").in("id", peds as string[]) : Promise.resolve({ data: [] as any[] }),
    (convs ?? []).length ? sb.from("suporte_mensagens").select("conversa_id, texto, autor, id").in("conversa_id", (convs ?? []).map(c => c.id)).neq("autor", "sistema").order("id", { ascending: false }).limit(600) : Promise.resolve({ data: [] as any[] }),
    sb.from("suporte_alteracoes").select("id, pedido_id, descricao, status, criado_em, loja_id").eq("status", "aguardando_loja").order("criado_em", { ascending: false }).limit(30),
  ])
  const nome = new Map((clis ?? []).map((x: any) => [x.id, x.nome])), ped = new Map((ps ?? []).map((x: any) => [x.id, x]))
  const ult = new Map<string, any>(); for (const m of ultimas ?? []) if (!ult.has(m.conversa_id)) ult.set(m.conversa_id, m)
  const lista = (convs ?? []).map(c => ({ ...c, cliente: nome.get(c.cliente_id) ?? "Cliente", pedido: ped.get(c.pedido_id) ?? null, ultima: ult.get(c.id) ?? null }))
  const ordem = (c: any) => c.estado === "equipe" ? 0 : c.estado === "robo" ? 1 : 2
  lista.sort((a, b) => ordem(a) - ordem(b) || Date.parse(b.atualizado_em) - Date.parse(a.atualizado_em))
  return NextResponse.json({ conversas: lista, alteracoes: alts ?? [] })
}

export async function POST(req: NextRequest) {
  if (!requireAdmin(req)) return unauthorized()
  const sb = sbAdmin(), b = await req.json().catch(() => ({}))
  const { data: c } = await sb.from("suporte_conversas").select("*").eq("id", b.c ?? "").maybeSingle()
  if (!c) return NextResponse.json({ error: "Conversa não encontrada" }, { status: 404 })
  const conv = c as Conversa, agora = new Date().toISOString()
  if (b.acao === "responder") {
    const texto = String(b.texto ?? "").trim().slice(0, 1500)
    if (!texto) return NextResponse.json({ error: "vazio" }, { status: 400 })
    await falar(sb, conv, "equipe", texto)
    await sb.from("suporte_conversas").update({ estado: "equipe", etapa: null, nao_lidas_cliente: (conv.nao_lidas_cliente || 0) + 1, nao_lidas_equipe: 0, atualizado_em: agora }).eq("id", conv.id)
    const { data: p } = conv.pedido_id ? await sb.from("pedidos").select("codigo").eq("id", conv.pedido_id).maybeSingle() : { data: null }
    await pushCliente(sb, conv.cliente_id, { title: "Suporte Chegô", body: texto.slice(0, 140), url: `/cliente/suporte${p?.codigo ? `?pedido=${p.codigo}` : ""}`, tag: `suporte-${conv.id}` })
    return NextResponse.json({ ok: true })
  }
  if (b.acao === "encerrar") {
    await falar(sb, conv, "robo", "Atendimento encerrado. Se precisar de mais alguma coisa, é só escrever aqui. 🧡")
    await sb.from("suporte_conversas").update({ estado: "encerrada", etapa: null, nao_lidas_equipe: 0, atualizado_em: agora }).eq("id", conv.id)
    return NextResponse.json({ ok: true })
  }
  if (b.acao === "robo") {
    await falar(sb, conv, "robo", "Posso te ajudar com mais alguma coisa?", ASSUNTOS)
    await sb.from("suporte_conversas").update({ estado: "robo", etapa: "inicio", nao_lidas_equipe: 0, atualizado_em: agora }).eq("id", conv.id)
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: "ação inválida" }, { status: 400 })
}
