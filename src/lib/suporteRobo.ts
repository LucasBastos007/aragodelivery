// Robô do chat de suporte (pedido do Lucas, 28/11/2026). O cliente conversa dentro do app, sem ir
// pro WhatsApp. O robô NÃO usa IA: segue o fluxo de cada assunto olhando o status real do pedido.
// Tudo que depende de decisão (reembolso, item errado, cobrança) vai pra equipe, que responde no
// admin (Atendimento). Mudança no pedido (acrescentar/tirar/trocar) vai pra loja aceitar ou recusar.
//
// Regras que o Lucas pediu:
// - Cancelar: só antes da loja começar a preparar. Preparando, pronto ou saiu pra entrega: não dá.
// - Atrasado: explicar onde o pedido está; se está chovendo (corrida dinâmica ligada), dizer.
// - Pedido atrasado: o robô avisa o cliente antes dele reclamar (cron suporte-atraso).
// - Acrescentar item: pedido ainda na cozinha → a loja recebe e aceita ou recusa.
import type { SupabaseClient } from "@supabase/supabase-js"
import { entregaMax } from "@/lib/tempoEntrega"
import { lerCorridaDinamica, dinamicaAtiva } from "@/lib/corridaDinamica"
import { desfazerCobrancas } from "@/lib/pagamentoDivididoServidor"
import { enviarPushAdmin } from "@/lib/pushAdmin"

export type Botao = { id: string; texto: string; link?: string }
export type Conversa = {
  id: string; cliente_id: string; pedido_id: string | null; assunto: string | null; etapa: string | null
  dados: Record<string, any>; estado: "robo" | "equipe" | "encerrada"
  nao_lidas_equipe: number; nao_lidas_cliente: number; criado_em: string; atualizado_em: string
}
type Pedido = {
  id: string; codigo: string; status: string; total: number; criado_em: string; aceito_em: string | null
  previsao_entrega_em: string | null; entregue_em: string | null; loja_id: string; cliente_id: string | null
  forma_pagamento: string | null; tipo: string | null; motivo_cancelamento: string | null
  asaas_payment_id: string | null; asaas_payment_id_2: string | null; pagamentos_online_confirmados: any
  forma_pagamento_2: string | null; nome_cliente: string | null
}

const brl = (v: number) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })
const semAc = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

export const ASSUNTOS: Botao[] = [
  { id: "a:atraso", texto: "Meu pedido está atrasado" },
  { id: "a:mudar", texto: "Quero mudar ou acrescentar algo" },
  { id: "a:errado", texto: "Veio item errado ou faltando" },
  { id: "a:pagamento", texto: "Problema com o pagamento" },
  { id: "a:cancelar", texto: "Quero cancelar o pedido" },
  { id: "a:outro", texto: "Outro assunto" },
]
const FIM: Botao[] = [{ id: "fim:ok", texto: "Resolveu, obrigado" }, { id: "fim:equipe", texto: "Falar com a equipe" }]
const MOTIVO: Record<string, string> = { timeout_aceite: "a loja não aceitou a tempo", gateway_cancelado: "o pagamento não foi concluído", cliente_cancelou: "você pediu o cancelamento" }
const NA_COZINHA = new Set(["pendente", "aceito", "preparando"])
const CANCELAVEIS = new Set(["aguardando_pagamento", "pendente"])
const ONDE: Record<string, string> = {
  aguardando_pagamento: "ainda está esperando o pagamento",
  pendente: "chegou na loja e está esperando ela aceitar",
  aceito: "foi aceito e a loja vai começar a preparar",
  preparando: "está sendo preparado",
  pronto: "já está pronto e estamos chamando o motoboy",
  aguardando_aceite: "já está pronto e estamos chamando o motoboy",
  indo_para_loja: "está pronto e o motoboy está indo buscar",
  na_loja: "está com o motoboy, que já chegou na loja",
  coletado: "saiu pra entrega",
  em_rota: "saiu pra entrega e está a caminho",
}

