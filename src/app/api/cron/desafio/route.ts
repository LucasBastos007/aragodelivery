export const dynamic = "force-dynamic"
export const maxDuration = 60
import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { desafioAtual, sincronizar } from "@/lib/desafio"

// Desafio dos Entregadores (01/12/2026): a cada 10 min conta as entregas e avaliações novas e avisa quem
// mudou de categoria. A contagem também roda quando o admin ou o motoboy abrem a tela do desafio.
// A função do banco não duplica pontos, então rodar de novo não muda nada. Depois de 31/12 23h59 nenhuma
// entrega nova entra (o período fica na linha do desafio) e, depois de validado, a rotina não mexe em nada.
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })

export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const d = await desafioAtual(sb)
    if (!d) return NextResponse.json({ ok: true, desafio: null })
    const r = await sincronizar(sb, d, true)
    return NextResponse.json({ ok: true, desafio: d.slug, resultado: r })
  } catch (e) {
    console.error("cron desafio", e)
    return NextResponse.json({ error: "falhou" }, { status: 500 })
  }
}
