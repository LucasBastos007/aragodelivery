"use client"

// Atendimento (28/11/2026): o chat de suporte dos clientes. O robô (Cheguinho) resolve o que dá
// sozinho e passa pra cá o que precisa de gente: aparece primeiro na lista, com o resumo do robô.
// Responder aqui assume a conversa (o robô para). "Devolver ao robô" volta o menu de assuntos.
import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"

type Conv = { id: string; cliente: string; assunto: string | null; estado: "robo" | "equipe" | "encerrada"; nao_lidas_equipe: number; atualizado_em: string; pedido: { codigo: string; status: string; loja: { nome: string } | null } | null; ultima: { texto: string; autor: string } | null }
type Msg = { id: number; autor: string; texto: string; criado_em: string }
type Alt = { id: string; descricao: string; criado_em: string }

const ASSUNTO: Record<string, string> = { atraso: "Atraso", mudar: "Mudar pedido", errado: "Item errado", pagamento: "Pagamento", cancelar: "Cancelar", outro: "Outro" }
const ESTADO: Record<string, [string, string]> = { equipe: ["Esperando a equipe", "#D7261E"], robo: ["Com o robô", "#1F5FBF"], encerrada: ["Encerrada", "#8A857C"] }
const hora = (iso: string) => {
  const d = new Date(iso), hoje = new Date().toDateString() === d.toDateString()
  return hoje ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
}
const QUEM: Record<string, string> = { cliente: "Cliente", robo: "Cheguinho", equipe: "Equipe", loja: "Loja", sistema: "Resumo do robô" }
const PRONTAS = ["Oi! Já estou vendo o seu pedido com a loja, só um instante.", "O motoboy já está a caminho. Obrigado pela paciência!", "Sinto muito pelo ocorrido. Vamos resolver agora pra você."]

