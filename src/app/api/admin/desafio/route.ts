export const dynamic = "force-dynamic"
export const maxDuration = 60
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { requireAdmin, unauthorized } from "@/lib/session"
import { avisar, brl, categoriaDe, desafioAtual, lancamentos, ocorrenciaNoPeriodo, pts, resumir, sincronizar, type Desafio, type Lancamento, type Participante } from "@/lib/desafio"

// Desafio dos Entregadores no admin (01/12/2026). Só o admin logado entra (sessão conferida aqui no servidor;
// as tabelas do desafio também recusam a chave pública no banco). Toda ação manual grava quem lançou
// (nome digitado + e-mail do admin), data, hora, motivo e pontos. Nada aqui toca em saldo, repasse ou saque.
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const erro = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status })
const txt = (v: unknown, max = 500) => typeof v === "string" ? v.trim().slice(0, max) : ""

async function montar(d: Desafio) {
  const [{ data: parts }, lancs, { data: eventos }] = await Promise.all([
    sb.from("desafio_participantes").select("*").eq("desafio_id", d.id),
    lancamentos(sb, d.id),
    sb.from("desafio_eventos").select("id,motoboy_id,acao,justificativa,dados,admin_nome,criado_em").eq("desafio_id", d.id).order("criado_em", { ascending: false }).limit(300),
  ])
  const ids = ((parts ?? []) as Participante[]).map(p => p.motoboy_id)
  const { data: motos } = ids.length ? await sb.from("motoboys").select("id,nome,cidade_fixa,foto,status").in("id", ids) : { data: [] }
  const porMoto = new Map<string, Lancamento[]>()
  for (const l of lancs) { const a = porMoto.get(l.motoboy_id) ?? []; a.push(l); porMoto.set(l.motoboy_id, a) }
  const participantes = ((parts ?? []) as Participante[]).map(p => {
    const m = (motos ?? []).find((x: { id: string }) => x.id === p.motoboy_id) as { nome: string; cidade_fixa: string | null; foto: string | null; status: string } | undefined
    const r = resumir(porMoto.get(p.motoboy_id) ?? [])
    const c = categoriaDe(r.liquido, d.regras.categorias)
    return { ...p, nome: m?.nome ?? "Motoboy", cidade: m?.cidade_fixa ?? null, foto: m?.foto ?? null, statusCadastro: m?.status ?? null, ...r,
      categoria: p.desclassificado ? null : c.atual?.codigo ?? null, proxima: c.proxima?.codigo ?? null, faltam: c.faltam, premio: p.desclassificado ? 0 : c.premio }
  }).sort((a, b) => b.liquido - a.liquido || a.nome.localeCompare(b.nome))
  // Entregas no período sem horário de coleta: sem prova de pontualidade, ficam para a administração conferir
  const { data: semColeta } = await sb.from("pedidos").select("id,codigo,motoboy_id,entregue_em,criado_em").eq("status", "entregue").not("motoboy_id", "is", null).is("coletado_em", null)
    .gte("entregue_em", d.inicio).lte("entregue_em", d.fim).order("entregue_em").limit(500)
  const comBonus = new Set(lancs.filter(l => l.tipo === "pontualidade" && !lancs.some(e => e.estorna_id === l.id)).map(l => `${l.pedido_id}:${l.motoboy_id}`))
  const conferir = (semColeta ?? []).filter((p: { id: string; motoboy_id: string }) => !comBonus.has(`${p.id}:${p.motoboy_id}`))
  return { desafio: d, participantes, lancamentos: lancs, eventos: eventos ?? [], conferir, agora: new Date().toISOString() }
}

export async function GET(req: NextRequest) {
  if (!requireAdmin(req)) return unauthorized()
  try {
    const d = await desafioAtual(sb)
    if (!d) return erro("Nenhum desafio cadastrado.", 404)
    const sync = await sincronizar(sb, d, req.nextUrl.searchParams.get("sincronizar") === "1").catch(e => ({ erro: String(e?.message ?? e) }))
    return NextResponse.json({ ...(await montar(d)), sync })
  } catch (e) {
    console.error("desafio admin", e)
    return erro("Não foi possível carregar o desafio. Confira se a estrutura do banco foi criada (supabase/migrations/20261201_desafio_entregadores.sql).", 503)
  }
}

