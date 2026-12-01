export const dynamic = "force-dynamic"
import { precoAdicionais } from "@/lib/precoAdicionais"
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import crypto from "crypto"
import { requireLoja, unauthorized } from "@/lib/session"
import { calcularTaxaEntregaCompleta, EnderecoForaDoRaioError, PontoEntregaSuspeitoError } from "@/lib/frete"
import { initVapid } from "@/lib/notificacoesMotoboy"
import webpush from "web-push"
import { inscricaoValida } from "@/lib/pushHosts"
import { REGRA_AVULSA, formDoPedido, type FormAvulsa } from "@/lib/pedidoAvulso"

// "Pedido da loja" (pedido do usuário, 2026-10-04): o lojista lança um pedido que recebeu
// por fora (WhatsApp/telefone) escolhendo os itens do PRÓPRIO cardápio. Vira um pedido
// normal da tabela `pedidos` (tipo "loja", código com prefixo AV), criado já em
// "preparando" — segue o mesmo fluxo de um pedido do app no painel (Pronto → Chamar
// motoboy), entra igual no fechamento/comissão/saldo, e aparece pro motoboy como corrida
// normal. Substitui o fluxo antigo de entrega avulsa (que chamava motoboy na criação).
//
// Editar e excluir (Lucas, 01/12/2026): GET lista os avulsos recentes da loja, PATCH edita o mesmo pedido
// (mesmo código, mesmos itens validados no cardápio, frete recalculado só se o endereço mudou e mostrado
// antes de confirmar), DELETE exclui = cancela pela loja sem apagar o registro. Regras por status em
// src/lib/pedidoAvulso.ts. Tudo grava histórico (pedidos_loja_historico) numa única transação no banco.

function adminSb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  )
}
type Sb = ReturnType<typeof adminSb>