// ── Push ───────────────────────────────────────────────────────────────────────────────────
async function webpush() {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "", priv = process.env.VAPID_PRIVATE_KEY ?? ""
  if (!pub || !priv) return null
  const wp = await import("web-push")
  wp.setVapidDetails(process.env.VAPID_EMAIL ?? "mailto:admin@chegodelivery.com", pub, priv)
  return wp
}
export async function pushCliente(sb: SupabaseClient, clienteId: string, msg: { title: string; body: string; url: string; tag: string }) {
  try {
    const wp = await webpush(); if (!wp) return
    const { data } = await sb.from("push_subscriptions").select("subscription").eq("tipo", "cliente").eq("cliente_id", clienteId)
    await Promise.allSettled((data ?? []).map((s: any) => wp.sendNotification(s.subscription, JSON.stringify(msg))))
  } catch { /* push nunca derruba o chat */ }
}
export async function pushLoja(sb: SupabaseClient, lojaId: string, msg: { title: string; body: string; url: string; tag: string }) {
  try {
    const wp = await webpush(); if (!wp) return
    const { data } = await sb.from("lojas").select("push_subscription").eq("id", lojaId).maybeSingle()
    if (data?.push_subscription) await wp.sendNotification(data.push_subscription as any, JSON.stringify(msg))
  } catch { /* idem */ }
}

// ── Banco ──────────────────────────────────────────────────────────────────────────────────
export async function falar(sb: SupabaseClient, c: Conversa, autor: "robo" | "equipe" | "loja" | "sistema" | "cliente", texto: string, botoes: Botao[] | null = null) {
  await sb.from("suporte_mensagens").insert({ conversa_id: c.id, autor, texto, botoes })
}
async function salvar(sb: SupabaseClient, c: Conversa, mud: Partial<Conversa>) {
  Object.assign(c, mud)
  await sb.from("suporte_conversas").update({ ...mud, atualizado_em: new Date().toISOString() }).eq("id", c.id)
}
async function lerPedido(sb: SupabaseClient, id: string | null): Promise<Pedido | null> {
  if (!id) return null
  const { data } = await sb.from("pedidos").select("id, codigo, status, total, criado_em, aceito_em, previsao_entrega_em, entregue_em, loja_id, cliente_id, forma_pagamento, forma_pagamento_2, tipo, motivo_cancelamento, asaas_payment_id, asaas_payment_id_2, pagamentos_online_confirmados, nome_cliente").eq("id", id).maybeSingle()
  return (data as Pedido) ?? null
}

/** Hora prevista de entrega: a gravada no pedido ou criação + tempo máximo da loja (+ deslocamento). */
export async function previsaoDe(sb: SupabaseClient, p: Pedido): Promise<Date> {
  if (p.previsao_entrega_em) return new Date(p.previsao_entrega_em)
  const { data: l } = await sb.from("lojas").select("tempo_min, tempo_max").eq("id", p.loja_id).maybeSingle()
  return new Date(Date.parse(p.criado_em) + entregaMax(l as any) * 60000)
}
export async function chovendo(sb: SupabaseClient) {
  try { const d = await lerCorridaDinamica(sb); return dinamicaAtiva(d) && /chuv/i.test(d.motivo || "chuva") } catch { return false }
}

