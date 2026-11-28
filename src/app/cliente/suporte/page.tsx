"use client"

// Chat de suporte dentro do app (pedido do Lucas, 28/11/2026). Antes cada assunto abria o
// WhatsApp; agora o cliente conversa aqui com o robô (Cheguinho) e, quando precisa, com a equipe,
// que responde pelo admin (Atendimento). Regras e textos do robô: src/lib/suporteRobo.ts.
// Se o chat ainda não estiver no ar (tabelas não criadas) ou o cliente não estiver logado, volta
// pro WhatsApp como antes, pra nunca deixar ninguém sem atendimento.
import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useClienteAuth } from "@/lib/auth-cliente"
import { supabase } from "@/lib/supabase"
import { brl } from "@/lib/precoExibicao"
import { STATUS_LABEL } from "@/lib/pedidoLabels"

const SUPORTE_WHATS = "5562985845621"
type Botao = { id: string; texto: string; link?: string }
type Msg = { id: number; autor: "cliente" | "robo" | "equipe" | "loja"; texto: string; botoes: Botao[] | null; criado_em: string }
type Ped = { codigo: string; total: number; status: string; loja: { nome: string } | null }

async function jwt() {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}
async function api(method: "GET" | "POST", qs: string, body?: unknown) {
  const t = await jwt()
  if (!t) return { status: 401, j: null as any }
  const r = await fetch(`/api/suporte${qs}`, { method, credentials: "include", headers: { Authorization: `Bearer ${t}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, j: await r.json().catch(() => null) }
}
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })

function Suporte() {
  const router = useRouter()
  const sp = useSearchParams()
  const codigo = sp.get("pedido")
  const { user, perfil } = useClienteAuth()
  const [pedido, setPedido] = useState<Ped | null>(null)
  const [conversa, setConversa] = useState<{ id: string; estado: string } | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [texto, setTexto] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [semChat, setSemChat] = useState(false)
  const fim = useRef<HTMLDivElement>(null)
  const qs = codigo ? `?pedido=${encodeURIComponent(codigo)}` : ""

  const carregar = useCallback(async () => {
    const { status, j } = await api("GET", qs)
    if (status === 401 || status === 503 || !j) { setSemChat(true); return }
    setSemChat(false)
    if (j.pedido) setPedido(j.pedido)
    setConversa(j.conversa)
    setMsgs(m => (m.length === j.mensagens.length && m[m.length - 1]?.id === j.mensagens[j.mensagens.length - 1]?.id ? m : j.mensagens))
  }, [qs])

  useEffect(() => { if (user) carregar() }, [user, carregar])
  // Resposta da equipe/loja chega sozinha: confere a cada 4 s com a tela aberta
  useEffect(() => {
    if (!user) return
    const t = setInterval(() => { if (document.visibilityState === "visible") carregar() }, 4000)
    return () => clearInterval(t)
  }, [user, carregar])
  useEffect(() => { fim.current?.scrollIntoView({ behavior: "smooth", block: "end" }) }, [msgs.length])

  // Sem login ou chat fora do ar: mesmo comportamento de antes (WhatsApp)
  useEffect(() => {
    if (!semChat || pedido) return
    const q = supabase.from("pedidos").select("codigo, total, status, loja:lojas(nome)")
    const pr = codigo ? q.eq("codigo", codigo).maybeSingle() : user ? q.eq("cliente_id", user.id).order("criado_em", { ascending: false }).limit(1).maybeSingle() : null
    pr?.then(({ data }) => setPedido(data as any))
  }, [semChat, codigo, user, pedido])
  const nome = (perfil?.nome ?? "").trim().split(/\s+/)[0]
  function whats(msg: string) {
    const t = pedido ? `Pedido #${pedido.codigo}: ${msg}` : msg
    window.open(`https://wa.me/${SUPORTE_WHATS}?text=${encodeURIComponent(t)}`, "_blank")
  }

  async function enviar(acao: "botao" | "texto", valor: string) {
    if (enviando) return
    if (semChat || !user) { whats(acao === "texto" ? valor : (msgs.flatMap(m => m.botoes ?? []).find(b => b.id === valor)?.texto ?? valor)); return }
    setEnviando(true)
    try {
      let conv = conversa
      if (!conv) {
        const r = await api("POST", "", { acao: "iniciar", pedido: codigo })
        if (r.status !== 200) { setSemChat(true); return }
        conv = r.j.conversa
      }
      // mostra na hora o que a pessoa escreveu
      setMsgs(m => [...m, { id: Date.now(), autor: "cliente", texto: acao === "texto" ? valor : (m.flatMap(x => x.botoes ?? []).find(b => b.id === valor)?.texto ?? valor), botoes: null, criado_em: new Date().toISOString() }])
      const r = await api("POST", "", { acao, conversa_id: conv!.id, valor })
      if (r.status === 200 && r.j) { setConversa(r.j.conversa); setMsgs(r.j.mensagens) }
      else await carregar()
    } finally { setEnviando(false) }
  }

  async function iniciar(valor: string) {
    if (semChat || !user) { whats(valor); return }
    if (enviando) return
    setEnviando(true)
    try {
      const r = await api("POST", "", { acao: "iniciar", pedido: codigo })
      if (r.status !== 200 || !r.j) { setSemChat(true); whats(valor); return }
      setConversa(r.j.conversa)
      setMsgs(r.j.mensagens)
      const r2 = await api("POST", "", { acao: "botao", conversa_id: r.j.conversa.id, valor })
      if (r2.status === 200 && r2.j) setMsgs(r2.j.mensagens)
    } finally { setEnviando(false) }
  }

  // botões só na última mensagem (resposta antiga não vale mais)
  const ultimoComBotao = msgs.length && msgs[msgs.length - 1].botoes?.length ? msgs[msgs.length - 1].id : null
  const ASSUNTOS_INICIAIS = [
    { id: "a:atraso", texto: "Meu pedido está atrasado" }, { id: "a:mudar", texto: "Quero mudar ou acrescentar algo" },
    { id: "a:errado", texto: "Veio item errado ou faltando" }, { id: "a:pagamento", texto: "Problema com o pagamento" },
    { id: "a:cancelar", texto: "Quero cancelar o pedido" }, { id: "a:outro", texto: "Outro assunto" },
  ]
  const naEquipe = conversa?.estado === "equipe"

  function mandarTexto() {
    const t = texto.trim(); if (!t) return
    setTexto("")
    if (!conversa && !semChat && user) {
      // primeira mensagem já digitada: abre a conversa e manda o texto
      ;(async () => {
        setEnviando(true)
        try {
          const r = await api("POST", "", { acao: "iniciar", pedido: codigo })
          if (r.status !== 200 || !r.j) { setSemChat(true); whats(t); return }
          setConversa(r.j.conversa)
          const r2 = await api("POST", "", { acao: "texto", conversa_id: r.j.conversa.id, valor: t })
          if (r2.status === 200 && r2.j) setMsgs(r2.j.mensagens)
        } finally { setEnviando(false) }
      })()
      return
    }
    enviar("texto", t)
  }

  return (
    <div className="cn suporte-tela">
      <style>{`
        .cn .chat-av.cheguinho{background:var(--pequi);overflow:hidden;padding:0}
        .cn .chat-av.cheguinho img{width:100%;height:100%;object-fit:cover}
        .cn .bal .quem{display:block;font-size:11.5px;font-weight:700;color:var(--suave);margin-bottom:2px}
        .cn .bal .hr{display:block;font-size:10.5px;opacity:.6;margin-top:4px;text-align:right}
        .cn .bal.eu .hr{color:#fff}
        .cn .bal.loja{background:#FFF7E0}
        .cn .sup-assuntos a{border:1.5px solid var(--pimenta);color:#fff;background:var(--pimenta);border-radius:20px;padding:10px 16px;font-weight:700;font-size:14px;text-decoration:none}
        .cn .sup-assuntos button[disabled]{opacity:.5}
        .cn .sup-aviso{align-self:center;font-size:12.5px;color:var(--suave);background:var(--branco);border-radius:12px;padding:6px 12px}
      `}</style>
      <div className="topo branco">
        <div className="linha-topo">
          <button className="voltar" onClick={() => (window.history.length > 1 ? router.back() : router.push("/cliente/meu-perfil"))} aria-label="Voltar"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg></button>
          <span className="chat-av cheguinho"><img src="/mascote/rosto.png" alt="Cheguinho" /></span>
          <span style={{ flex: 1, minWidth: 0 }}><b className="h3" style={{ display: "block" }}>Suporte Chegô</b><small className="mut">{semChat ? "Atendimento pelo WhatsApp" : naEquipe ? "Nossa equipe está com você" : "Cheguinho responde na hora"}</small></span>
        </div>
      </div>
      <div className="chat" style={{ flex: 1 }}>
        {pedido && (
          <div className="cartao sup-ped">
            <span className="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z" /><path d="M9 8h6M9 12h6" /></svg></span>
            <span style={{ flex: 1, minWidth: 0 }}><b>Pedido #{pedido.codigo}</b><small className="mut">{[pedido.loja?.nome, brl(Number(pedido.total)), STATUS_LABEL[pedido.status as keyof typeof STATUS_LABEL] ?? pedido.status].filter(Boolean).join(" · ")}</small></span>
          </div>
        )}

        {msgs.length === 0 ? (
          <>
            <div className="bal ele">Oi{nome ? `, ${nome}` : ""}! Aqui é o Cheguinho, do suporte do Chegô. Sobre o que você quer falar?</div>
            <div className="sup-assuntos">
              {ASSUNTOS_INICIAIS.map(a => <button key={a.id} disabled={enviando} onClick={() => iniciar(a.id)}>{a.texto}</button>)}
            </div>
          </>
        ) : msgs.map(m => (
          <div key={m.id} style={{ display: "contents" }}>
            <div className={`bal ${m.autor === "cliente" ? "eu" : m.autor === "loja" ? "ele loja" : "ele"}`}>
              {m.autor === "equipe" && <span className="quem">Equipe Chegô</span>}
              {m.autor === "loja" && <span className="quem">{pedido?.loja?.nome ?? "Loja"}</span>}
              {m.texto}
              <span className="hr">{hora(m.criado_em)}</span>
            </div>
            {m.botoes?.length && m.id === ultimoComBotao && !naEquipe ? (
              <div className="sup-assuntos">
                {m.botoes.map(b => b.link
                  ? <a key={b.id} href={b.link}>{b.texto}</a>
                  : <button key={b.id} disabled={enviando} onClick={() => enviar("botao", b.id)}>{b.texto}</button>)}
              </div>
            ) : null}
          </div>
        ))}
        {naEquipe && <div className="sup-aviso">Nossa equipe vai te responder aqui</div>}
        {msgs.length > 0 && conversa?.estado === "encerrada" && (
          <div className="sup-assuntos">
            {ASSUNTOS_INICIAIS.map(a => <button key={a.id} disabled={enviando} onClick={() => enviar("botao", a.id)}>{a.texto}</button>)}
          </div>
        )}
        <div ref={fim} />
      </div>
      <div className="chat-in">
        <input value={texto} onChange={e => setTexto(e.target.value)} onKeyDown={e => { if (e.key === "Enter") mandarTexto() }} placeholder="Escreva uma mensagem" />
        <button onClick={mandarTexto} disabled={!texto.trim() || enviando} aria-label="Enviar"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M4 12 20 4l-4 16-4-7z" /></svg></button>
      </div>
    </div>
  )
}

export default function SuportePage() {
  return <Suspense><Suporte /></Suspense>
}
