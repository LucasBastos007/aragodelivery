"use client"

// Lista dos pedidos avulsos com Editar e Excluir, e as janelas de confirmação (Lucas, 01/12/2026).
// O formulário de edição completa é o mesmo do cadastro (page.tsx). Aqui ficam: a lista, a confirmação da
// exclusão, a confirmação da taxa nova e a edição curta de quando o motoboy já saiu com o pedido.
import { useState } from "react"
import { REGRA_AVULSA, type FormAvulsa } from "@/lib/pedidoAvulso"

export type AvulsoLista = {
  id: string; codigo: string; status: string; criado_em: string; motoboy_id: string | null
  nome_cliente: string | null; telefone_cliente: string | null; endereco_entrega: string | null
  subtotal: number; taxa_entrega: number; total: number
  forma_pagamento: string | null; forma_pagamento_2: string | null; valor_pagamento_1: number | null; tipo_cartao_entrega: string | null; troco_para: number | null
  lat_entrega: number | null; lng_entrega: number | null
  itens: { produto_id: string; nome: string; preco: number; quantidade: number; observacao: string | null; adicionais: { id: string; nome: string; preco: number }[] | null }[]
  form: FormAvulsa
}

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const ETAPA: Record<string, [string, string, string]> = {
  pendente: ["Novo", "#d97706", "var(--pequi-claro)"], aceito: ["Aceito", "#d97706", "var(--pequi-claro)"],
  preparando: ["Em preparo", "#d97706", "var(--pequi-claro)"], pronto: ["Pronto, sem motoboy", "#2563eb", "#EFF6FF"],
  aguardando_aceite: ["Chamando motoboy", "#2563eb", "#EFF6FF"], indo_para_loja: ["Motoboy a caminho da loja", "#7c3aed", "#F5F3FF"],
  na_loja: ["Motoboy na loja", "#7c3aed", "#F5F3FF"], em_rota: ["Saiu para entrega", "#7c3aed", "#F5F3FF"], coletado: ["Saiu para entrega", "#7c3aed", "#F5F3FF"],
  entregue: ["Entregue", "var(--folha)", "var(--folha-claro)"], cancelado: ["Cancelado", "var(--pimenta)", "var(--pimenta-claro)"],
}

const Lapis = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" /><path d="m13.5 6.5 4 4" /></svg>
const Lixeira = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>

const botaoIcone = (cor: string, bg: string, off: boolean): React.CSSProperties => ({
  width: 44, height: 44, borderRadius: 12, border: `1.5px solid ${off ? "var(--linha)" : cor}`, background: off ? "var(--pedra)" : bg,
  color: off ? "var(--suave)" : cor, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: off ? "not-allowed" : "pointer", flexShrink: 0,
})

