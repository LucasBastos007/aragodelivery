// Aviso no WhatsApp da equipe a cada mensagem do cliente no chat de suporte (pedido do Lucas, 03/12/2026).
// Liga/desliga e números em configuracoes.chave = "aviso_suporte_whats" (JSON):
//   { "ativo": true, "para": ["<DDD + número>"] }
// Sem a chave (ou ativo=false) não envia nada. Falha no WhatsApp nunca atrapalha o chat.
import { enviarTexto, zapiOk } from "@/lib/whatsSuporte"
import type { Conversa } from "@/lib/suporteRobo"

const SITE = () => process.env.NEXT_PUBLIC_SITE_URL ?? "https://chegodelivery.com"

export async function avisarSuporteWhats(sb: any, c: Conversa, mensagem: string): Promise<void> {
  try {
    if (!zapiOk()) return
    const { data } = await sb.from("configuracoes").select("valor").eq("chave", "aviso_suporte_whats").maybeSingle()
    const cfg = JSON.parse(data?.valor ?? "{}") as { ativo?: boolean; para?: string[] }
    if (!cfg.ativo || !cfg.para?.length) return
    const [{ data: cli }, { data: p }, { data: atual }] = await Promise.all([
      sb.from("clientes").select("nome").eq("id", c.cliente_id).maybeSingle(),
      c.pedido_id ? sb.from("pedidos").select("codigo, loja:lojas(nome)").eq("id", c.pedido_id).maybeSingle() : Promise.resolve({ data: null }),
      sb.from("suporte_conversas").select("estado").eq("id", c.id).maybeSingle(),
    ])
    const nome = String(cli?.nome ?? "").trim().split(/\s+/)[0] || "Cliente"
    const texto = [
      "*Mensagem no suporte do Chegô*",
      "",
      `${nome}${p ? `, pedido #${p.codigo}${p.loja?.nome ? ` (${p.loja.nome})` : ""}` : ""}:`,
      `"${mensagem.slice(0, 400)}"`,
      "",
      atual?.estado === "equipe" ? "*O cliente está esperando a equipe responder.*" : "O robô está atendendo.",
      `${SITE()}/chego-ctrl/atendimento?c=${c.id}`,
    ].join("\n")
    const envio = Promise.allSettled(cfg.para.map(t => {
      const d = t.replace(/\D/g, "")
      return enviarTexto(d.length <= 11 ? `55${d}` : d, texto)
    })).then(rs => rs.forEach(r => { if (r.status === "rejected") console.error("[AVISO SUPORTE WHATS] falhou", r.reason?.message) }))
    await Promise.race([envio, new Promise(r => setTimeout(r, 4000))])
  } catch (e: any) { console.error("[AVISO SUPORTE WHATS] erro", e?.message) }
}
