// Chat de suporte do cliente (28/11/2026). Login do cliente pelo token do Supabase Auth
// (Authorization: Bearer). Só o dono lê e escreve na própria conversa.
//   GET  ?pedido=<codigo>            → conversa aberta desse pedido (ou a última) + mensagens
//   POST { acao: "iniciar", pedido? } → cria conversa e manda a saudação do robô
//   POST { acao: "botao"|"texto", conversa_id, valor }
export const dynamic = "force-dynamic"
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { responder, boasVindas, falar, ASSUNTOS, type Conversa } from "@/lib/suporteRobo"
import { avisarSuporteWhats } from "@/lib/avisoSuporteWhats"

const sbAdmin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })

async function quem(req: NextRequest, sb: ReturnType<typeof sbAdmin>) {
  const jwt = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "")
  if (!jwt) return null
  const { data } = await sb.auth.getUser(jwt)
  return data.user ?? null
}

async function pedidoDoCliente(sb: ReturnType<typeof sbAdmin>, clienteId: string, codigo?: string | null) {
  let q = sb.from("pedidos").select("id, codigo, total, status, loja:lojas(nome)").eq("cliente_id", clienteId)
  q = codigo ? q.eq("codigo", codigo) : q.order("criado_em", { ascending: false })
  const { data } = await q.limit(1).maybeSingle()
  return data as any
}

async function mensagens(sb: ReturnType<typeof sbAdmin>, conversaId: string) {
  const { data } = await sb.from("suporte_mensagens").select("id, autor, texto, botoes, criado_em").eq("conversa_id", conversaId).neq("autor", "sistema").order("id").limit(300)
  return data ?? []
}

export async function GET(req: NextRequest) {
  const sb = sbAdmin(), u = await quem(req, sb)
  if (!u) return NextResponse.json({ error: "Entre na sua conta" }, { status: 401 })
  const pedido = await pedidoDoCliente(sb, u.id, req.nextUrl.searchParams.get("pedido"))
  let q = sb.from("suporte_conversas").select("*").eq("cliente_id", u.id)
  q = pedido ? q.eq("pedido_id", pedido.id) : q.is("pedido_id", null)
  const { data: conv, error } = await q.order("atualizado_em", { ascending: false }).limit(1).maybeSingle()
  if (error) return NextResponse.json({ error: "chat indisponível" }, { status: 503 })
  if (conv?.nao_lidas_cliente) await sb.from("suporte_conversas").update({ nao_lidas_cliente: 0 }).eq("id", conv.id)
  return NextResponse.json({ pedido, conversa: conv ? { id: conv.id, estado: conv.estado } : null, mensagens: conv ? await mensagens(sb, conv.id) : [] })
}

export async function POST(req: NextRequest) {
  const sb = sbAdmin(), u = await quem(req, sb)
  if (!u) return NextResponse.json({ error: "Entre na sua conta" }, { status: 401 })
  const b = await req.json().catch(() => ({}))

  if (b.acao === "iniciar") {
    const pedido = await pedidoDoCliente(sb, u.id, b.pedido ?? null)
    const { data: c, error } = await sb.from("suporte_conversas").insert({ cliente_id: u.id, pedido_id: pedido?.id ?? null }).select("*").single()
    if (error || !c) return NextResponse.json({ error: "chat indisponível" }, { status: 503 })
    const { data: cli } = await sb.from("clientes").select("nome").eq("id", u.id).maybeSingle()
    await boasVindas(sb, c as Conversa, String(cli?.nome ?? "").trim().split(/\s+/)[0] ?? "")
    return NextResponse.json({ conversa: { id: c.id, estado: "robo" }, mensagens: await mensagens(sb, c.id) })
  }

  const { data: c } = await sb.from("suporte_conversas").select("*").eq("id", b.conversa_id ?? "").eq("cliente_id", u.id).maybeSingle()
  if (!c) return NextResponse.json({ error: "Conversa não encontrada" }, { status: 404 })
  const conv = c as Conversa
  const valor = String(b.valor ?? "").slice(0, 600)
  if (!valor) return NextResponse.json({ error: "vazio" }, { status: 400 })

  // Conversa encerrada volta a valer se o cliente escrever de novo
  if (conv.estado === "encerrada") { conv.estado = "robo"; conv.etapa = "inicio"; await sb.from("suporte_conversas").update({ estado: "robo", etapa: "inicio" }).eq("id", conv.id) }

  if (b.acao === "botao") {
    const { data: ults } = await sb.from("suporte_mensagens").select("botoes").eq("conversa_id", conv.id).not("botoes", "is", null).order("id", { ascending: false }).limit(15)
    const bt = ASSUNTOS.find(x => x.id === valor) ?? (ults ?? []).flatMap(m => (m.botoes as any[]) ?? []).find(x => x.id === valor)
    if (!bt) return NextResponse.json({ error: "Opção inválida" }, { status: 400 })
    await falar(sb, conv, "cliente", bt?.texto ?? valor)
    await responder(sb, conv, { botao: valor })
    await avisarSuporteWhats(sb, conv, bt?.texto ?? valor)
  } else {
    await falar(sb, conv, "cliente", valor)
    await responder(sb, conv, { texto: valor })
    await avisarSuporteWhats(sb, conv, valor)
  }
  return NextResponse.json({ conversa: { id: conv.id, estado: conv.estado }, mensagens: await mensagens(sb, conv.id) })
}