function Atendimento() {
  const sp = useSearchParams(), router = useRouter()
  const sel = sp.get("c")
  const [lista, setLista] = useState<Conv[]>([])
  const [alts, setAlts] = useState<Alt[]>([])
  const [erro, setErro] = useState("")
  const [det, setDet] = useState<{ conversa: any; mensagens: Msg[]; cliente: any; pedido: any } | null>(null)
  const [txt, setTxt] = useState("")
  const [filtro, setFiltro] = useState<"abertas" | "todas">("abertas")
  const fim = useRef<HTMLDivElement>(null)

  const carregarLista = useCallback(async () => {
    const r = await fetch("/api/admin/atendimento", { credentials: "include" })
    const j = await r.json().catch(() => null)
    if (!r.ok) { setErro(j?.error ?? "Não consegui carregar."); return }
    setErro(""); setLista(j.conversas); setAlts(j.alteracoes ?? [])
  }, [])
  const carregarConversa = useCallback(async () => {
    if (!sel) { setDet(null); return }
    const r = await fetch(`/api/admin/atendimento?c=${sel}`, { credentials: "include" })
    if (r.ok) { const j = await r.json(); setDet(d => (d && d.mensagens.length === j.mensagens.length && d.conversa.estado === j.conversa.estado ? d : j)) }
  }, [sel])

  useEffect(() => { carregarLista(); carregarConversa() }, [carregarLista, carregarConversa])
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === "visible") { carregarLista(); carregarConversa() } }, 5000); return () => clearInterval(t) }, [carregarLista, carregarConversa])
  useEffect(() => { fim.current?.scrollIntoView({ block: "end" }) }, [det?.mensagens.length])

  async function acao(a: "responder" | "encerrar" | "robo", texto?: string) {
    if (!sel) return
    await fetch("/api/admin/atendimento", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: a, c: sel, texto }) })
    setTxt(""); setDet(null); await carregarConversa(); carregarLista()
  }

  const vis = lista.filter(c => filtro === "todas" || c.estado !== "encerrada")
  const esperando = lista.filter(c => c.estado === "equipe").length

  return (
    <>
      <style>{`
        .at-wrap{display:grid;grid-template-columns:minmax(260px,360px) 1fr;gap:14px;align-items:start}
        .at-lista{display:flex;flex-direction:column;gap:6px;max-height:calc(100vh - 210px);overflow:auto}
        .at-item{display:block;text-align:left;width:100%;padding:11px 13px;border-radius:14px;background:#fff;border:1.5px solid transparent;box-shadow:var(--sombra)}
        .at-item.on{border-color:var(--pimenta,#D7261E)}
        .at-item .l1{display:flex;justify-content:space-between;gap:8px;font-weight:700;font-size:14px}
        .at-item .l2{font-size:12.5px;color:#6B665E;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .at-tag{display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px;color:#fff;margin-top:6px;margin-right:6px}
        .at-bolinha{background:#D7261E;color:#fff;border-radius:10px;font-size:11px;padding:1px 7px}
        .at-chat{background:#fff;border-radius:18px;box-shadow:var(--sombra);display:flex;flex-direction:column;height:calc(100vh - 210px);min-height:420px}
        .at-cab{padding:12px 16px;border-bottom:1px solid #EEE9E0;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
        .at-msgs{flex:1;overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:8px;background:#F6F3EE}
        .at-b{max-width:78%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.4;background:#fff;align-self:flex-start;white-space:pre-wrap}
        .at-b.equipe{align-self:flex-end;background:#D7261E;color:#fff}
        .at-b.robo{align-self:flex-end;background:#E8EEF9}
        .at-b.loja{background:#FFF7E0}
        .at-b.sistema{align-self:center;background:#FFF3C4;font-size:13px;max-width:92%}
        .at-b small{display:block;font-size:11px;opacity:.65;margin-bottom:2px;font-weight:700}
        .at-in{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #EEE9E0}
        .at-in textarea{flex:1;min-height:44px;max-height:120px;border:1.5px solid #E2DCD1;border-radius:12px;padding:10px 12px;font:inherit;font-size:15px;resize:vertical}
        .at-prontas{display:flex;gap:6px;flex-wrap:wrap;padding:8px 12px 0}
        .at-prontas button{font-size:12px;border:1px solid #E2DCD1;border-radius:12px;padding:4px 9px;background:#fff}
        @media(max-width:820px){.at-wrap{grid-template-columns:1fr}.at-wrap.com-sel .at-lista{display:none}.at-wrap:not(.com-sel) .at-chat{display:none}}
      `}</style>
      <div className="pg-cab" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Atendimento</h1>
        <p className="mut" style={{ margin: "4px 0 0" }}>{esperando ? `${esperando} conversa${esperando > 1 ? "s" : ""} esperando a equipe.` : "Ninguém esperando agora."} O robô responde o resto sozinho.</p>
      </div>
      {erro && <div className="cartao" style={{ padding: 14, marginBottom: 12, color: "#B3261E" }}>{erro}</div>}
      {alts.length > 0 && (
        <div className="cartao" style={{ padding: 12, marginBottom: 12, fontSize: 13.5 }}>
          <b>Esperando a loja responder:</b> {alts.map(a => a.descricao).join(" · ")}
        </div>
      )}
      <div className={`at-wrap${sel ? " com-sel" : ""}`}>
        <div>
          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            {(["abertas", "todas"] as const).map(f => <button key={f} className={filtro === f ? "btn btn-p" : "btn"} style={{ padding: "6px 12px", borderRadius: 12 }} onClick={() => setFiltro(f)}>{f === "abertas" ? "Abertas" : "Todas"}</button>)}
          </div>
          <div className="at-lista">
            {vis.length === 0 && <p className="mut">Nenhuma conversa.</p>}
            {vis.map(c => (
              <button key={c.id} className={`at-item${c.id === sel ? " on" : ""}`} onClick={() => router.push(`/chego-ctrl/atendimento?c=${c.id}`)}>
                <span className="l1"><span>{c.cliente}{c.pedido ? ` · #${c.pedido.codigo}` : ""}</span><span style={{ display: "flex", gap: 6, alignItems: "center" }}>{c.nao_lidas_equipe > 0 && <span className="at-bolinha">{c.nao_lidas_equipe}</span>}<small className="mut">{hora(c.atualizado_em)}</small></span></span>
                <span className="l2" style={{ display: "block" }}>{c.ultima ? `${QUEM[c.ultima.autor] ?? ""}: ${c.ultima.texto}` : "—"}</span>
                <span className="at-tag" style={{ background: ESTADO[c.estado][1] }}>{ESTADO[c.estado][0]}</span>
                {c.assunto && <span className="at-tag" style={{ background: "#6B665E" }}>{ASSUNTO[c.assunto] ?? c.assunto}</span>}
              </button>
            ))}
          </div>
        </div>
        <div className="at-chat">
          {!det ? <p className="mut" style={{ padding: 20 }}>{sel ? "Carregando…" : "Escolha uma conversa."}</p> : (
            <>
              <div className="at-cab">
                <button className="btn" style={{ padding: "4px 10px" }} onClick={() => router.push("/chego-ctrl/atendimento")}>←</button>
                <span style={{ flex: 1, minWidth: 160 }}>
                  <b>{det.cliente?.nome ?? "Cliente"}</b>
                  {det.pedido && <small className="mut" style={{ display: "block" }}>#{det.pedido.codigo} · {det.pedido.loja?.nome} · {det.pedido.status} · R$ {Number(det.pedido.total).toFixed(2).replace(".", ",")}{det.pedido.loja?.telefone ? ` · loja ${det.pedido.loja.telefone}` : ""}</small>}
                </span>
                {det.conversa.estado !== "robo" && <button className="btn" onClick={() => acao("robo")}>Devolver ao robô</button>}
                {det.conversa.estado !== "encerrada" && <button className="btn" onClick={() => acao("encerrar")}>Encerrar</button>}
              </div>
              <div className="at-msgs">
                {det.mensagens.map(m => (
                  <div key={m.id} className={`at-b ${m.autor}`}><small>{QUEM[m.autor] ?? m.autor} · {hora(m.criado_em)}</small>{m.texto}</div>
                ))}
                <div ref={fim} />
              </div>
              <div className="at-prontas">{PRONTAS.map(p => <button key={p} onClick={() => setTxt(p)}>{p.slice(0, 38)}…</button>)}</div>
              <div className="at-in">
                <textarea value={txt} onChange={e => setTxt(e.target.value)} placeholder="Responder ao cliente (o robô para de responder)" onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && txt.trim()) { e.preventDefault(); acao("responder", txt.trim()) } }} />
                <button className="btn btn-p" disabled={!txt.trim()} onClick={() => acao("responder", txt.trim())}>Enviar</button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}

export default function AtendimentoPage() {
  return <Suspense><Atendimento /></Suspense>
}
