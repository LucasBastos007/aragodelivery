// Regras puras do Desafio dos Entregadores (01/12/2026): tipos, categoria e resumo do extrato.
// Sem banco e sem segredo, então serve tanto para o servidor quanto para a tela do admin.

export type Categoria = { codigo: string; nome: string; meta: number; premio: number }
export type Motivo = { codigo: string; nome: string; pontos: number | null }
export type Regras = {
  pontos: { entrega: number; pontualidade: number; avaliacao: number }
  prazo_apos_coleta_min: number
  nota_minima_positiva: number
  categorias: Categoria[]
  positivos: Motivo[]
  negativos: Motivo[]
}
export type Desafio = { id: string; slug: string; nome: string; inicio: string; fim: string; ativo: boolean; status: "aberto" | "finalizado"; regras: Regras; primeira_sincronizacao_em: string | null; finalizado_em: string | null; finalizado_por: string | null }
export type Lancamento = { id: string; motoboy_id: string; origem: "automatico" | "manual"; tipo: string; pontos: number; pedido_id: string | null; pedido_codigo: string | null; ocorrido_em: string; motivo: string; justificativa: string | null; admin_nome: string | null; estorna_id: string | null; retroativo: boolean; criado_em: string }
export type Participante = { motoboy_id: string; desclassificado: boolean; categoria_avisada: string | null; pontos_finais: number | null; categoria_final: string | null; premio_final: number | null; premio_validado_em: string | null; premio_validado_por: string | null; premio_pago_em: string | null; premio_pago_por: string | null }

export const TIPOS_AUTO = ["entrega", "pontualidade", "avaliacao"] as const

/** Categoria pela pontuação líquida. Prêmio não acumula: vale só a maior categoria alcançada. */
export function categoriaDe(pontos: number, cats: Categoria[]) {
  const ord = [...cats].sort((a, b) => a.meta - b.meta)
  let atual: Categoria | null = null
  for (const c of ord) if (pontos >= c.meta) atual = c
  const proxima = ord.find(c => c.meta > pontos) ?? null
  return { atual, proxima, faltam: proxima ? proxima.meta - pontos : 0, premio: atual?.premio ?? 0, indice: atual ? ord.indexOf(atual) : -1 }
}

export type Resumo = {
  entregas: number; noPrazo: number; avaliacoes: number
  automaticos: number; manuaisPositivos: number; descontos: number; liquido: number
}
/** Resumo de um motoboy a partir do extrato. Estorno desconta do grupo do lançamento original. */
export function resumir(lancs: Lancamento[]): Resumo {
  const porId = new Map(lancs.map(l => [l.id, l]))
  const estornados = new Set(lancs.filter(l => l.estorna_id).map(l => l.estorna_id!))
  const r: Resumo = { entregas: 0, noPrazo: 0, avaliacoes: 0, automaticos: 0, manuaisPositivos: 0, descontos: 0, liquido: 0 }
  for (const l of lancs) {
    r.liquido += l.pontos
    const base = l.estorna_id ? porId.get(l.estorna_id) : l
    if (!base) continue
    const auto = (TIPOS_AUTO as readonly string[]).includes(base.tipo)
    if (auto) r.automaticos += l.pontos
    else if (base.pontos > 0) r.manuaisPositivos += l.pontos
    else r.descontos += -l.pontos
    if (!l.estorna_id && !estornados.has(l.id)) {
      if (l.tipo === "entrega") r.entregas++
      else if (l.tipo === "pontualidade") r.noPrazo++
      else if (l.tipo === "avaliacao") r.avaliacoes++
    }
  }
  return r
}

export const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
export const pts = (n: number) => `${n.toLocaleString("pt-BR")} ${Math.abs(n) === 1 ? "ponto" : "pontos"}`
