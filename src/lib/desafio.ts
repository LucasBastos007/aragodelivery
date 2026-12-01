// Desafio dos Entregadores (Lucas, 01/12/2026). Regras de pontos e categorias ficam na linha do desafio no banco
// (tabela `desafios`), então um próximo desafio é só uma linha nova: período, pontos, motivos e categorias.
// Os pontos não têm nenhuma ligação com saldo, repasse, saque ou ganho do motoboy.
// Só o servidor usa este arquivo (chave service_role). As rotas conferem a sessão antes de chamar.
import type { SupabaseClient } from "@supabase/supabase-js"
import { inscricaoValida } from "@/lib/pushHosts"

export * from "@/lib/desafioRegras"
import { categoriaDe, pts, brl, type Desafio, type Lancamento, type Participante } from "@/lib/desafioRegras"
const CAMPOS_LANC = "id,motoboy_id,origem,tipo,pontos,pedido_id,pedido_codigo,ocorrido_em,motivo,justificativa,admin_nome,estorna_id,retroativo,criado_em"

/** O desafio que vale agora: o aberto mais recente; se não houver, o último finalizado (resultado fica para consulta). */
export async function desafioAtual(sb: SupabaseClient): Promise<Desafio | null> {
  const { data } = await sb.from("desafios").select("*").eq("ativo", true).order("inicio", { ascending: false }).limit(5)
  const lista = (data ?? []) as Desafio[]
  return lista.find(d => d.status === "aberto") ?? lista[0] ?? null
}

/** Extrato inteiro do desafio (ou de um motoboy), paginado de 1000 em 1000. */
export async function lancamentos(sb: SupabaseClient, desafioId: string, motoboyId?: string): Promise<Lancamento[]> {
  const out: Lancamento[] = []
  for (let i = 0; i < 200_000; i += 1000) {
    let q = sb.from("desafio_lancamentos").select(CAMPOS_LANC).eq("desafio_id", desafioId)
    if (motoboyId) q = q.eq("motoboy_id", motoboyId)
    const { data, error } = await q.order("ocorrido_em").order("id").range(i, i + 999)
    if (error) throw error
    out.push(...((data ?? []) as Lancamento[]))
    if ((data ?? []).length < 1000) break
  }
  return out
}

// Rodar a sincronização no máximo uma vez a cada 60 s por servidor (o cron roda a cada 10 min de qualquer jeito)
let ultimaSync = 0
/**
 * Conta os pontos automáticos (função do banco, que não duplica) e manda os avisos de categoria nova.
 * Na primeira rodada (retroativa) só registra a categoria de cada um, sem disparar aviso em massa.
 */
export async function sincronizar(sb: SupabaseClient, d: Desafio, forcar = false) {
  if (d.status === "finalizado") return null
  if (!forcar && Date.now() - ultimaSync < 60_000) return null
  ultimaSync = Date.now()
  const { data, error } = await sb.rpc("desafio_sincronizar", { p_desafio: d.id })
  if (error) throw error
  const r = data as { retroativo?: boolean; entregas?: number; pontualidade?: number; avaliacoes?: number; estornos?: number }
  await avisarCategorias(sb, d, !!r?.retroativo)
  return r
}

/** Aviso de categoria nova: só sobe (perdeu e recuperou pontos não repete o aviso). Desclassificado não recebe. */
export async function avisarCategorias(sb: SupabaseClient, d: Desafio, silencioso: boolean) {
  const [{ data: parts }, lancs] = await Promise.all([
    sb.from("desafio_participantes").select("motoboy_id,desclassificado,categoria_avisada").eq("desafio_id", d.id),
    lancamentos(sb, d.id),
  ])
  const soma = new Map<string, number>()
  for (const l of lancs) soma.set(l.motoboy_id, (soma.get(l.motoboy_id) ?? 0) + l.pontos)
  const ord = [...d.regras.categorias].sort((a, b) => a.meta - b.meta)
  for (const p of (parts ?? []) as Participante[]) {
    const c = categoriaDe(soma.get(p.motoboy_id) ?? 0, d.regras.categorias)
    const jaAvisado = ord.findIndex(x => x.codigo === p.categoria_avisada)
    if (c.indice <= jaAvisado || !c.atual) continue
    await sb.from("desafio_participantes").update({ categoria_avisada: c.atual.codigo }).eq("desafio_id", d.id).eq("motoboy_id", p.motoboy_id)
    if (silencioso || p.desclassificado) continue
    const maxima = c.indice === ord.length - 1
    const titulo = maxima ? `Você alcançou a categoria máxima do ${d.nome}!` : c.indice === 0 ? `Parabéns! Você alcançou a categoria ${c.atual.nome}!` : `Você subiu para a categoria ${c.atual.nome}!`
    const corpo = maxima ? `Categoria ${c.atual.nome} conquistada. Premiação estimada de ${brl(c.atual.premio)}.`
      : `Premiação estimada de ${brl(c.atual.premio)}. Faltam ${pts(c.faltam)} para a categoria ${c.proxima?.nome}.`
    await avisar(sb, d.id, p.motoboy_id, `categoria:${c.atual.codigo}`, titulo, corpo)
  }
}

/** Grava o aviso (uma vez por chave) e manda notificação no celular do motoboy, só em produção. */
export async function avisar(sb: SupabaseClient, desafioId: string, motoboyId: string, chave: string, titulo: string, corpo: string) {
  const { data, error } = await sb.from("desafio_avisos").insert({ desafio_id: desafioId, motoboy_id: motoboyId, chave, titulo, corpo }).select("id").maybeSingle()
  if (error || !data) return false // chave repetida: já avisado
  if (process.env.NODE_ENV !== "production") return true
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY
  if (!pub || !priv) return true
  const { data: m } = await sb.from("motoboys").select("push_subscription").eq("id", motoboyId).maybeSingle()
  const subs = (Array.isArray(m?.push_subscription) ? m!.push_subscription : m?.push_subscription ? [m.push_subscription] : []).filter(inscricaoValida)
  if (!subs.length) return true
  const wp = (await import("web-push")).default
  wp.setVapidDetails(process.env.VAPID_EMAIL ?? "mailto:admin@chegodelivery.com", pub, priv)
  const payload = JSON.stringify({ title: titulo, body: corpo, url: "/motoboy/desafio", tag: `desafio-${chave}` })
  const r = await Promise.allSettled(subs.map((s: unknown) => wp.sendNotification(s as never, payload)))
  if (r.some(x => x.status === "fulfilled")) await sb.from("desafio_avisos").update({ push_enviado_em: new Date().toISOString() }).eq("id", data.id)
  return true
}


/** Data (YYYY-MM-DD) de Brasília dentro do período do desafio, devolvida como meio-dia de Brasília em ISO. */
export function ocorrenciaNoPeriodo(d: Desafio, ymd: string, hora?: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null
  const h = hora && /^([01]\d|2[0-3]):[0-5]\d$/.test(hora) ? hora : "12:00"
  const iso = new Date(`${ymd}T${h}:00-03:00`).toISOString()
  return iso >= new Date(d.inicio).toISOString() && iso <= new Date(d.fim).toISOString() ? iso : null
}