export async function POST(req: NextRequest) {
  if (!requireAdmin(req)) return unauthorized()
  const b = await req.json().catch(() => ({}))
  const d = await desafioAtual(sb)
  if (!d) return erro("Nenhum desafio cadastrado.", 404)
  const quem = txt(b.admin_nome, 60)
  if (quem.length < 2) return erro("Escreva o seu nome em \"Quem está lançando\".")
  const email = process.env.ADMIN_EMAIL ?? null
  const justificativa = txt(b.justificativa, 1000)
  const finalizado = d.status === "finalizado"
  const evento = (acao: string, motoboy_id: string | null, dados?: object) => sb.from("desafio_eventos").insert({ desafio_id: d.id, motoboy_id, acao, justificativa: justificativa || null, dados: dados ?? null, admin_nome: quem, admin_email: email })

  if (b.acao === "lancar") {
    // Pontos manuais: positivo ou desconto, sempre com motivo da lista; "outro" pede pontos e justificativa
    if (finalizado) return erro("O desafio já foi validado e finalizado. Não dá mais para lançar pontos.")
    if (!UUID.test(b.motoboy_id ?? "")) return erro("Escolha o entregador.")
    const { data: part } = await sb.from("desafio_participantes").select("motoboy_id").eq("desafio_id", d.id).eq("motoboy_id", b.motoboy_id).maybeSingle()
    if (!part) return erro("Este entregador não participa do desafio.")
    const lista = [...d.regras.positivos, ...d.regras.negativos]
    const motivo = lista.find(m => m.codigo === b.codigo)
    if (!motivo) return erro("Escolha o motivo.")
    const negativo = d.regras.negativos.includes(motivo)
    let pontos = motivo.pontos
    if (pontos == null) {
      const n = Math.round(Math.abs(Number(b.pontos)))
      if (!(n > 0 && n <= 100_000)) return erro("Informe quantos pontos.")
      if (justificativa.length < 5) return erro("Escreva a justificativa do ajuste.")
      pontos = negativo ? -n : n
    }
    const quando = ocorrenciaNoPeriodo(d, txt(b.data, 10), txt(b.hora, 5))
    if (!quando) return erro(`A data da ocorrência precisa estar dentro do desafio (${new Date(d.inicio).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} a ${new Date(d.fim).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}).`)
    let pedido: { id: string; codigo: string } | null = null
    const cod = txt(b.pedido, 12).toUpperCase().replace(/^#/, "")
    if (cod) {
      const { data: p } = await sb.from("pedidos").select("id,codigo").eq("codigo", cod).maybeSingle()
      if (!p) return erro(`Pedido ${cod} não encontrado.`)
      pedido = p
    }
    const { data: novo, error } = await sb.from("desafio_lancamentos").insert({
      desafio_id: d.id, motoboy_id: b.motoboy_id, origem: "manual", tipo: motivo.codigo, pontos, pedido_id: pedido?.id ?? null, pedido_codigo: pedido?.codigo ?? null,
      ocorrido_em: quando, motivo: motivo.codigo.startsWith("outro") ? (negativo ? "Ajuste administrativo (desconto)" : "Ajuste administrativo") : motivo.nome, justificativa: justificativa || null, admin_nome: quem, admin_email: email,
    }).select("id").single()
    if (error) return erro("Não foi possível gravar o lançamento.", 500)
    await avisar(sb, d.id, b.motoboy_id, `lancamento:${novo.id}`, pontos > 0 ? `Você ganhou ${pts(pontos)} no ${d.nome}` : `Desconto de ${pts(-pontos)} no ${d.nome}`,
      `${motivo.codigo.startsWith("outro") ? "Ajuste administrativo" : motivo.nome}${justificativa ? `: ${justificativa}` : ""}.`)
    await sincronizar(sb, d, true).catch(() => null)
    return NextResponse.json({ ok: true })
  }

  if (b.acao === "estornar") {
    // Corrigir lançamento errado: linha negativa ligada à original, com justificativa. O original continua no extrato.
    if (finalizado) return erro("O desafio já foi finalizado.")
    if (!UUID.test(b.lancamento_id ?? "")) return erro("Lançamento inválido.")
    if (justificativa.length < 5) return erro("Escreva por que o lançamento está sendo estornado.")
    const { data: l } = await sb.from("desafio_lancamentos").select("*").eq("id", b.lancamento_id).eq("desafio_id", d.id).maybeSingle()
    if (!l) return erro("Lançamento não encontrado.", 404)
    if (l.tipo === "estorno") return erro("Um estorno não pode ser estornado. Faça um lançamento novo.")
    const { error } = await sb.from("desafio_lancamentos").insert({
      desafio_id: d.id, motoboy_id: l.motoboy_id, origem: "manual", tipo: "estorno", pontos: -l.pontos, pedido_id: l.pedido_id, pedido_codigo: l.pedido_codigo,
      ocorrido_em: new Date().toISOString(), motivo: `Estorno: ${l.motivo}`, justificativa, admin_nome: quem, admin_email: email, estorna_id: l.id,
    })
    if (error) return erro(error.code === "23505" ? "Este lançamento já foi estornado." : "Não foi possível estornar.", 409)
    await avisar(sb, d.id, l.motoboy_id, `estorno:${l.id}`, `Correção no ${d.nome}`, `${l.motivo} foi estornado (${l.pontos > 0 ? "-" : "+"}${pts(Math.abs(l.pontos))}): ${justificativa}.`)
    return NextResponse.json({ ok: true })
  }

  if (b.acao === "conferir_pontualidade") {
    // Entrega sem horário de coleta: a administração confere e libera o bônus à mão
    if (finalizado) return erro("O desafio já foi finalizado.")
    if (!UUID.test(b.pedido_id ?? "")) return erro("Pedido inválido.")
    const { data: p } = await sb.from("pedidos").select("id,codigo,motoboy_id,status,entregue_em").eq("id", b.pedido_id).maybeSingle()
    if (!p || p.status !== "entregue" || !p.motoboy_id || !p.entregue_em || Date.parse(p.entregue_em) < Date.parse(d.inicio) || Date.parse(p.entregue_em) > Date.parse(d.fim)) return erro("Pedido fora das regras do desafio.")
    const { error } = await sb.from("desafio_lancamentos").insert({
      desafio_id: d.id, motoboy_id: p.motoboy_id, origem: "manual", tipo: "pontualidade", pontos: d.regras.pontos.pontualidade, pedido_id: p.id, pedido_codigo: p.codigo,
      ocorrido_em: p.entregue_em, motivo: "Bônus de pontualidade (conferido pela administração)", justificativa: justificativa || null, admin_nome: quem, admin_email: email,
    })
    if (error) return erro(error.code === "23505" ? "Este pedido já tem o bônus de pontualidade." : "Não foi possível gravar.", 409)
    return NextResponse.json({ ok: true })
  }

  if (b.acao === "desclassificar" || b.acao === "reclassificar") {
    if (finalizado) return erro("O desafio já foi finalizado.")
    if (!UUID.test(b.motoboy_id ?? "")) return erro("Escolha o entregador.")
    if (justificativa.length < 5) return erro("Escreva a justificativa.")
    const valor = b.acao === "desclassificar"
    const { data, error } = await sb.from("desafio_participantes").update({ desclassificado: valor }).eq("desafio_id", d.id).eq("motoboy_id", b.motoboy_id).eq("desclassificado", !valor).select("motoboy_id")
    if (error || !data?.length) return erro(valor ? "Este entregador já está desclassificado." : "Este entregador não está desclassificado.", 409)
    await evento(valor ? "desclassificado" : "desclassificacao_revertida", b.motoboy_id)
    await avisar(sb, d.id, b.motoboy_id, `${b.acao}:${Date.now()}`, valor ? `Você foi desclassificado do ${d.nome}` : `Você voltou ao ${d.nome}`, justificativa)
    return NextResponse.json({ ok: true })
  }

  if (b.acao === "validar") {
    // Fecha o resultado: só depois do fim do período. Grava pontos, categoria e prêmio de cada um e trava novos lançamentos.
    if (finalizado) return erro("O desafio já foi validado.")
    if (Date.now() <= new Date(d.fim).getTime()) return erro("O desafio ainda está em andamento. A validação final fica liberada depois de 31/12 às 23h59.")
    await sincronizar(sb, d, true)
    const dados = await montar(d)
    const agora = new Date().toISOString()
    for (const p of dados.participantes) {
      const cat = d.regras.categorias.find(c => c.codigo === p.categoria)
      await sb.from("desafio_participantes").update({ pontos_finais: p.liquido, categoria_final: p.desclassificado ? "desclassificado" : cat?.codigo ?? null, premio_final: p.desclassificado ? 0 : cat?.premio ?? 0, premio_validado_em: agora, premio_validado_por: quem })
        .eq("desafio_id", d.id).eq("motoboy_id", p.motoboy_id)
    }
    await sb.from("desafios").update({ status: "finalizado", finalizado_em: agora, finalizado_por: quem }).eq("id", d.id)
    const total = dados.participantes.reduce((t, p) => t + (p.desclassificado ? 0 : p.premio), 0)
    await evento("resultado_validado", null, { premiados: dados.participantes.filter(p => !p.desclassificado && p.premio > 0).length, total })
    for (const p of dados.participantes) if (!p.desclassificado && p.premio > 0) {
      const cat = d.regras.categorias.find(c => c.codigo === p.categoria)
      await avisar(sb, d.id, p.motoboy_id, "resultado", `Resultado do ${d.nome}`, `Você terminou na categoria ${cat?.nome} com ${pts(p.liquido)}. Premiação de ${brl(p.premio)} validada.`)
    }
    return NextResponse.json({ ok: true })
  }

  if (b.acao === "marcar_pago") {
    // Só marca no controle do desafio. O Pix em si é feito por fora; nada entra no saldo do motoboy.
    if (!finalizado) return erro("Valide o resultado final antes de marcar prêmios como pagos.")
    if (!UUID.test(b.motoboy_id ?? "")) return erro("Escolha o entregador.")
    const { data } = await sb.from("desafio_participantes").update({ premio_pago_em: new Date().toISOString(), premio_pago_por: quem })
      .eq("desafio_id", d.id).eq("motoboy_id", b.motoboy_id).gt("premio_final", 0).is("premio_pago_em", null).select("premio_final")
    if (!data?.length) return erro("Prêmio sem valor ou já marcado como pago.", 409)
    await evento("premio_pago", b.motoboy_id, { valor: data[0].premio_final })
    return NextResponse.json({ ok: true })
  }

  return erro("Ação desconhecida.")
}
