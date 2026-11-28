"use client"

// Mudança pedida pelo cliente no chat de suporte (28/11/2026): acrescentar, tirar, trocar ou
// observação num pedido que ainda está na cozinha. Aparece por cima do painel da loja até ela
// aceitar ou recusar; o cliente recebe a resposta na hora, no chat.
import { useCallback, useEffect, useState } from "react"

type Alt = { id: string; tipo: string; descricao: string; valor: number; criado_em: string; pedido: { codigo: string; status: string; nome_cliente: string | null } | null }

export default function AlteracoesCliente() {
  const [alts, setAlts] = useState<Alt[]>([])
  const [ocupado, setOcupado] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const r = await fetch("/api/loja/alteracoes", { credentials: "include" }).catch(() => null)
    if (!r?.ok) return
    const j = await r.json().catch(() => null)
    setAlts(j?.alteracoes ?? [])
  }, [])
  useEffect(() => {
    carregar()
    const t = setInterval(() => { if (document.visibilityState === "visible") carregar() }, 15000)
    return () => clearInterval(t)
  }, [carregar])

  async function responder(id: string, aceitar: boolean) {
    setOcupado(id)
    await fetch("/api/loja/alteracoes", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, aceitar }) }).catch(() => null)
    setOcupado(null)
    carregar()
  }

  if (!alts.length) return null
  return (
    <div style={{ position: "fixed", left: 12, right: 12, bottom: "calc(env(safe-area-inset-bottom,0px) + 84px)", zIndex: 60, display: "flex", flexDirection: "column", gap: 8, maxWidth: 520, margin: "0 auto" }}>
      {alts.map(a => (
        <div key={a.id} style={{ background: "#fff", borderRadius: 16, boxShadow: "0 8px 28px rgba(0,0,0,.18)", padding: "14px 16px", border: "2px solid #E8A317" }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: "#B37400", textTransform: "uppercase", letterSpacing: ".03em" }}>Cliente pediu mudança · #{a.pedido?.codigo}</div>
          <div style={{ fontSize: 16, fontWeight: 700, margin: "4px 0 2px" }}>{a.descricao}</div>
          {a.pedido?.nome_cliente && <div style={{ fontSize: 13, color: "#6B665E" }}>{a.pedido.nome_cliente}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button disabled={ocupado === a.id} onClick={() => responder(a.id, true)} style={{ flex: 1, minHeight: 44, borderRadius: 12, background: "#1E8A4C", color: "#fff", fontWeight: 800, fontSize: 15 }}>Aceitar</button>
            <button disabled={ocupado === a.id} onClick={() => responder(a.id, false)} style={{ flex: 1, minHeight: 44, borderRadius: 12, background: "#F1ECE4", color: "#22201C", fontWeight: 800, fontSize: 15 }}>Não dá</button>
          </div>
        </div>
      ))}
    </div>
  )
}