const FORMAS = ["dinheiro", "maquininha", "pix_loja"] as const
const txt = (v: unknown) => (typeof v === "string" ? v.trim() : "")
const erro = (msg: string, status = 400, extra?: object) => NextResponse.json({ error: msg, ...extra }, { status })
const R = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`

/** Código "AV" + 4 dígitos (mantém a inicial das avulsas) — único entre pedidos e avulsas antigas. */
async function codigoLivre(sb: Sb): Promise<string | null> {
  for (let i = 0; i < 15; i++) {
    const codigo = `AV${crypto.randomInt(1000, 10000)}`
    const [{ count: emPedidos }, { count: emAvulsas }] = await Promise.all([
      sb.from("pedidos").select("id", { count: "exact", head: true }).eq("codigo", codigo),
      sb.from("entregas_avulsas").select("id", { count: "exact", head: true }).eq("codigo", codigo),
    ])
    if (!emPedidos && !emAvulsas) return codigo
  }
  return null
}

type ItemValidado = { produto_id: string; nome: string; preco: number; quantidade: number; observacao: string; adicionais: { id: string; nome: string; preco: number }[]; precoAd: number }
type Montado = { campos: Record<string, unknown>; itens: ItemValidado[] | null; form: FormAvulsa; taxa: number }

/**
 * Valida o formulário e calcula valores — a mesma regra para criar e para editar.
 * `edicao`: na edição a taxa só é recalculada se o endereço mudou, e um item que já estava no pedido
 * pode continuar mesmo que tenha sido pausado no cardápio depois.
 */
async function montar(sb: Sb, loja_id: string, loja: any, body: any, edicao?: { taxaAtual: number; formAtual: FormAvulsa; latAtual: number | null; lngAtual: number | null; produtosNoPedido: Set<string>; itensAtuais?: ItemValidado[]; subtotalFixo?: number }): Promise<Montado | NextResponse> {
  const cliente_nome = txt(body.cliente_nome)
  const cliente_tel = txt(body.cliente_tel)
  const endereco = txt(body.endereco)
  const bairro = txt(body.bairro)
  const cidade = txt(body.cidade)
  const referencia = txt(body.referencia)
  const observacao = txt(body.observacao)
  const forma_pagamento = body.forma_pagamento as (typeof FORMAS)[number]
  const itens = body.itens

  if (!cliente_nome) return erro("Informe o nome do cliente")
  if (cliente_tel.replace(/\D/g, "").length < 10) return erro("Informe o telefone do cliente com DDD")
  if (!cidade) return erro("Informe o município")
  if (!endereco) return erro("Informe o endereço de entrega")
  if (!referencia) return erro("Informe o ponto de referência")
  if (!edicao?.itensAtuais && (!Array.isArray(itens) || itens.length === 0)) return erro("Adicione os itens do pedido")
  if (!FORMAS.includes(forma_pagamento)) return erro("Informe a forma de pagamento")
  // Pagamento em 2 formas (Lucas, 21/11/2026): qualquer combinação entre dinheiro, maquininha e Pix na loja
  const forma_pagamento_2 = body.forma_pagamento_2 ? body.forma_pagamento_2 as (typeof FORMAS)[number] : null
  if (forma_pagamento_2 && (!FORMAS.includes(forma_pagamento_2) || forma_pagamento_2 === forma_pagamento))
    return erro("Escolha duas formas de pagamento diferentes")
  const usaForma = (f: string) => forma_pagamento === f || forma_pagamento_2 === f
  const tipo_maquininha = body.tipo_maquininha === "debito" ? "debito" : body.tipo_maquininha === "credito" ? "credito" : null
  if (usaForma("maquininha") && !tipo_maquininha) return erro("Informe se a maquininha é crédito ou débito")
  // Quem paga a entrega (Lucas, 21/11/2026): "loja" = cliente não paga frete, a taxa sai do repasse da loja
  // (mesmo registro do frete grátis bancado pela loja: frete_gratis + frete_absorvido_por "loja"). O motoboy recebe igual.
  const freteDaLoja = body.frete_pago_por === "loja"

  const coordOk = typeof body.cliente_lat === "number" && typeof body.cliente_lng === "number"
    && Math.abs(body.cliente_lat) <= 90 && Math.abs(body.cliente_lng) <= 180
  const lat_entrega: number | null = coordOk ? body.cliente_lat : null
  const lng_entrega: number | null = coordOk ? body.cliente_lng : null
  // Mesma regra do checkout (Lucas, 21/11/2026): sem ponto no mapa o frete saía o mínimo
  if (lat_entrega == null || lng_entrega == null) return erro("Marque no mapa o local da entrega")
  const zona_rural = body.zona_rural === true
  // Como chegar na zona rural: campo próprio ou, no formulário antigo, a linha "🚜 … Como chegar:" da observação
  const ruralDaObs = observacao.split(" | ").find(p => p.startsWith("🚜"))?.split("Como chegar:")[1]?.trim() ?? ""
  const detalhe_rural = zona_rural ? (txt(body.detalhe_rural) || ruralDaObs).slice(0, 300) : ""

  // Itens: preço e adicionais sempre do banco, só do cardápio da própria loja.
  let itensValidados: ItemValidado[] | null = null
  if (edicao?.itensAtuais) itensValidados = null
  else {
    const { data: produtos } = await sb.from("produtos")
      .select("id, nome, preco, disponivel, loja_id, adicionais")
      .in("id", itens.map((i: any) => i?.produto_id).filter(Boolean))
    itensValidados = []
    for (const item of itens) {
      const produto = (produtos ?? []).find((p: any) => p.id === item?.produto_id)
      if (!produto || produto.loja_id !== loja_id) return erro("Item não encontrado no cardápio da loja", 422)
      if (!produto.disponivel && !edicao?.produtosNoPedido.has(produto.id)) return erro(`"${produto.nome}" está indisponível no cardápio`, 422)
      const quantidade = Math.floor(Number(item.quantidade))
      if (!quantidade || quantidade < 1 || quantidade > 99) return erro("Quantidade inválida", 422)
      const catalogo: { id: string; nome: string; preco: number }[] = []
      for (const entry of produto.adicionais ?? []) {
        if (Array.isArray(entry.itens)) catalogo.push(...entry.itens)
        else catalogo.push(entry)
      }
      const adicionais = (Array.isArray(item.adicionais) ? item.adicionais : [])
        .map((a: any) => catalogo.find(c => c.id === (typeof a === "string" ? a : a?.id)))
        .filter(Boolean)
        .map((a: any) => ({ id: a.id, nome: a.nome, preco: Number(a.preco) }))
      itensValidados.push({ produto_id: produto.id, nome: produto.nome, preco: Number(produto.preco), quantidade, observacao: txt(item.observacao).slice(0, 200), adicionais, precoAd: precoAdicionais(produto.adicionais, adicionais) })
    }
  }
  const baseItens = itensValidados ?? edicao!.itensAtuais!
  const subtotal = edicao?.subtotalFixo != null ? edicao.subtotalFixo : Math.round(baseItens.reduce((s, i) => s + (i.preco + i.precoAd) * i.quantidade, 0) * 100) / 100

  // Taxa — mesma função dos pedidos do app. Na edição só recalcula se o lugar da entrega mudou.
  const lugarMudou = !edicao || edicao.latAtual !== lat_entrega || edicao.lngAtual !== lng_entrega
    || edicao.formAtual.cidade !== cidade || edicao.formAtual.bairro !== bairro || edicao.formAtual.zona_rural !== zona_rural
  let taxa_entrega: number
  if (!lugarMudou) taxa_entrega = edicao!.taxaAtual
  else {
    try {
      taxa_entrega = await calcularTaxaEntregaCompleta(sb, {
        loja_id, loja_lat: loja.lat, loja_lng: loja.lng, loja_taxa_base: loja.taxa_entrega,
        tipo_entrega: "entrega", lat_entrega, lng_entrega, cidade_entrega: cidade, bairro_entrega: bairro,
        zona_rural, exigir_ponto_rural: true,
      })
    } catch (e) {
      if (e instanceof EnderecoForaDoRaioError || e instanceof PontoEntregaSuspeitoError) return erro(e.message)
      throw e
    }
  }
  const total = Math.round((subtotal + (freteDaLoja ? 0 : taxa_entrega)) * 100) / 100

  let partes: { forma: string; valor: number }[] | null = null
  if (forma_pagamento_2) {
    const v1 = Math.round(Number(body.valor_pagamento_1) * 100) / 100
    const v2 = Math.round((total - v1) * 100) / 100
    if (!isFinite(v1) || v1 < 1) return erro("A primeira forma precisa ser de pelo menos R$ 1,00")
    if (v2 < 1) return erro("A segunda forma precisa ser de pelo menos R$ 1,00")
    partes = [{ forma: forma_pagamento, valor: v1 }, { forma: forma_pagamento_2, valor: v2 }]
  }
  const valorDe = (f: string) => partes ? partes.filter(x => x.forma === f).reduce((t, x) => t + x.valor, 0) : forma_pagamento === f ? total : 0
  const valorDinheiro = valorDe("dinheiro")

  const trocoNum = Number(body.troco_para)
  const troco_para = valorDinheiro > 0 && body.troco_para != null && trocoNum > valorDinheiro
    ? Math.round(trocoNum * 100) / 100 : null

  // Observação livre (sem a linha da zona rural, que vem de detalhe_rural)
  const obsLivre = observacao.split(" | ").filter(p => !p.startsWith("🚜")).join(" | ")
  // Mesmo formato da observação do checkout — o app do motoboy lê "💳 Maquininha: Crédito/
  // Débito" daqui (não existe coluna própria lida por ele).
  const observacaoFinal = [
    `Cliente: ${cliente_nome}`,
    `Tel: ${cliente_tel}`,
    partes ? `💰 Pagamento em 2 formas: ${partes.map(x => `${x.forma === "pix_loja" ? "Pix na loja" : x.forma === "maquininha" ? "Maquininha" : "Dinheiro"} ${R(x.valor)}`).join(" + ")}` : "",
    usaForma("maquininha") ? `💳 Maquininha: ${tipo_maquininha === "credito" ? "Crédito" : "Débito"}` : "",
    usaForma("pix_loja") ? `✅ Pix já pago direto à loja${partes ? ` (${R(valorDe("pix_loja"))})` : ""}` : "",
    freteDaLoja ? "🛵 Entrega paga pela loja: não cobrar frete do cliente" : "",
    zona_rural && detalhe_rural ? `🚜 Zona rural / estrada de chão — Como chegar: ${detalhe_rural}` : "",
    obsLivre,
  ].filter(Boolean).join(" | ")
  const endereco_entrega = `${[endereco, bairro, cidade].filter(Boolean).join(", ")} — Ref: ${referencia}`
  const form: FormAvulsa = { endereco, bairro, cidade, referencia, observacao: obsLivre, zona_rural, detalhe_rural, frete_pago_por: freteDaLoja ? "loja" : "cliente" }

  return {
    taxa: taxa_entrega, itens: itensValidados, form,
    campos: {
      forma_pagamento,
      forma_pagamento_2: partes ? partes[1].forma : null, valor_pagamento_1: partes ? partes[0].valor : null, valor_pagamento_2: partes ? partes[1].valor : null,
      tipo_cartao_entrega: usaForma("maquininha") ? tipo_maquininha : null,
      troco_para, subtotal, taxa_entrega,
      frete_gratis: freteDaLoja, frete_absorvido_por: freteDaLoja ? "loja" : null,
      total, endereco_entrega, lat_entrega, lng_entrega, zona_rural,
      observacao: observacaoFinal, nome_cliente: cliente_nome, telefone_cliente: cliente_tel,
      avulsa_form: form,
    },
  }
}

async function lojaAtiva(sb: Sb, loja_id: string) {
  const { data: loja } = await sb.from("lojas")
    .select("nome, plano, status, lat, lng, taxa_entrega, entrega_avulsa_liberada")
    .eq("id", loja_id).single()
  if (!loja || loja.status !== "ativo") return { erro: erro("Loja não está ativa", 403) }
  if (!loja.entrega_avulsa_liberada && (!loja.plano || loja.plano === "gold")) return { erro: erro("Plano não inclui pedido da loja", 403) }
  return { loja }
}

export async function POST(req: NextRequest) {
  const sess = requireLoja(req)
  if (!sess) return unauthorized()
  const loja_id = sess.loja_id
  const body = await req.json().catch(() => ({}))
  const sb = adminSb()
  const { loja, erro: e } = await lojaAtiva(sb, loja_id)
  if (e) return e

  const m = await montar(sb, loja_id, loja, body)
  if (m instanceof NextResponse) return m

  const codigo = await codigoLivre(sb)
  if (!codigo) return erro("Não foi possível gerar o código do pedido. Tente de novo.", 500)

  const agora = new Date().toISOString()
  const { frete_gratis, frete_absorvido_por, forma_pagamento_2, valor_pagamento_1, valor_pagamento_2, ...resto } = m.campos
  const linha: Record<string, unknown> = {
    loja_id, codigo, tipo: "loja", status: "preparando", aceito_em: agora,
    ...resto,
    ...(forma_pagamento_2 ? { forma_pagamento_2, valor_pagamento_1, valor_pagamento_2 } : {}),
    ...(frete_gratis ? { frete_gratis: true, frete_absorvido_por } : {}),
    desconto: 0,
    cliente_push_token: crypto.randomBytes(16).toString("hex"),
    ...(loja!.lat != null && loja!.lng != null ? { loja_lat: loja!.lat, loja_lng: loja!.lng } : {}),
  }
  let { data: pedido, error } = await sb.from("pedidos").insert(linha).select("*").single()
  // Antes da coluna avulsa_form existir no banco: grava sem ela (a edição usa o endereço gravado)
  if (error && /avulsa_form/.test(error.message)) {
    delete linha.avulsa_form
    ;({ data: pedido, error } = await sb.from("pedidos").insert(linha).select("*").single())
  }
  if (error || !pedido) {
    console.error("[pedido-loja] insert:", error?.message)
    return erro("Erro ao criar o pedido", 500)
  }

  const { data: itensGravados, error: itensErr } = await sb.from("itens_pedido").insert(
    m.itens!.map(i => ({ pedido_id: pedido.id, produto_id: i.produto_id, nome: i.nome, preco: i.preco, quantidade: i.quantidade, observacao: i.observacao, adicionais: i.adicionais }))
  ).select("*")
  if (itensErr) {
    // Sem itens o pedido não serve (cupom/painel/relatório) — desfaz pra não deixar órfão.
    await sb.from("pedidos").delete().eq("id", pedido.id)
    console.error("[pedido-loja] itens:", itensErr.message)
    return erro("Erro ao gravar os itens do pedido", 500)
  }

  return NextResponse.json({ ok: true, pedido: { ...pedido, itens: itensGravados ?? [] } })
}

/** Avulsos da loja dos últimos 3 dias, com itens e o formulário para editar. Só os da própria loja. */
export async function GET(req: NextRequest) {
  const sess = requireLoja(req)
  if (!sess) return unauthorized()
  const sb = adminSb()
  const desde = new Date(Date.now() - 3 * 86_400_000).toISOString()
  const { data, error } = await sb.from("pedidos").select("*, itens:itens_pedido(*)")
    .eq("loja_id", sess.loja_id).eq("tipo", "loja").gte("criado_em", desde)
    .order("criado_em", { ascending: false }).limit(40)
  if (error) return erro("Não foi possível carregar os pedidos.", 500)
  const lista = (data ?? []).filter((p: any) => !p.excluido_pela_loja_em).map((p: any) => ({
    id: p.id, codigo: p.codigo, status: p.status, criado_em: p.criado_em, motoboy_id: p.motoboy_id,
    nome_cliente: p.nome_cliente, telefone_cliente: p.telefone_cliente, endereco_entrega: p.endereco_entrega,
    subtotal: Number(p.subtotal), taxa_entrega: Number(p.taxa_entrega), total: Number(p.total),
    forma_pagamento: p.forma_pagamento, forma_pagamento_2: p.forma_pagamento_2, valor_pagamento_1: p.valor_pagamento_1 == null ? null : Number(p.valor_pagamento_1),
    tipo_cartao_entrega: p.tipo_cartao_entrega, troco_para: p.troco_para == null ? null : Number(p.troco_para),
    lat_entrega: p.lat_entrega == null ? null : Number(p.lat_entrega), lng_entrega: p.lng_entrega == null ? null : Number(p.lng_entrega),
    itens: p.itens ?? [], form: formDoPedido(p), regra: REGRA_AVULSA(p.status), pedido: p,
  }))
  return NextResponse.json({ pedidos: lista })
}

/** Lê o pedido avulso da loja (só da própria loja). */
async function pedidoDaLoja(sb: Sb, id: unknown, loja_id: string) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await sb.from("pedidos").select("*, itens:itens_pedido(*)").eq("id", id).eq("loja_id", loja_id).eq("tipo", "loja").maybeSingle()
  return data as any
}

const resumoItens = (its: { nome: string; quantidade: number; adicionais?: { nome: string }[] }[]) =>
  its.map(i => `${i.quantidade}x ${i.nome}${(i.adicionais ?? []).length ? ` (${(i.adicionais ?? []).map(a => a.nome).join(", ")})` : ""}`).join("; ")
const nomePg = (f: string | null) => f === "pix_loja" ? "Pix na loja" : f === "maquininha" ? "Maquininha" : f === "dinheiro" ? "Dinheiro" : ""
function retrato(p: any, itens: any[]) {
  return {
    cliente: p.nome_cliente, telefone: p.telefone_cliente, endereco: p.endereco_entrega,
    itens: resumoItens(itens), subtotal: Number(p.subtotal), taxa_entrega: Number(p.taxa_entrega), total: Number(p.total),
    pagamento: [nomePg(p.forma_pagamento), nomePg(p.forma_pagamento_2)].filter(Boolean).join(" + ") + (p.tipo_cartao_entrega ? ` (${p.tipo_cartao_entrega})` : ""),
    troco_para: p.troco_para == null ? null : Number(p.troco_para), entrega_paga_pela_loja: !!p.frete_gratis && p.frete_absorvido_por === "loja",
    observacao: formDoPedido(p).observacao,
  }
}
const ROTULO: Record<string, string> = { cliente: "nome do cliente", telefone: "telefone", endereco: "endereço", itens: "itens", subtotal: "valor dos produtos", taxa_entrega: "taxa de entrega", total: "valor total", pagamento: "forma de pagamento", troco_para: "troco", entrega_paga_pela_loja: "quem paga a entrega", observacao: "observação" }

async function avisarMotoboy(sb: Sb, motoboy_id: string, title: string, body: string, tag: string) {
  if (!initVapid()) return
  const { data: m } = await sb.from("motoboys").select("push_subscription").eq("id", motoboy_id).maybeSingle()
  // Só serviços de push conhecidos (mesma trava do resto do app)
  const subs: any[] = (Array.isArray(m?.push_subscription) ? m!.push_subscription : m?.push_subscription ? [m.push_subscription] : []).filter(inscricaoValida)
  await Promise.allSettled(subs.map(s => webpush.sendNotification(s, JSON.stringify({ title, body, tag, url: "/motoboy" }), { urgency: "high" }).catch(() => {})))
}

export async function PATCH(req: NextRequest) {
  const sess = requireLoja(req)
  if (!sess) return unauthorized()
  const loja_id = sess.loja_id
  const body = await req.json().catch(() => ({}))
  const sb = adminSb()
  const { loja, erro: e } = await lojaAtiva(sb, loja_id)
  if (e) return e
  const atual = await pedidoDaLoja(sb, body.id, loja_id)
  if (!atual) return erro("Pedido não encontrado.", 404)
  if (atual.excluido_pela_loja_em) return erro("Este pedido foi excluído.", 409)
  const regra = REGRA_AVULSA(atual.status)
  if (regra.editar === "nao") return erro(regra.motivo, 409)

  const formAtual = formDoPedido(atual)
  const itensAtuais: ItemValidado[] = (atual.itens ?? []).map((i: any) => ({ produto_id: i.produto_id, nome: i.nome, preco: Number(i.preco), quantidade: i.quantidade, observacao: i.observacao ?? "", adicionais: i.adicionais ?? [], precoAd: (i.adicionais ?? []).reduce((t: number, a: any) => t + Number(a.preco ?? 0), 0) }))
  const parcial = regra.editar === "parcial"
  // Entrega já saiu da loja: só nome, telefone, referência e observação. O resto continua como está.
  const efetivo = parcial ? {
    cliente_nome: body.cliente_nome, cliente_tel: body.cliente_tel, referencia: body.referencia, observacao: body.observacao,
    endereco: formAtual.endereco, bairro: formAtual.bairro, cidade: formAtual.cidade, zona_rural: formAtual.zona_rural, detalhe_rural: formAtual.detalhe_rural,
    cliente_lat: atual.lat_entrega == null ? null : Number(atual.lat_entrega), cliente_lng: atual.lng_entrega == null ? null : Number(atual.lng_entrega),
    forma_pagamento: atual.forma_pagamento, forma_pagamento_2: atual.forma_pagamento_2, valor_pagamento_1: atual.valor_pagamento_1 == null ? null : Number(atual.valor_pagamento_1),
    tipo_maquininha: atual.tipo_cartao_entrega, troco_para: atual.troco_para == null ? null : Number(atual.troco_para), frete_pago_por: formAtual.frete_pago_por,
  } : body
  const m = await montar(sb, loja_id, loja, efetivo, {
    taxaAtual: Number(atual.taxa_entrega), formAtual, latAtual: atual.lat_entrega == null ? null : Number(atual.lat_entrega), lngAtual: atual.lng_entrega == null ? null : Number(atual.lng_entrega),
    produtosNoPedido: new Set((atual.itens ?? []).map((i: any) => i.produto_id)), itensAtuais: parcial ? itensAtuais : undefined, subtotalFixo: parcial ? Number(atual.subtotal) : undefined,
  })
  if (m instanceof NextResponse) return m

  const taxaMudou = Math.abs(m.taxa - Number(atual.taxa_entrega)) > 0.004
  // 1º passo: devolve os valores novos para o lojista conferir (principalmente a taxa nova, se o endereço mudou)
  if (body.simular) return NextResponse.json({ ok: true, taxa_atual: Number(atual.taxa_entrega), taxa_nova: m.taxa, subtotal: m.campos.subtotal, total: m.campos.total, taxa_mudou: taxaMudou })
  if (taxaMudou && Math.abs(Number(body.taxa_confirmada) - m.taxa) > 0.004)
    return erro(`A taxa de entrega para o novo endereço é ${R(m.taxa)}. Confira e confirme de novo.`, 409, { taxa_nova: m.taxa })

  const novoItens = m.itens
  const depoisPedido = { ...atual, ...m.campos }
  const antes = retrato(atual, atual.itens ?? []), depois = retrato(depoisPedido, novoItens ?? atual.itens ?? [])
  const alteracoes = Object.keys(antes).filter(k => JSON.stringify((antes as any)[k]) !== JSON.stringify((depois as any)[k])).map(k => ROTULO[k] ?? k)
  if (!alteracoes.length && JSON.stringify(formAtual) === JSON.stringify(m.form)) return NextResponse.json({ ok: true, sem_mudanca: true })

  const { data: r, error } = await sb.rpc("pedido_loja_editar", {
    p_pedido: atual.id, p_loja: loja_id, p_status: regra.status,
    p_campos: m.campos,
    p_itens: novoItens ? novoItens.map(i => ({ produto_id: i.produto_id, nome: i.nome, preco: i.preco, quantidade: i.quantidade, observacao: i.observacao, adicionais: i.adicionais })) : null,
    p_hist: { responsavel: `Loja ${loja!.nome}`, alteracoes: alteracoes.length ? alteracoes : ["endereço"], antes, depois, dispositivo: (req.headers.get("user-agent") ?? "").slice(0, 200) },
  })
  if (error) { console.error("[pedido-loja] editar:", error.message); return erro("Não foi possível salvar as alterações. Tente de novo.", 500) }
  if (!r?.ok) return erro(r?.erro === "status" ? "O pedido mudou de etapa enquanto você editava. Abra de novo para ver o que ainda dá para alterar." : "Pedido não encontrado.", 409)

  // Motoboy já com a corrida: avisa o que mudou (o app dele atualiza os dados sozinho em até 15 s)
  if (r.motoboy_id) await avisarMotoboy(sb, r.motoboy_id, `Pedido #${r.codigo} alterado pela loja`, `Mudou: ${alteracoes.join(", ")}. Confira no app antes de seguir.`, `alterado-${atual.id}`)

  const { data: novo } = await sb.from("pedidos").select("*, itens:itens_pedido(*)").eq("id", atual.id).single()
  return NextResponse.json({ ok: true, pedido: novo, alteracoes })
}