/** Passa a conversa pra equipe: o robô para de responder e o admin recebe aviso. */
async function praEquipe(sb: SupabaseClient, c: Conversa, p: Pedido | null, resumo: string, texto = "Certo! Passei pra nossa equipe, que vai te responder aqui mesmo em poucos minutos.") {
  await falar(sb, c, "robo", texto)
  await falar(sb, c, "sistema", `Resumo pro atendimento: ${resumo}`)
  await salvar(sb, c, { estado: "equipe", etapa: null, nao_lidas_equipe: (c.nao_lidas_equipe || 0) + 1 })
  await enviarPushAdmin(sb, { title: "Atendimento: cliente esperando", body: `${p ? `#${p.codigo} · ` : ""}${resumo}`.slice(0, 140), tag: `suporte-${c.id}`, url: `/chego-ctrl/atendimento?c=${c.id}`, requireInteraction: true })
}

// ── Fluxos ─────────────────────────────────────────────────────────────────────────────────
async function fluxoAtraso(sb: SupabaseClient, c: Conversa, p: Pedido | null) {
  if (!p) return praEquipe(sb, c, null, "Cliente diz que o pedido está atrasado (sem pedido ligado à conversa).")
  if (p.status === "entregue") {
    await falar(sb, c, "robo", `Aqui aparece que o pedido #${p.codigo} foi entregue${p.entregue_em ? ` às ${hora(p.entregue_em)}` : ""}. Ele não chegou até você?`, [{ id: "atraso:naochegou", texto: "Não recebi o pedido" }, { id: "fim:ok", texto: "Recebi, obrigado" }])
    return salvar(sb, c, { etapa: "atraso:entregue" })
  }
  if (p.status === "cancelado") {
    await falar(sb, c, "robo", `O pedido #${p.codigo} foi cancelado${MOTIVO[p.motivo_cancelamento ?? ""] ? ` porque ${MOTIVO[p.motivo_cancelamento ?? ""]}` : ""}. Se você já tinha pago, o estorno é automático.`, FIM)
    return salvar(sb, c, { etapa: "fim" })
  }
  if (p.status === "aguardando_pagamento") {
    await falar(sb, c, "robo", `O pedido #${p.codigo} ainda está esperando o pagamento. Assim que o Pix cair, a loja recebe e começa a preparar.`, [{ id: "link:pedido", texto: "Ver o pedido e o Pix", link: `/pedido/${p.codigo}` }, { id: "pag:pagueinao", texto: "Já paguei" }, { id: "fim:equipe", texto: "Falar com a equipe" }])
    return salvar(sb, c, { etapa: "fim" })
  }
  const prev = await previsaoDe(sb, p), atrasado = Date.now() > prev.getTime()
  const chuva = await chovendo(sb)
  let t = `Seu pedido #${p.codigo} ${ONDE[p.status] ?? "está em andamento"}.`
  if (!atrasado) t += ` A previsão é chegar até as ${hora(prev.toISOString())}, então ainda está no prazo.`
  else t += ` Ele passou da previsão (${hora(prev.toISOString())}) e nossa equipe já está vendo com a ${["pendente", "aceito", "preparando"].includes(p.status) ? "loja" : "entrega"}.`
  if (chuva) t += " Está chovendo por aqui, então as entregas estão um pouco mais lentas."
  if (["coletado", "em_rota"].includes(p.status)) t += " Dá pra acompanhar pela tela do pedido."
  await falar(sb, c, "robo", t, ["coletado", "em_rota", "na_loja", "indo_para_loja"].includes(p.status) ? [{ id: "link:pedido", texto: "Acompanhar o pedido", link: `/pedido/${p.codigo}` }, ...FIM] : FIM)
  if (atrasado) {
    if (p.status === "pendente") await pushLoja(sb, p.loja_id, { title: "Cliente esperando", body: `O pedido #${p.codigo} ainda não foi aceito.`, url: "/loja", tag: `atraso-${p.id}` })
    await enviarPushAdmin(sb, { title: "Pedido atrasado", body: `#${p.codigo}: cliente perguntou no chat (${p.status}).`, tag: `atraso-${p.id}`, url: `/chego-ctrl/atendimento?c=${c.id}` })
    await salvar(sb, c, { etapa: "fim", nao_lidas_equipe: (c.nao_lidas_equipe || 0) + 1 })
  } else await salvar(sb, c, { etapa: "fim" })
}

async function fluxoCancelar(sb: SupabaseClient, c: Conversa, p: Pedido | null) {
  if (!p) return praEquipe(sb, c, null, "Cliente quer cancelar (sem pedido ligado à conversa).")
  if (p.status === "cancelado") { await falar(sb, c, "robo", `O pedido #${p.codigo} já está cancelado.`, FIM); return salvar(sb, c, { etapa: "fim" }) }
  if (p.status === "entregue") { await falar(sb, c, "robo", `O pedido #${p.codigo} já foi entregue, então não dá mais pra cancelar. Se teve algum problema com ele, me conta.`, [{ id: "a:errado", texto: "Veio item errado ou faltando" }, ...FIM]); return salvar(sb, c, { etapa: "fim" }) }
  if (CANCELAVEIS.has(p.status)) {
    await falar(sb, c, "robo", `Dá pra cancelar sim, porque a loja ainda não começou a preparar. Quer mesmo cancelar o pedido #${p.codigo}?`, [{ id: "cancelar:sim", texto: "Sim, cancelar" }, { id: "cancelar:nao", texto: "Não, manter o pedido" }])
    return salvar(sb, c, { etapa: "cancelar:confirmar" })
  }
  const motivo = NA_COZINHA.has(p.status) ? "a loja já começou a preparar" : ["coletado", "em_rota"].includes(p.status) ? "ele já saiu pra entrega" : "ele já está pronto"
  await falar(sb, c, "robo", `Não dá pra cancelar o pedido #${p.codigo} porque ${motivo}.${NA_COZINHA.has(p.status) ? " Se quiser, dá pra pedir uma mudança na loja ou falar com a equipe." : " Se chegar alguma coisa errada, é só me chamar aqui."}`, [...(NA_COZINHA.has(p.status) ? [{ id: "a:mudar", texto: "Quero mudar algo" }] : []), ...FIM])
  await salvar(sb, c, { etapa: "fim" })
}

async function cancelarDeVerdade(sb: SupabaseClient, c: Conversa, p: Pedido) {
  const { data: upd } = await sb.from("pedidos").update({ status: "cancelado", cancelado_em: new Date().toISOString(), cancelado_por: "cliente", motivo_cancelamento: "cliente_cancelou", motivo_outro: "pelo chat de suporte" }).eq("id", p.id).in("status", [...CANCELAVEIS]).select("id")
  if (!upd?.length) {
    const atual = await lerPedido(sb, p.id)
    await falar(sb, c, "robo", `A loja acabou de aceitar o pedido, então ele não pode mais ser cancelado por aqui.`, FIM)
    if (atual) await enviarPushAdmin(sb, { title: "Cancelamento não feito", body: `#${p.codigo}: cliente pediu, mas a loja aceitou antes.`, tag: `canc-${p.id}`, url: `/chego-ctrl/atendimento?c=${c.id}` })
    return salvar(sb, c, { etapa: "fim" })
  }
  await desfazerCobrancas(p as any, p.status).catch(() => {})
  await pushLoja(sb, p.loja_id, { title: "Pedido cancelado", body: `O cliente cancelou o pedido #${p.codigo}.`, url: "/loja", tag: `canc-${p.id}` })
  await falar(sb, c, "robo", `Pronto, o pedido #${p.codigo} foi cancelado. Se você já tinha pago, o valor volta automaticamente.`, FIM)
  await salvar(sb, c, { etapa: "fim" })
}

async function fluxoMudar(sb: SupabaseClient, c: Conversa, p: Pedido | null) {
  if (!p) return praEquipe(sb, c, null, "Cliente quer mudar o pedido (sem pedido ligado à conversa).")
  if (!NA_COZINHA.has(p.status)) {
    const t = p.status === "aguardando_pagamento" ? "O pedido ainda está esperando o pagamento. Se quiser mudar, o mais rápido é cancelar e fazer de novo." : `O pedido #${p.codigo} já ${p.status === "entregue" ? "foi entregue" : p.status === "cancelado" ? "foi cancelado" : "saiu da cozinha"}, então não dá mais pra mudar. Se quiser algo a mais, faça um pedido novo.`
    await falar(sb, c, "robo", t, p.status === "aguardando_pagamento" ? [{ id: "a:cancelar", texto: "Cancelar o pedido" }, ...FIM] : FIM)
    return salvar(sb, c, { etapa: "fim" })
  }
  await falar(sb, c, "robo", "O que você quer mudar? A loja recebe o seu pedido aqui e responde na hora.", [
    { id: "mudar:acrescentar", texto: "Acrescentar um item" }, { id: "mudar:remover", texto: "Tirar um item" },
    { id: "mudar:trocar", texto: "Trocar um item" }, { id: "mudar:observacao", texto: "Mudar uma observação" },
  ])
  await salvar(sb, c, { etapa: "mudar:tipo" })
}

async function buscarProdutos(sb: SupabaseClient, lojaId: string, termo: string) {
  const { data } = await sb.from("produtos").select("id, nome, preco, disponivel, adicionais").eq("loja_id", lojaId).eq("disponivel", true).limit(400)
  const palavras = semAc(termo).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length > 2 && !/^(quero|mais|uma?|uns|umas|por|favor|acrescentar|colocar|pedido)$/.test(w))
  if (!palavras.length) return []
  return (data ?? [])
    .map((x: any) => ({ x, n: palavras.filter(w => semAc(x.nome).includes(w)).length }))
    .filter(r => r.n > 0)
    // item com escolha obrigatória (sabor/tamanho) não dá pra montar pelo chat: fica de fora
    .filter(r => !(Array.isArray(r.x.adicionais) && r.x.adicionais.some((g: any) => g?.obrigatorio || Number(g?.minimo) > 0)))
    .sort((a, b) => b.n - a.n).slice(0, 6).map(r => r.x as { id: string; nome: string; preco: number })
}

async function pedirPraLoja(sb: SupabaseClient, c: Conversa, p: Pedido, alt: { tipo: string; descricao: string; produto_id?: string | null; quantidade?: number; valor?: number }) {
  const { data } = await sb.from("suporte_alteracoes").insert({ conversa_id: c.id, pedido_id: p.id, loja_id: p.loja_id, tipo: alt.tipo, descricao: alt.descricao, produto_id: alt.produto_id ?? null, quantidade: alt.quantidade ?? 1, valor: alt.valor ?? 0 }).select("id").single()
  await pushLoja(sb, p.loja_id, { title: `Pedido #${p.codigo}: cliente pediu mudança`, body: alt.descricao, url: "/loja", tag: `alt-${data?.id}` })
  await falar(sb, c, "robo", `Mandei pra loja: "${alt.descricao}". Assim que ela responder, te aviso aqui.`)
  await salvar(sb, c, { etapa: "mudar:aguardando", dados: { ...c.dados, alteracao_id: data?.id } })
}

async function fluxoErrado(sb: SupabaseClient, c: Conversa, p: Pedido | null) {
  if (!p) return praEquipe(sb, c, null, "Cliente diz que veio item errado ou faltando (sem pedido ligado).")
  if (p.status !== "entregue") {
    await falar(sb, c, "robo", `O pedido #${p.codigo} ainda não foi entregue. Quando ele chegar, se faltar algo ou vier errado, é só voltar aqui.`, FIM)
    return salvar(sb, c, { etapa: "fim" })
  }
  const { data: itens } = await sb.from("itens_pedido").select("id, nome, quantidade").eq("pedido_id", p.id).limit(12)
  await falar(sb, c, "robo", "Poxa, sinto muito! Qual item teve problema?", [...(itens ?? []).map((i: any) => ({ id: `errado:item:${i.nome}`.slice(0, 120), texto: `${i.quantidade > 1 ? `${i.quantidade}x ` : ""}${i.nome}` })), { id: "errado:item:Outro", texto: "Outro" }])
  await salvar(sb, c, { etapa: "errado:item" })
}

async function fluxoPagamento(sb: SupabaseClient, c: Conversa) {
  await falar(sb, c, "robo", "Qual foi o problema com o pagamento?", [
    { id: "pag:pagueinao", texto: "Paguei e aparece como não pago" }, { id: "pag:duplicado", texto: "Fui cobrado duas vezes" },
    { id: "pag:reembolso", texto: "Quero o meu dinheiro de volta" }, { id: "pag:outro", texto: "Outro problema" },
  ])
  await salvar(sb, c, { etapa: "pag:tipo" })
}

function assuntoDoTexto(t: string): string | null {
  const s = semAc(t)
  if (/cancel/.test(s)) return "a:cancelar"
  if (/atras|demor|cade|chega|nao chegou|quanto tempo|previs/.test(s)) return "a:atraso"
  if (/acrescent|adicion|mais um|mais uma|colocar|tirar|trocar|sem cebola|observ/.test(s)) return "a:mudar"
  if (/falt|errad|veio sem|trocad|frio|estragad/.test(s)) return "a:errado"
  if (/pix|pag|cobr|estorn|reembols|dinheiro de volta/.test(s)) return "a:pagamento"
  return null
}

/** Ponto de entrada: o cliente tocou num botão ou escreveu. */
export async function responder(sb: SupabaseClient, c: Conversa, entrada: { botao?: string; texto?: string }) {
  const p = await lerPedido(sb, c.pedido_id)
  const b = entrada.botao ?? "", texto = (entrada.texto ?? "").trim()

  if (c.estado === "equipe") {
    await salvar(sb, c, { nao_lidas_equipe: (c.nao_lidas_equipe || 0) + 1 })
    await enviarPushAdmin(sb, { title: "Atendimento: nova mensagem", body: `${p ? `#${p.codigo}: ` : ""}${texto || b}`.slice(0, 140), tag: `suporte-${c.id}`, url: `/chego-ctrl/atendimento?c=${c.id}` })
    return
  }

  // Botões de assunto valem a qualquer momento
  const assunto = b.startsWith("a:") ? b : (!b && texto && (!c.etapa || c.etapa === "fim" || c.etapa === "inicio" || c.etapa === "outro:texto" || c.etapa === "pag:outro:texto")) ? assuntoDoTexto(texto) : null
  if (assunto) {
    await salvar(sb, c, { assunto: assunto.slice(2) })
    if (assunto === "a:atraso") return fluxoAtraso(sb, c, p)
    if (assunto === "a:cancelar") return fluxoCancelar(sb, c, p)
    if (assunto === "a:mudar") return fluxoMudar(sb, c, p)
    if (assunto === "a:errado") return fluxoErrado(sb, c, p)
    if (assunto === "a:pagamento") return fluxoPagamento(sb, c)
    await falar(sb, c, "robo", "Pode escrever aqui o que aconteceu que eu passo pra nossa equipe.")
    return salvar(sb, c, { etapa: "outro:texto" })
  }

  if (b === "fim:ok") { await falar(sb, c, "robo", "Que bom! Qualquer coisa é só chamar aqui. 🧡"); return salvar(sb, c, { estado: "encerrada", etapa: null }) }
  if (b === "fim:equipe") return praEquipe(sb, c, p, `Cliente pediu pra falar com a equipe (assunto: ${c.assunto ?? "não escolhido"}).`, "Certo! Chamei a nossa equipe. Pode ir escrevendo aqui que ela te responde em poucos minutos.")
  if (b === "atraso:naochegou") return praEquipe(sb, c, p, `URGENTE: pedido #${p?.codigo} aparece entregue, mas o cliente diz que não recebeu.`, "Vou passar agora pra nossa equipe conferir com o motoboy. Ela te responde aqui em poucos minutos.")

  if (b === "cancelar:sim" && p) return cancelarDeVerdade(sb, c, p)
  if (b === "cancelar:nao") { await falar(sb, c, "robo", "Beleza, o pedido continua. 😉", FIM); return salvar(sb, c, { etapa: "fim" }) }

  if (b.startsWith("mudar:") && p) {
    const tipo = b.slice(6)
    if (tipo === "acrescentar") { await falar(sb, c, "robo", "O que você quer acrescentar? Escreve o nome (ex.: coca lata, batata frita)."); return salvar(sb, c, { etapa: "mudar:busca" }) }
    if (["remover", "trocar", "observacao"].includes(tipo)) {
      const pergunta = tipo === "remover" ? "Qual item você quer tirar?" : tipo === "trocar" ? "Qual item você quer trocar, e por qual?" : "Qual observação você quer mandar pra loja? (ex.: sem cebola, bem passado)"
      await falar(sb, c, "robo", pergunta); return salvar(sb, c, { etapa: `mudar:texto:${tipo}` })
    }
  }
  if (b.startsWith("prod:") && p) {
    const [, id] = b.split(":")
    const { data: pr } = await sb.from("produtos").select("id, nome, preco").eq("id", id).eq("loja_id", p.loja_id).maybeSingle()
    if (!pr) { await falar(sb, c, "robo", "Não achei esse item agora. Pode escrever de novo?"); return salvar(sb, c, { etapa: "mudar:busca" }) }
    await falar(sb, c, "robo", `${pr.nome} (${brl(Number(pr.preco))}). Quantos?`, [1, 2, 3].map(n => ({ id: `qtd:${pr.id}:${n}`, texto: `${n}` })))
    return salvar(sb, c, { etapa: "mudar:qtd" })
  }
  if (b.startsWith("qtd:") && p) {
    const [, id, q] = b.split(":"), qtd = Math.max(1, Math.min(10, Number(q) || 1))
    const { data: pr } = await sb.from("produtos").select("id, nome, preco").eq("id", id).eq("loja_id", p.loja_id).maybeSingle()
    if (!pr) return
    return pedirPraLoja(sb, c, p, { tipo: "acrescentar", descricao: `Acrescentar ${qtd}x ${pr.nome} (${brl(Number(pr.preco) * qtd)})`, produto_id: pr.id, quantidade: qtd, valor: Number(pr.preco) * qtd })
  }

  if (b.startsWith("errado:item:")) {
    const item = b.slice(12)
    await falar(sb, c, "robo", `E o que aconteceu com ${item === "Outro" ? "o item" : item}?`, [{ id: `errado:tipo:faltou:${item}`.slice(0, 120), texto: "Não veio" }, { id: `errado:tipo:errado:${item}`.slice(0, 120), texto: "Veio errado" }, { id: `errado:tipo:ruim:${item}`.slice(0, 120), texto: "Veio com problema" }])
    return salvar(sb, c, { etapa: "errado:tipo" })
  }
  if (b.startsWith("errado:tipo:")) {
    const [, , tipo, ...resto] = b.split(":"), item = resto.join(":")
    const o = tipo === "faltou" ? "não veio" : tipo === "errado" ? "veio errado" : "veio com problema"
    await salvar(sb, c, { dados: { ...c.dados, problema: `${item}: ${o}` } })
    await falar(sb, c, "robo", "Se quiser, conta em poucas palavras o que aconteceu. Ou toque em enviar assim mesmo.", [{ id: "errado:enviar", texto: "Enviar assim mesmo" }])
    return salvar(sb, c, { etapa: "errado:texto" })
  }
  if (b === "errado:enviar") return praEquipe(sb, c, p, `Pedido #${p?.codigo}: ${c.dados?.problema ?? "item com problema"}.`, "Anotei tudo. A nossa equipe vai conferir com a loja e te responde aqui em poucos minutos.")

  if (b.startsWith("pag:")) {
    const t = b.slice(4)
    if (t === "pagueinao") {
      if (p && p.status !== "aguardando_pagamento" && p.status !== "cancelado") { await falar(sb, c, "robo", `Aqui o pagamento do pedido #${p.codigo} já aparece confirmado, e o pedido ${ONDE[p.status] ?? "está em andamento"}. 😉`, FIM); return salvar(sb, c, { etapa: "fim" }) }
      return praEquipe(sb, c, p, `Pedido #${p?.codigo}: cliente diz que pagou e aparece como não pago.`, "O Pix pode levar até 2 minutos pra cair. Já passei pra equipe conferir o seu pagamento, e ela te responde aqui.")
    }
    if (t === "outro") {
      await falar(sb, c, "robo", "Me conta o que aconteceu com o pagamento. Por exemplo: o valor veio diferente, o Pix não gerou, o cartão foi cobrado mas o pedido não apareceu…")
      return salvar(sb, c, { etapa: "pag:outro:texto" })
    }
    const resumo = t === "duplicado" ? "cliente diz que foi cobrado duas vezes" : t === "reembolso" ? "cliente pede o dinheiro de volta" : "outro problema de pagamento"
    return praEquipe(sb, c, p, `Pedido #${p?.codigo ?? "-"}: ${resumo}.`, "Entendi. Passei pra nossa equipe, que confere o pagamento e te responde aqui em poucos minutos.")
  }

  // Texto digitado dentro de uma etapa
  if (texto) {
    if (c.etapa === "mudar:busca" && p) {
      const achados = await buscarProdutos(sb, p.loja_id, texto)
      if (!achados.length) {
        await falar(sb, c, "robo", "Não achei esse item no cardápio da loja. Quer que eu mande o pedido assim mesmo pra loja ver?", [{ id: "mudar:livre", texto: "Mandar pra loja" }, { id: "mudar:acrescentar", texto: "Escrever de novo" }])
        return salvar(sb, c, { etapa: "mudar:livre", dados: { ...c.dados, livre: texto } })
      }
      await falar(sb, c, "robo", "Achei estes. Qual você quer?", achados.map(x => ({ id: `prod:${x.id}`, texto: `${x.nome} · ${brl(Number(x.preco))}` })))
      return salvar(sb, c, { etapa: "mudar:escolher" })
    }
    if (c.etapa?.startsWith("mudar:texto:") && p) {
      const tipo = c.etapa.slice(12) as "remover" | "trocar" | "observacao"
      const pre = tipo === "remover" ? "Tirar" : tipo === "trocar" ? "Trocar" : "Observação"
      return pedirPraLoja(sb, c, p, { tipo, descricao: `${pre}: ${texto}`.slice(0, 240) })
    }
    if (c.etapa === "pag:outro:texto") return praEquipe(sb, c, p, `Pedido #${p?.codigo ?? "-"}: problema de pagamento. Cliente: "${texto.slice(0, 200)}"`, "Entendi. Passei pra nossa equipe, que confere o pagamento e te responde aqui em poucos minutos.")
    if (c.etapa === "errado:texto") return praEquipe(sb, c, p, `Pedido #${p?.codigo}: ${c.dados?.problema ?? "item com problema"}. Cliente: "${texto.slice(0, 200)}"`, "Anotei tudo. A nossa equipe vai conferir com a loja e te responde aqui em poucos minutos.")
    if (c.etapa === "mudar:aguardando") { await falar(sb, c, "robo", "A loja ainda não respondeu. Assim que ela responder, te aviso aqui."); return }
    return praEquipe(sb, c, p, `Mensagem do cliente: "${texto.slice(0, 200)}"`)
  }
  if (b === "mudar:livre" && p) return pedirPraLoja(sb, c, p, { tipo: "acrescentar", descricao: `Acrescentar: ${String(c.dados?.livre ?? "").slice(0, 200)}` })
}

/** A loja respondeu a um pedido de mudança: conta pro cliente na conversa. */
export async function lojaRespondeu(sb: SupabaseClient, altId: string, lojaId: string, aceitar: boolean) {
  const { data: alt } = await sb.from("suporte_alteracoes").update({ status: aceitar ? "aceita" : "recusada", respondida_em: new Date().toISOString() }).eq("id", altId).eq("loja_id", lojaId).eq("status", "aguardando_loja").select("*").maybeSingle()
  if (!alt) return { ok: false }
  const { data: c } = await sb.from("suporte_conversas").select("*").eq("id", alt.conversa_id).maybeSingle()
  const { data: p } = await sb.from("pedidos").select("codigo, cliente_id").eq("id", alt.pedido_id).maybeSingle()
  if (c) {
    const conv = c as Conversa
    if (!aceitar) {
      await falar(sb, conv, "loja", `A loja não conseguiu fazer essa mudança: "${alt.descricao}". O seu pedido segue como estava.`, FIM)
      await salvar(sb, conv, { etapa: "fim", nao_lidas_cliente: (conv.nao_lidas_cliente || 0) + 1 })
    } else if (Number(alt.valor) > 0) {
      // Cobrança do item a mais: por enquanto a equipe manda como pagar (o Pix automático do
      // valor extra precisa da regra de repasse definida pelo Lucas antes de ligar).
      await falar(sb, conv, "loja", `A loja aceitou: "${alt.descricao}". ✅`)
      await falar(sb, conv, "robo", `Falta só o pagamento de ${brl(Number(alt.valor))}. A nossa equipe te manda aqui como pagar.`)
      await falar(sb, conv, "sistema", `Resumo pro atendimento: loja aceitou acrescentar no pedido #${p?.codigo}. Cobrar ${brl(Number(alt.valor))} do cliente.`)
      await salvar(sb, conv, { estado: "equipe", etapa: null, nao_lidas_cliente: (conv.nao_lidas_cliente || 0) + 1, nao_lidas_equipe: (conv.nao_lidas_equipe || 0) + 1 })
      await enviarPushAdmin(sb, { title: "Cobrar item a mais", body: `#${p?.codigo}: ${alt.descricao}`, tag: `alt-${alt.id}`, url: `/chego-ctrl/atendimento?c=${conv.id}`, requireInteraction: true })
    } else {
      await falar(sb, conv, "loja", `A loja aceitou: "${alt.descricao}". ✅`, FIM)
      await salvar(sb, conv, { etapa: "fim", nao_lidas_cliente: (conv.nao_lidas_cliente || 0) + 1 })
    }
    if (p?.cliente_id) await pushCliente(sb, p.cliente_id, { title: aceitar ? "A loja aceitou a mudança" : "A loja respondeu", body: alt.descricao, url: `/cliente/suporte?pedido=${p.codigo}`, tag: `alt-${alt.id}` })
  }
  return { ok: true }
}

/** Primeira mensagem de uma conversa nova. */
export async function boasVindas(sb: SupabaseClient, c: Conversa, nome: string) {
  await falar(sb, c, "robo", `Oi${nome ? `, ${nome}` : ""}! Aqui é o Cheguinho, do suporte do Chegô. Sobre o que você quer falar?`, ASSUNTOS)
  await salvar(sb, c, { etapa: "inicio" })
}
