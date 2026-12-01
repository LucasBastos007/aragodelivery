export const dynamic = "force-dynamic"
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { requireMotoboy, unauthorized } from "@/lib/session"
import { categoriaDe, desafioAtual, lancamentos, resumir, sincronizar } from "@/lib/desafio"

// Desafio de Dezembro no app do motoboy (01/12/2026). Somente consulta, e somente os dados do próprio
// motoboy: o id sai da sessão (cookie assinado), nunca do que o celular manda. Não há rota para ele
// lançar, editar ou apagar pontos. O único POST marca os avisos dele como lidos.
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })

export async function GET(req: NextRequest) {
  const s = requireMotoboy(req); if (!s) return unauthorized()
  const id = s.motoboy_id
  try {
    const d = await desafioAtual(sb)
    if (!d) return NextResponse.json({ desafio: null })
    await sincronizar(sb, d).catch(() => null)
    const [{ data: part }, lancs, { data: avisos }] = await Promise.all([
      sb.from("desafio_participantes").select("desclassificado,pontos_finais,categoria_final,premio_final,premio_validado_em,premio_pago_em").eq("desafio_id", d.id).eq("motoboy_id", id).maybeSingle(),
      lancamentos(sb, d.id, id),
      sb.from("desafio_avisos").select("id,titulo,corpo,criado_em,lido_em").eq("desafio_id", d.id).eq("motoboy_id", id).order("criado_em", { ascending: false }).limit(30),
    ])
    const r = resumir(lancs)
    const c = categoriaDe(r.liquido, d.regras.categorias)
    // Extrato para o motoboy: sem o nome de quem lançou na administração
    const extrato = lancs.map(l => ({ id: l.id, ocorrido_em: l.ocorrido_em, motivo: l.motivo, pedido: l.pedido_codigo, pontos: l.pontos, origem: l.origem, justificativa: l.justificativa, estorno: !!l.estorna_id }))
      .sort((a, b) => b.ocorrido_em.localeCompare(a.ocorrido_em))
    return NextResponse.json({
      desafio: { nome: d.nome, inicio: d.inicio, fim: d.fim, status: d.status, regras: { pontos: d.regras.pontos, prazo_apos_coleta_min: d.regras.prazo_apos_coleta_min, nota_minima_positiva: d.regras.nota_minima_positiva, categorias: d.regras.categorias, positivos: d.regras.positivos, negativos: d.regras.negativos } },
      participa: !!part, desclassificado: !!part?.desclassificado, final: part?.premio_validado_em ? { pontos: part.pontos_finais, categoria: part.categoria_final, premio: Number(part.premio_final ?? 0), pago: !!part.premio_pago_em } : null,
      resumo: r, categoria: c.atual?.codigo ?? null, proxima: c.proxima?.codigo ?? null, faltam: c.faltam, premio: part?.desclassificado ? 0 : c.premio,
      extrato, avisos: avisos ?? [], agora: new Date().toISOString(),
    })
  } catch (e) {
    console.error("desafio motoboy", e)
    return NextResponse.json({ error: "O desafio não carregou agora. Tente de novo em instantes." }, { status: 503 })
  }
}

export async function POST(req: NextRequest) {
  const s = requireMotoboy(req); if (!s) return unauthorized()
  const d = await desafioAtual(sb)
  if (!d) return NextResponse.json({ ok: true })
  await sb.from("desafio_avisos").update({ lido_em: new Date().toISOString() }).eq("desafio_id", d.id).eq("motoboy_id", s.motoboy_id).is("lido_em", null)
  return NextResponse.json({ ok: true })
}