export async function DELETE(req: NextRequest) {
  const sess = requireLoja(req)
  if (!sess) return unauthorized()
  const loja_id = sess.loja_id
  const body = await req.json().catch(() => ({}))
  const sb = adminSb()
  const atual = await pedidoDaLoja(sb, body.id, loja_id)
  if (!atual) return erro("Pedido não encontrado.", 404)
  const regra = REGRA_AVULSA(atual.status)
  if (!regra.excluir) return erro(regra.motivoExcluir, 409)
  const { data: loja } = await sb.from("lojas").select("nome").eq("id", loja_id).single()
  const { data: r, error } = await sb.rpc("pedido_loja_excluir", {
    p_pedido: atual.id, p_loja: loja_id, p_status: regra.statusExcluir,
    p_hist: { responsavel: `Loja ${loja?.nome ?? ""}`.trim(), antes: retrato(atual, atual.itens ?? []), dispositivo: (req.headers.get("user-agent") ?? "").slice(0, 200) },
  })
  if (error) { console.error("[pedido-loja] excluir:", error.message); return erro("Não foi possível excluir agora. Tente de novo.", 500) }
  if (!r?.ok) return erro(r?.erro === "status" ? "O pedido mudou de etapa e não pode mais ser excluído por aqui." : r?.erro === "pagamento_online" ? "Este pedido tem pagamento online. Cancele pelo painel de Pedidos." : "Pedido não encontrado.", 409)
  // Saiu da lista dos motoboys (status cancelado). Quem já estava com a corrida recebe o aviso.
  if (r.motoboy_id) await avisarMotoboy(sb, r.motoboy_id, `Pedido #${r.codigo} cancelado pela loja`, "A loja excluiu este pedido. Não precisa mais buscar.", `cancelado-${atual.id}`)
  return NextResponse.json({ ok: true })
}