export function AvulsosRecentes({ pedidos, editandoId, onEditar, onExcluir }: { pedidos: AvulsoLista[]; editandoId: string | null; onEditar: (p: AvulsoLista) => void; onExcluir: (p: AvulsoLista) => void }) {
  const [verTodos, setVerTodos] = useState(false)
  const ativos = pedidos.filter(p => !["entregue", "cancelado"].includes(p.status))
  const lista = verTodos ? pedidos : ativos
  if (!pedidos.length) return null
  return (
    <section style={{ marginBottom: 20 }} aria-label="Pedidos avulsos">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginBottom: 10 }}>
        <h2 style={{ fontSize: 16, fontWeight: 900, color: "var(--grafite)", margin: 0 }}>{verTodos ? "Pedidos avulsos dos últimos 3 dias" : `Pedidos avulsos em andamento (${ativos.length})`}</h2>
        <button type="button" onClick={() => setVerTodos(v => !v)} style={{ background: "none", border: "none", color: "var(--pimenta)", fontWeight: 700, fontSize: 13, cursor: "pointer", padding: 6 }}>
          {verTodos ? "Só os em andamento" : "Ver também os concluídos"}
        </button>
      </div>
      {lista.length === 0 && <p style={{ fontSize: 13, color: "var(--suave)", background: "white", borderRadius: 12, padding: 14, border: "1.5px solid var(--pedra)" }}>Nenhum pedido avulso em andamento agora.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {lista.map(p => {
          const r = REGRA_AVULSA(p.status)
          const [rot, cor, bg] = ETAPA[p.status] ?? [p.status, "var(--suave)", "var(--pedra)"]
          const emEdicao = editandoId === p.id
          return (
            <div key={p.id} style={{ background: "white", borderRadius: 14, border: `1.5px solid ${emEdicao ? "var(--pimenta)" : "var(--pedra)"}`, boxShadow: "0 2px 8px rgba(0,0,0,0.04)", padding: "12px 12px 12px 16px", display: "flex", gap: 12, alignItems: "center" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 800, color: "var(--pimenta)" }}>#{p.codigo}</span>
                  <span style={{ padding: "3px 10px", borderRadius: 50, background: bg, color: cor, fontSize: 11, fontWeight: 700 }}>{rot}</span>
                  <span style={{ fontSize: 12, color: "var(--suave)" }}>{new Date(p.criado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                </div>
                <p style={{ fontSize: 14, fontWeight: 700, color: "var(--grafite)", margin: 0 }}>{p.nome_cliente} <span style={{ fontWeight: 800 }}>{brl(p.total)}</span></p>
                <p style={{ fontSize: 12, color: "var(--suave)", margin: "2px 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.itens.map(i => `${i.quantidade}x ${i.nome}`).join(", ")}</p>
                {emEdicao && <p style={{ fontSize: 12, color: "var(--pimenta)", fontWeight: 700, margin: "4px 0 0" }}>Editando no formulário abaixo</p>}
              </div>
              <button type="button" aria-label={`Editar pedido ${p.codigo}`} title={r.editar === "nao" ? r.motivo : "Editar pedido"} disabled={r.editar === "nao"} onClick={() => onEditar(p)} style={botaoIcone("var(--grafite)", "white", r.editar === "nao")}><Lapis /></button>
              <button type="button" aria-label={`Excluir pedido ${p.codigo}`} title={r.excluir ? "Excluir pedido" : r.motivoExcluir} disabled={!r.excluir} onClick={() => onExcluir(p)} style={botaoIcone("var(--pimenta)", "var(--pimenta-claro)", !r.excluir)}><Lixeira /></button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

const caixa: React.CSSProperties = { background: "white", borderRadius: 18, width: "min(440px, 100%)", maxHeight: "90vh", overflow: "auto", padding: 22, boxShadow: "0 20px 50px rgba(0,0,0,.25)" }
const btn = (primario: boolean, perigo = false): React.CSSProperties => ({ flex: 1, minHeight: 48, borderRadius: 12, border: primario ? "none" : "1.5px solid var(--linha)", background: primario ? (perigo ? "var(--pimenta)" : "var(--grafite)") : "white", color: primario ? "white" : "var(--grafite)", fontWeight: 800, fontSize: 14, cursor: "pointer" })
const campo: React.CSSProperties = { width: "100%", padding: "11px 14px", borderRadius: 10, border: "1.5px solid var(--linha)", fontSize: 16, color: "var(--grafite)", background: "white", outline: "none", boxSizing: "border-box" }
const rotulo: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: "var(--texto)", margin: "12px 0 5px" }

export function JanelaAvulso({ tipo, pedido, taxaAtual, taxaNova, totalNovo, ocupado, onFechar, onConfirmarExclusao, onConfirmarTaxa, onSalvarParcial }: {
  tipo: "excluir" | "parcial" | "taxa"; pedido?: AvulsoLista; taxaAtual?: number; taxaNova?: number; totalNovo?: number; ocupado: boolean
  onFechar: () => void; onConfirmarExclusao: () => void; onConfirmarTaxa: () => void; onSalvarParcial: (d: { cliente_nome: string; cliente_tel: string; referencia: string; observacao: string }) => void
}) {
  const [nome, setNome] = useState(pedido?.nome_cliente ?? "")
  const [tel, setTel] = useState(pedido?.telefone_cliente ?? "")
  const [ref, setRef] = useState(pedido?.form.referencia ?? "")
  const [obs, setObs] = useState(pedido?.form.observacao ?? "")
  const regra = pedido ? REGRA_AVULSA(pedido.status) : null
  return (
    <div onClick={onFechar} style={{ position: "fixed", inset: 0, zIndex: 200, background: "rgba(34,32,28,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div role="dialog" aria-modal="true" onClick={e => e.stopPropagation()} style={caixa}>
        {tipo === "excluir" && pedido && <>
          <h2 style={{ fontSize: 18, fontWeight: 900, color: "var(--grafite)", margin: "0 0 8px" }}>Tem certeza de que deseja excluir este pedido de entrega avulsa?</h2>
          <p style={{ fontSize: 14, color: "var(--texto)", lineHeight: 1.5, margin: 0 }}>Pedido #{pedido.codigo}, {pedido.nome_cliente}, {brl(pedido.total)}.</p>
          {pedido.motoboy_id
            ? <p style={{ fontSize: 13, color: "var(--pimenta-esc, #B01D16)", lineHeight: 1.5, margin: "8px 0 0" }}>Um motoboy já aceitou esta entrega. Ele recebe o aviso de que o pedido foi cancelado.</p>
            : regra?.aviso ? <p style={{ fontSize: 13, color: "var(--suave)", lineHeight: 1.5, margin: "8px 0 0" }}>{regra.aviso}</p> : null}
          <p style={{ fontSize: 12, color: "var(--suave)", lineHeight: 1.5, margin: "8px 0 0" }}>O pedido sai da sua lista, mas o registro fica guardado no histórico.</p>
          <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
            <button type="button" style={btn(false)} onClick={onFechar} disabled={ocupado}>Voltar</button>
            <button type="button" style={btn(true, true)} onClick={onConfirmarExclusao} disabled={ocupado}>{ocupado ? "Excluindo…" : "Confirmar exclusão"}</button>
          </div>
        </>}

        {tipo === "taxa" && <>
          <h2 style={{ fontSize: 18, fontWeight: 900, color: "var(--grafite)", margin: "0 0 8px" }}>A taxa de entrega mudou</h2>
          <p style={{ fontSize: 14, color: "var(--texto)", lineHeight: 1.5, margin: 0 }}>Com o novo endereço, a entrega passa de {brl(taxaAtual ?? 0)} para <b>{brl(taxaNova ?? 0)}</b>.{totalNovo != null ? <> O total do cliente fica <b>{brl(totalNovo)}</b>.</> : null}</p>
          <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
            <button type="button" style={btn(false)} onClick={onFechar} disabled={ocupado}>Voltar</button>
            <button type="button" style={btn(true)} onClick={onConfirmarTaxa} disabled={ocupado}>{ocupado ? "Salvando…" : "Salvar com a taxa nova"}</button>
          </div>
        </>}

        {tipo === "parcial" && pedido && <>
          <h2 style={{ fontSize: 18, fontWeight: 900, color: "var(--grafite)", margin: "0 0 8px" }}>Editar pedido #{pedido.codigo}</h2>
          <p style={{ fontSize: 13, color: "var(--suave)", lineHeight: 1.5, margin: 0 }}>{regra?.aviso}</p>
          <p style={rotulo}>Nome do cliente</p>
          <input style={campo} value={nome} onChange={e => setNome(e.target.value)} />
          <p style={rotulo}>WhatsApp do cliente</p>
          <input style={campo} inputMode="tel" value={tel} onChange={e => {
            const d = e.target.value.replace(/\D/g, "").slice(0, 11)
            setTel(d.length <= 2 ? d : d.length <= 6 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : d.length <= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`)
          }} />
          <p style={rotulo}>Ponto de referência</p>
          <input style={campo} value={ref} onChange={e => setRef(e.target.value)} />
          <p style={rotulo}>Observação</p>
          <textarea style={{ ...campo, height: 80, resize: "none" }} value={obs} onChange={e => setObs(e.target.value)} />
          <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
            <button type="button" style={btn(false)} onClick={onFechar} disabled={ocupado}>Voltar</button>
            <button type="button" style={btn(true)} disabled={ocupado} onClick={() => onSalvarParcial({ cliente_nome: nome, cliente_tel: tel, referencia: ref, observacao: obs })}>{ocupado ? "Salvando…" : "Salvar alterações"}</button>
          </div>
        </>}
      </div>
    </div>
  )
}
