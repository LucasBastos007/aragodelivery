"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { supabase } from "@/lib/supabase"
import { PEDIDO_PUB } from "@/lib/colunasPublicas"
import { useAuth } from "@/lib/auth"
import type { Pedido, StatusPedido, ItemPedido } from "@/types"
import { statusOperacional, type StatusOperacional } from "@/lib/statusPedido"
import { diaEMinutosAgoraBrt, hojeYmdBrt, limitesDoDiaBrt } from "@/lib/periodoBrt"
import { STATUS_LABEL } from "@/lib/pedidoLabels"
import { partesPagamento, rotuloPagamento, temForma, valorDaForma, ehDividido, ONLINE } from "@/lib/pagamentoDividido"
import { imprimirPedido, imprimirComProtecao as imprimirComProtecaoShared } from "@/lib/impressao"
import { BotaoImprimir } from "@/components/BotaoImprimir"
import { ClienteInfo } from "@/components/ClienteInfo"
import { tocaSomPedido } from "@/lib/somPedido"
import { TimelinePedido as Timeline } from "@/components/TimelinePedido"
import { ler } from "@/lib/ler"
import { comPii } from "@/lib/piiPedidos"

type DiaSemana = "dom" | "seg" | "ter" | "qua" | "qui" | "sex" | "sab"
type DiaConfig = { aberto: boolean; inicio: string; fim: string }
type Horarios = { tipo: "sempre_aberto" | "por_horario"; dias: Record<DiaSemana, DiaConfig> }

// Valor que é da loja = produtos (subtotal). A taxa de entrega é do motoboy e não entra
// no valor da loja (relato dos lojistas, 19/10/2026: "motoboy é motoboy, lojista é lojista").
// O total (o que o cliente paga) só aparece no detalhe, porque na retirada/maquininha a loja cobra.
// Opções escolhidas pelo cliente (sabor, ponto, adicionais) e observação do item. Antes o painel só
// mostrava o nome do produto e a loja só via o sabor na comanda impressa (achado 19/10/2026).
function OpcoesItem({ item, tam = 12 }: { item: any; tam?: number }) {
  const ops = (item?.adicionais ?? []).map((a: any) => a?.nome).filter(Boolean)
  const obs = (item?.observacao ?? "").trim()
  if (!ops.length && !obs) return null
  return (
    <span style={{ display: "block", fontSize: tam, fontWeight: 600, color: "var(--suave)", marginTop: 1, lineHeight: 1.35 }}>
      {ops.length > 0 && <>{ops.join(", ")}</>}
      {obs && <span style={{ display: "block", color: "#B45309" }}>Obs.: {obs}</span>}
    </span>
  )
}
// Preço do item na tela da loja: produto com preço base 0 (ex.: pizza meio a meio, sabor obrigatório)
// não mostra "R$ 0,00" — o valor de verdade está no total do pedido.
const precoItemTela = (item: any) => Number(item?.preco) > 0 ? `R$ ${Number((Number(item.preco) * Number(item.quantidade))).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""

const valorLoja = (p: any) => Number(p?.subtotal ?? p?.total ?? 0)
// Entrega + corrida dinâmica (chuva): as duas ficam com o motoboy, nada muda pra loja
const entregaPedido = (p: any) => Number(p?.taxa_entrega ?? 0) + Number(p?.taxa_dinamica ?? 0)

function deveEstarAberto(horarios: Horarios | null): boolean | null {
  if (!horarios) return null
  if (horarios.tipo === "sempre_aberto") return true
  const diasSemana: DiaSemana[] = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"]
  const { diaSemana, minutos } = diaEMinutosAgoraBrt()
  const diaAtual = diasSemana[diaSemana]
  const config = horarios.dias?.[diaAtual]
  if (!config || !config.aberto) return false
  const [hIni, mIni] = config.inicio.split(":").map(Number)
  const [hFim, mFim] = config.fim.split(":").map(Number)
  return minutos >= hIni * 60 + mIni && minutos < hFim * 60 + mFim
}

const PROXIMO_STATUS: Partial<Record<StatusPedido, StatusPedido>> = {
  pendente:   "aceito",
  aceito:     "preparando",
  preparando: "pronto",
}
const PROXIMO_LABEL: Partial<Record<StatusPedido, string>> = {
  pendente:   "✓ Aceitar pedido",
  aceito:     "Iniciar preparo",
  preparando: "Marcar como pronto",
}
const PAGAMENTO_ICON: Record<string, string> = {
  pix: "PIX", cartao: "Cartão", dinheiro: "Dinheiro", maquininha: "Maquininha", pix_loja: "Pix (pago à loja)",
}

// Retirada com pagamento na loja (Amanda, 07/12/2026): o painel não deixava claro que a loja tem
// que receber do cliente. Mostra em destaque quanto cobrar e em qual forma, no cartão e no detalhe.
function ReceberNaLoja({ p }: { p: any }) {
  if (!(p?.endereco_entrega ?? "").includes("Retirada")) return null
  const partes = partesPagamento(p).filter(x => !ONLINE.includes(x.forma))
  const valor = partes.reduce((s, x) => s + Number(x.valor || 0), 0)
  if (!partes.length || valor <= 0) return null
  const nomes = partes.map(x => PAGAMENTO_ICON[x.forma] ?? x.forma).join(" + ")
  const troco = temForma(p, "dinheiro") && p.troco_para ? `Troco para R$ ${Number(p.troco_para).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : temForma(p, "dinheiro") ? "Sem troco" : ""
  return (
    <div style={{ margin: "0 0 12px", padding: "10px 12px", borderRadius: 12, background: "#fff4d6", border: "2px solid #f2a93b", color: "#5a3b00" }}>
      <p style={{ fontSize: 12, fontWeight: 800, textTransform: "uppercase", letterSpacing: ".03em" }}>Receber do cliente na retirada</p>
      <p style={{ fontSize: 22, fontWeight: 900, marginTop: 2 }}>R$ {valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
      <p style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>{nomes}{troco ? `, ${troco.toLowerCase()}` : ""}</p>
    </div>
  )
}

// ── Componentes fora do componente principal (module scope) ──────────────────────
// Precisam ficar fora: definir um componente DENTRO de outro faz ele ser recriado a
// cada render do pai (identidade nova toda vez), o que remonta o subtree inteiro
// sempre que LojaDashboard re-renderiza — e isso acontece a cada 15s (polling de
// load()). Tudo que antes vinha por closure agora entra explícito via props.


// Handlers que Ações/Cards precisam mas não fazem parte dos dados do próprio pedido —
// agrupados num objeto só pra não ficar passando 8 props soltas em cada componente.
interface AcoesCtx {
  atualizando: string | null
  larguraPapel: "80mm" | "58mm"
  impressos: Record<string, string>
  onAvancar: (id: string, statusAtual: StatusPedido) => void
  onCancelar: (id: string) => void
  onChamarMotoboy: (id: string) => void
  onConfirmarRetirada: (id: string) => void
  onTrack: (p: Pedido) => void
  onImprimir: (p: Pedido) => void
  onToggleLargura: () => void
}

// Ações do pedido "novo" (pendente) — reaproveitada pelo card e pelo drawer de
// detalhe, pra nunca duplicar a lógica de avançar/cancelar em dois lugares.
function AcoesNovo({ p, ctx }: { p: Pedido; ctx: AcoesCtx }) {
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <button onClick={() => ctx.onAvancar(p.id, p.status)} disabled={!!ctx.atualizando}
        className="btn-primary" style={{ flex: 1, justifyContent: "center" }}>
        {ctx.atualizando === p.id ? "..." : PROXIMO_LABEL[p.status]}
      </button>
      <BotaoImprimir pedido={p} larguraPapel={ctx.larguraPapel} ultimaImpressao={ctx.impressos[p.id]} onImprimir={ctx.onImprimir} onToggleLargura={ctx.onToggleLargura} />
      <button onClick={() => ctx.onCancelar(p.id)} disabled={!!ctx.atualizando}
        className="btn-ghost" style={{ color: "var(--pimenta)", borderColor: "rgba(239,68,68,0.3)", padding: "11px 16px" }}>
        ✕
      </button>
    </div>
  )
}

// Ações do pedido em andamento (aceito/preparando/pronto/aguardando_aceite/em rota) —
// idem: única fonte, usada pelo card e pelo drawer.
// `compact`: usado só pelo card do board de Pedidos (CardAndamento) — mesmos botões e
// mesma lógica, só padding/fonte menores pra caber mais informação num card menor. O
// drawer de detalhe (mais espaço disponível) continua chamando sem essa prop.
function AcoesEmAndamento({ p, ctx, compact }: { p: Pedido; ctx: AcoesCtx; compact?: boolean }) {
  const isRetirada = p.endereco_entrega?.includes("Retirada") ?? false
  const labelAvanco = isRetirada && p.status === "preparando" ? "Pronto p/ Retirada" : PROXIMO_LABEL[p.status]
  const mostraAvanco = PROXIMO_STATUS[p.status] && !(isRetirada && p.status === "pronto")
  const waLink = p.telefone_cliente
    ? `https://wa.me/55${p.telefone_cliente.replace(/\D/g,"")}?text=${encodeURIComponent(`Olá! Seu pedido #${p.codigo} está pronto para retirada 🛍️ Pode vir buscar na loja!`)}`
    : null
  return (
    <div style={{ display: "flex", gap: compact ? 6 : 8, flexWrap: "wrap" }}>
      {mostraAvanco && (
        // Empilha 100% de largura quando compact — lado a lado (flex:1) o texto do botão
        // espremia em 2-3 linhas feias em colunas mais estreitas (bug real reportado,
        // 2026-09-27: "Marcar / como / pronto" quebrado em 3 linhas).
        <button onClick={() => ctx.onAvancar(p.id, p.status)} disabled={!!ctx.atualizando}
          className="btn-ghost" style={{ flex: compact ? "1 1 100%" : 1, justifyContent: "center", fontSize: compact ? 11.5 : 12, padding: compact ? "8px 10px" : undefined, whiteSpace: "nowrap" }}>
          {ctx.atualizando === p.id ? "..." : labelAvanco}
        </button>
      )}

      {(p.status === "pronto" || p.status === "preparando" || p.status === "aceito") && !p.motoboy_id && !isRetirada && (
        <button onClick={() => ctx.onChamarMotoboy(p.id)} disabled={!!ctx.atualizando}
          className="btn-primary" style={{ flex: compact ? "1 1 100%" : 1, justifyContent: "center", fontSize: compact ? 12 : 13, padding: compact ? "8px 10px" : undefined, display: "flex", alignItems: "center", gap: compact ? 5 : 7, whiteSpace: "nowrap" }}>
          {ctx.atualizando === p.id ? "Chamando..." : (
            <>
              <svg width={compact ? 12 : 14} height={compact ? 12 : 14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 17H3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v9a2 2 0 0 1-2 2h-3"/>
                <circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>
              </svg>
              Chamar motoboy
            </>
          )}
        </button>
      )}

      {isRetirada && p.status === "pronto" && (
        <>
          {waLink && (
            <a href={waLink} target="_blank" rel="noreferrer"
              style={{ display: "flex", alignItems: "center", gap: 6, padding: compact ? "8px 11px" : "11px 14px", borderRadius: 12, background: "#25D366", color: "#fff", fontWeight: 700, fontSize: compact ? 11 : 12, textDecoration: "none", flexShrink: 0 }}>
              <svg width={compact ? 14 : 16} height={compact ? 14 : 16} viewBox="0 0 24 24" fill="currentColor">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
              Avisar cliente
            </a>
          )}
          <button onClick={() => ctx.onConfirmarRetirada(p.id)} disabled={!!ctx.atualizando}
            className="btn-primary" style={{ flex: 1, justifyContent: "center", fontSize: compact ? 11 : 12, padding: compact ? "8px 10px" : undefined }}>
            {ctx.atualizando === p.id ? "..." : "✓ Confirmar Retirada"}
          </button>
        </>
      )}

      {p.status === "aguardando_aceite" && (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: compact ? 6 : 8 }}>
          <div style={{ padding: compact ? "8px 10px" : "12px 16px", borderRadius: 12, background: "rgba(234,179,8,0.08)", border: "1px solid rgba(234,179,8,0.25)", display: "flex", alignItems: "center", gap: compact ? 8 : 12 }}>
            <div style={{ position: "relative", width: compact ? 28 : 36, height: compact ? 28 : 36, flexShrink: 0 }}>
              <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: "rgba(234,179,8,0.25)", animation: "pulse 1.2s ease-out infinite" }} />
              <div style={{ position: "absolute", inset: 4, borderRadius: "50%", background: "rgba(234,179,8,0.4)", animation: "pulse 1.2s ease-out infinite", animationDelay: "0.3s" }} />
              <div style={{ position: "absolute", inset: 8, borderRadius: "50%", background: "#eab308" }} />
              <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: compact ? 13 : 16 }}>🛵</span>
            </div>
            <div style={{ minWidth: 0 }}>
              <p style={{ color: "#ca8a04", fontSize: compact ? 12 : 13, fontWeight: 800 }}>Buscando motoboy...</p>
              {!compact && <p style={{ color: "#a16207", fontSize: 11, marginTop: 2 }}>Aguardando um entregador aceitar</p>}
            </div>
          </div>
          <button onClick={() => ctx.onChamarMotoboy(p.id)} disabled={!!ctx.atualizando} style={{
            padding: compact ? "7px 10px" : "9px 12px", borderRadius: 10, border: "1px solid rgba(234,179,8,0.4)",
            background: "transparent", color: "#ca8a04", fontWeight: 700, fontSize: compact ? 11 : 12,
            cursor: ctx.atualizando ? "not-allowed" : "pointer",
          }}>
            {ctx.atualizando === p.id ? "Chamando..." : "🔄 Chamar novamente"}
          </button>
        </div>
      )}

      {(p.status === "indo_para_loja" || p.status === "na_loja" || p.status === "em_rota") && (
        <button onClick={() => ctx.onTrack(p)} style={{
          flex: 1, padding: compact ? "8px 10px" : "10px 14px", borderRadius: 12, border: "1.5px solid rgba(215,38,30,0.4)",
          background: "rgba(215,38,30,0.08)", cursor: "pointer", display: "flex", alignItems: "center", gap: compact ? 6 : 8,
        }}>
          <span style={{ fontSize: compact ? 15 : 18 }}>📍</span>
          <div style={{ textAlign: "left", minWidth: 0 }}>
            <p style={{ color: "var(--pimenta-esc)", fontSize: compact ? 12 : 13, fontWeight: 800 }}>
              {p.status === "indo_para_loja" ? "Motoboy a caminho" : p.status === "na_loja" ? "Motoboy na loja" : "Em rota de entrega"}
            </p>
            {p.motoboy?.nome
              ? <p style={{ color: "#9a3412", fontSize: 11, marginTop: 1 }}>🛵 {p.motoboy.nome}{p.motoboy.telefone ? ` · ${p.motoboy.telefone}` : ""}</p>
              : <p style={{ color: "#9a3412", fontSize: 11, marginTop: 1 }}>Toque para ver no mapa</p>
            }
          </div>
          <div style={{ marginLeft: "auto", width: 8, height: 8, borderRadius: "50%", background: "var(--folha)", boxShadow: "0 0 6px var(--folha)", flexShrink: 0 }} />
        </button>
      )}

      <BotaoImprimir pedido={p} larguraPapel={ctx.larguraPapel} ultimaImpressao={ctx.impressos[p.id]} onImprimir={ctx.onImprimir} onToggleLargura={ctx.onToggleLargura} />
    </div>
  )
}

// Card da coluna "Novos pedidos" — clicar no corpo do card abre o drawer de detalhe;
// clicar nos botões de ação (dentro do wrapper com stopPropagation) não abre.
function CardNovo({ p, contadorClientes, onAbrirDetalhe, ctx }: {
  p: Pedido; contadorClientes: Record<string, number>; onAbrirDetalhe: (p: Pedido) => void; ctx: AcoesCtx
}) {
  return (
    <div className="card card-kanban" style={{ padding: "18px 16px", border: "1px solid rgba(215,38,30,0.5)", background: "rgba(215,38,30,0.05)", animation: "pulse 2s infinite", cursor: "pointer" }}
      onClick={() => onAbrirDetalhe(p)}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 12, gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <span className="badge badge-orange" style={{ fontSize: 11 }}>NOVO PEDIDO</span>
          <p style={{ fontSize: 12, color: "var(--suave)", marginTop: 4 }}>
            #{p.codigo} · {new Date(p.criado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}><p style={{ fontSize: 20, fontWeight: 900, color: "var(--grafite)", whiteSpace: "nowrap" }}>R$ {Number(valorLoja(p)).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p><p style={{ fontSize: 11, color: "var(--suave)", whiteSpace: "nowrap" }}>em produtos</p></div>
      </div>

      {p.itens && p.itens.length > 0 && (
        <div style={{ marginBottom: 12, display: "flex", flexDirection: "column", gap: 4 }}>
          {p.itens.map((item: any) => (
            <div key={item.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 15 }}>
              <span style={{ color: "var(--grafite)", fontWeight: 800 }}>{item.quantidade}x {item.nome}<OpcoesItem item={item} tam={13} /></span>
              <span style={{ color: "var(--texto)", fontWeight: 700, whiteSpace: "nowrap" }}>{precoItemTela(item)}</span>
            </div>
          ))}
        </div>
      )}

      <ReceberNaLoja p={p} />
      <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--suave)" }}>
        <span style={{ fontWeight: 600 }}>{ehDividido(p) ? `💳 2 formas: ${rotuloPagamento(p)}` : PAGAMENTO_ICON[p.forma_pagamento] ?? p.forma_pagamento}</span>
        {temForma(p, "dinheiro") && (
          <span style={{ fontWeight: 700, color: "#ca8a04" }}>
            {(p as any).troco_para ? `· Troco para R$ ${Number(Number((p as any).troco_para)).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "· Sem troco"}
          </span>
        )}
      </div>

      <ClienteInfo pedido={p} contadorClientes={contadorClientes} />

      {p.observacao && (
        <p style={{ fontSize: 12, fontStyle: "italic", marginBottom: 14, padding: "8px 12px", borderRadius: 10, background: "var(--pedra)", color: "var(--suave)" }}>
          💬 {p.observacao}
        </p>
      )}

      <div onClick={e => e.stopPropagation()}>
        <AcoesNovo p={p} ctx={ctx} />
      </div>
    </div>
  )
}

// Cor do badge por status — antes era sempre azul pra qualquer status; agora reflete
// a urgência/estado real de relance no board (amarelo = em preparo, verde = pronto,
// laranja = esperando motoboy, azul = a caminho/informativo). Reaproveita as classes
// .badge-* que já existiam em globals.css, só não eram usadas pra essa distinção.
const STATUS_BADGE_CLASS: Partial<Record<StatusPedido, string>> = {
  aceito: "badge-blue",
  preparando: "badge-yellow",
  pronto: "badge-green",
  aguardando_aceite: "badge-orange",
  indo_para_loja: "badge-blue",
  na_loja: "badge-blue",
  em_rota: "badge-blue",
  coletado: "badge-blue",
  entregue: "badge-gray",
}

// Card das colunas "Em preparo" / "Aguardando motoboy" / "Em entrega".
function CardAndamento({ p, contadorClientes, onAbrirDetalhe, ctx }: {
  p: Pedido; contadorClientes: Record<string, number>; onAbrirDetalhe: (p: Pedido) => void; ctx: AcoesCtx
}) {
  return (
    <div className="card card-kanban" style={{ padding: "10px 12px", cursor: "pointer" }} onClick={() => onAbrirDetalhe(p)}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span className={`badge ${STATUS_BADGE_CLASS[p.status] ?? "badge-blue"}`} style={{ flexShrink: 0, fontSize: 9.5, padding: "2px 7px" }}>{STATUS_LABEL[p.status]}</span>
          <span style={{ fontSize: 11, color: "var(--suave)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>#{p.codigo}</span>
          {(p as any).tipo === "loja" && (
            <span title="Pedido lançado pela loja (WhatsApp/telefone)" style={{ flexShrink: 0, fontSize: 9.5, fontWeight: 800, padding: "2px 7px", borderRadius: 999, background: "#EEF2FF", color: "#4338CA", border: "1px solid #C7D2FE" }}>📞 Pedido da loja</span>
          )}
        </div>
        <p title="Valor dos produtos (sem a entrega)" style={{ fontWeight: 800, fontSize: 14, color: "var(--grafite)", flexShrink: 0, whiteSpace: "nowrap" }}>R$ {Number(valorLoja(p)).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
      </div>

      {p.itens && p.itens.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 1, marginBottom: 6 }}>
          {p.itens.map((i: any, idx: number) => (
            <p key={i.id ?? idx} style={{ fontSize: 12, color: "var(--texto)", lineHeight: 1.35 }}>
              <span style={{ fontWeight: 800, color: "var(--grafite)" }}>{i.quantidade}x</span> {i.nome}
              <OpcoesItem item={i} tam={11} />
            </p>
          ))}
        </div>
      )}

      <ClienteInfo pedido={p} contadorClientes={contadorClientes} compact />

      <div onClick={e => e.stopPropagation()} style={{ marginTop: 8 }}>
        <AcoesEmAndamento p={p} ctx={ctx} compact />
      </div>
    </div>
  )
}

export default function LojaDashboard() {
  const { sessao, logout } = useAuth()
  const router = useRouter()
  const loja_id = sessao?.role === "lojista" ? sessao.loja_id : null

  // "?foco=novo|preparo|aguardando_motoboy|em_entrega" — vem dos cards clicáveis de
  // "Operação agora" na Visão Geral (redesign do Dashboard, 2026-09-22). Só filtra a
  // exibição da lista já carregada, não muda nenhuma query/lógica de pedidos existente.
  // Deriva direto do searchParams (reativo por natureza) — sem estado/efeito paralelo.
  //
  // "entregue" é um valor A MAIS aqui, só pra essa tela — de propósito NÃO faz parte de
  // StatusOperacional/statusOperacional() (lib/statusPedido.ts), que é a fonte
  // compartilhada com o Dashboard e continua representando só a operação ATIVA. A
  // coluna "Entregue" abaixo é lida de uma query separada (pedidosEntregues), pra nunca
  // arriscar fazer pedido entregue aparecer em "Operação Agora" por engano.
  type AbaPedidos = StatusOperacional | "entregue"
  const searchParams = useSearchParams()
  const focoAtivo = searchParams.get("foco") as AbaPedidos | null

  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const [pedidosEntregues, setPedidosEntregues] = useState<Pedido[]>([])
  const [contadorClientes, setContadorClientes] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [atualizando, setAtualizando] = useState<string | null>(null)
  const [aberto, setAberto] = useState<boolean | null>(null)
  const [togglingAberto, setTogglingAberto] = useState(false)
  const prevPendentesRef = useRef<Set<string>>(new Set())
  const isFirstLoad = useRef(true)
  const horariosRef = useRef<Horarios | null>(null)
  const [larguraPapel, setLarguraPapel] = useState<"80mm" | "58mm">(() => {
    if (typeof window !== "undefined") return (localStorage.getItem("print_largura") as "80mm" | "58mm") ?? "80mm"
    return "80mm"
  })
  const [modalImpressao, setModalImpressao] = useState(false)

  // ── Painel operacional por colunas (redesign do módulo Pedidos, 2026-09-22) ──────
  // Reaproveita o mesmo agrupamento canônico de src/lib/statusPedido.ts::statusOperacional
  // já usado no Dashboard (Operação Agora) — nunca uma categorização paralela.
  const [detalhePedido, setDetalhePedido] = useState<Pedido | null>(null)
  // Registro de quando cada pedido foi impresso pela última vez (não persiste entre
  // sessões de propósito — reinicia se a loja recarregar a página). State (não ref)
  // porque agora também aparece visualmente no card/drawer, não é só uma guarda
  // interna pra decidir se pergunta antes de reimprimir.
  const [impressos, setImpressos] = useState<Record<string, string>>({})

  // ── Entrega manual ──────────────────────────────────────────────────────
  const [modalManual, setModalManual]   = useState(false)
  const [manualNome, setManualNome]     = useState("")
  const [manualEndereco, setManualEndereco] = useState("")
  const [manualObs, setManualObs]       = useState("")
  const [manualTaxa, setManualTaxa]     = useState("")
  const [enviandoManual, setEnviandoManual] = useState(false)
  const [erroManual, setErroManual]     = useState("")
  const [sucessoManual, setSucessoManual] = useState(false)

  async function criarEntregaManual() {
    if (!manualNome.trim()) { setErroManual("Informe o nome do cliente"); return }
    if (!manualEndereco.trim()) { setErroManual("Informe o endereço de entrega"); return }
    setErroManual(""); setEnviandoManual(true)
    const res = await fetch("/api/loja/entrega-manual", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nome_cliente:     manualNome.trim(),
        endereco_entrega: manualEndereco.trim(),
        observacao:       manualObs.trim(),
        taxa_entrega:     Number(manualTaxa.replace(/\./g, "").replace(",", ".")) || 0,
      }),
    })
    const data = await res.json()
    setEnviandoManual(false)
    if (!res.ok) { setErroManual(data.error ?? "Erro ao criar entrega"); return }
    setManualNome(""); setManualEndereco(""); setManualObs(""); setManualTaxa("")
    setModalManual(false)
    setSucessoManual(true); setTimeout(() => setSucessoManual(false), 5000)
    load()
  }

  // ── Rastreio motoboy ────────────────────────────────────────────────────
  const [lojaCoords, setLojaCoords]   = useState<{ lat: number; lng: number } | null>(null)
  const [trackPedido, setTrackPedido] = useState<Pedido | null>(null)
  const [motoboyPos, setMotoboyPos]   = useState<{ lat: number; lng: number } | null>(null)
  const mapDivRef    = useRef<HTMLDivElement>(null)
  const leafletRef   = useRef<any>(null)
  const mbMarkerRef  = useRef<any>(null)
  const routeLayerRef = useRef<any>(null)

  // Várias chamadas de load() rodam em paralelo (polling 15s + realtime a cada UPDATE +
  // depois de cada ação) e podem terminar fora de ordem — uma resposta antiga chegando
  // por último sobrescrevia o status recém-alterado (pedido "voltava" pra preparando
  // depois de marcar pronto, lojista clicava de novo). Só aplica a mais recente.
  const loadSeqRef = useRef(0)
  const chamadoEmRef = useRef<Record<string, number>>({})
  const loadAgendadoRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Realtime dispara um evento por UPDATE — agrupa rajadas num load só.
  function agendarLoad() {
    if (loadAgendadoRef.current) clearTimeout(loadAgendadoRef.current)
    loadAgendadoRef.current = setTimeout(() => { loadAgendadoRef.current = null; load() }, 400)
  }

  async function load() {
    if (!loja_id) return
    const seq = ++loadSeqRef.current
    const [inicioHojeBrt] = limitesDoDiaBrt(hojeYmdBrt())
    const [{ data: data0 }, { data: historico }, { data: entregues0 }] = await Promise.all([
      supabase
        .from("pedidos")
        .select(`${PEDIDO_PUB}, itens:itens_pedido(*), motoboy:motoboys(nome)`)
        .eq("loja_id", loja_id)
        .not("status", "in", '("aguardando_pagamento","entregue","cancelado")')
        .gte("criado_em", inicioHojeBrt)
        .order("criado_em", { ascending: false }),
      ler<any[]>("loja_telefones_entregues"),
      // Coluna "Entregue" do kanban — só pedidos entregues HOJE, separado da query
      // principal de propósito (ver comentário de AbaPedidos acima).
      supabase
        .from("pedidos")
        .select(`${PEDIDO_PUB}, itens:itens_pedido(*), motoboy:motoboys(nome)`)
        .eq("loja_id", loja_id)
        .eq("status", "entregue")
        .gte("criado_em", inicioHojeBrt)
        .order("entregue_em", { ascending: false }),
    ])

    // Dados do cliente (nome, telefone, endereço, troco) e telefone do motoboy vêm do servidor
    const [data, entregues] = await Promise.all([comPii(data0 as any[]), comPii(entregues0 as any[])])
    if (seq !== loadSeqRef.current) return // chegou uma resposta mais nova enquanto isso

    const resultado = (data as Pedido[]) ?? []
    const novosPendentes = new Set(resultado.filter(p => p.status === "pendente").map(p => p.id))

    if (!isFirstLoad.current) {
      const chegaram = [...novosPendentes].filter(id => !prevPendentesRef.current.has(id))
      if (chegaram.length > 0) tocaSomPedido()
    }

    // Monta mapa telefone → quantidade de pedidos entregues
    const contador: Record<string, number> = {}
    for (const row of (historico ?? [])) {
      const tel = row.telefone_cliente
      if (tel) contador[tel] = (contador[tel] ?? 0) + 1
    }

    prevPendentesRef.current = novosPendentes
    isFirstLoad.current = false
    setPedidos(resultado)
    setPedidosEntregues((entregues as Pedido[]) ?? [])
    setContadorClientes(contador)
    setLoading(false)

    // Auto-cancelamento: pedidos pendentes há mais de 10 minutos
    const cincoMinAtras = new Date(Date.now() - 10 * 60 * 1000)
    const expirados = resultado.filter(
      p => p.status === "pendente" && new Date(p.criado_em) < cincoMinAtras
    )
    for (const p of expirados) {
      fetch("/api/loja/status-pedido", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pedido_id: p.id, status: "cancelado", loja_id, motivo_cancelamento: "timeout_aceite" }),
      }).catch(() => {})
    }
  }

  // Carregar status aberto/fechado da loja ao entrar
  useEffect(() => {
    if (!loja_id) return
    supabase.from("lojas").select("aberto").eq("id", loja_id).single()
      .then(({ data }) => { if (data) setAberto(data.aberto ?? false) })
  }, [loja_id])

  async function toggleAberto() {
    if (!loja_id || togglingAberto) return
    const novoStatus = !aberto
    setTogglingAberto(true)
    setAberto(novoStatus)
    await fetch("/api/loja/atualizar", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aberto: novoStatus }),
    })
    setTogglingAberto(false)
  }

  useEffect(() => {
    if (!loja_id) return
    load()
    const interval = setInterval(load, 15_000)
    // Realtime: detecta novos pedidos e mudanças de status instantaneamente
    const ch = supabase.channel(`loja-pedidos-${loja_id}`)
      .on("postgres_changes", {
        event: "INSERT", schema: "public", table: "pedidos",
        filter: `loja_id=eq.${loja_id}`,
      }, () => { agendarLoad(); tocaSomPedido() })
      .on("postgres_changes", {
        event: "UPDATE", schema: "public", table: "pedidos",
        filter: `loja_id=eq.${loja_id}`,
      }, (payload) => {
        agendarLoad()
        // Toca som quando pagamento PIX é aprovado (aguardando_pagamento → pendente)
        if ((payload.new as any)?.status === "pendente" && (payload.old as any)?.status === "aguardando_pagamento") {
          tocaSomPedido()
        }
      })
      .subscribe()
    return () => {
      clearInterval(interval); supabase.removeChannel(ch)
      if (loadAgendadoRef.current) clearTimeout(loadAgendadoRef.current)
    }
  }, [loja_id])

  // Carrega coordenadas da loja uma vez
  useEffect(() => {
    if (!loja_id) return
    supabase.from("lojas").select("lat,lng").eq("id", loja_id).single()
      .then(({ data }) => { if (data?.lat) setLojaCoords({ lat: Number(data.lat), lng: Number(data.lng) }) })
  }, [loja_id])

  // Rastreamento motoboy: broadcast realtime + polling a cada 5s como fallback
  useEffect(() => {
    if (!trackPedido?.motoboy_id) return
    const mbId = trackPedido.motoboy_id

    async function fetchPos() {
      const { data } = await supabase.from("motoboys").select("lat,lng").eq("id", mbId).single()
      if (data?.lat && data?.lng) setMotoboyPos({ lat: Number(data.lat), lng: Number(data.lng) })
    }
    fetchPos()
    const iv = setInterval(fetchPos, 5000)

    // Canal broadcast — recebe localização instantânea via HTTP broadcast do servidor
    const ch = supabase.channel(`motoboy-loc-${mbId}`)
      .on("broadcast", { event: "location" },
        ({ payload }: any) => { if (payload?.lat && payload?.lng) setMotoboyPos({ lat: Number(payload.lat), lng: Number(payload.lng) }) })
      .subscribe()

    return () => { clearInterval(iv); supabase.removeChannel(ch); setMotoboyPos(null) }
  }, [trackPedido?.motoboy_id])

  // Inicializa mapa Leaflet ao abrir modal
  useEffect(() => {
    if (!trackPedido || !mapDivRef.current) return
    let cancelled = false
    // Fallback para Aragoiânia-GO caso a loja não tenha coords cadastradas
    const centro = lojaCoords ?? { lat: -16.9095, lng: -49.4295 }

    async function initMap() {
      // Garante que o CSS do Leaflet está carregado antes de iniciar
      if (!document.getElementById("leaflet-css-loja")) {
        await new Promise<void>(resolve => {
          const link = document.createElement("link")
          link.id = "leaflet-css-loja"; link.rel = "stylesheet"
          link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
          link.onload = () => resolve()
          link.onerror = () => resolve() // continua mesmo sem CSS
          document.head.appendChild(link)
        })
      }
      if (cancelled || !mapDivRef.current) return

      const L = await import("leaflet")
      if (cancelled || !mapDivRef.current) return

      if (leafletRef.current) { leafletRef.current.remove(); leafletRef.current = null }
      mbMarkerRef.current = null; routeLayerRef.current = null

      const map = (L as any).map(mapDivRef.current, { zoomControl: false, attributionControl: false })
      ;(L as any).tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png").addTo(map)
      leafletRef.current = map
      map.setView([centro.lat, centro.lng], 14)

      // Força recalculo do tamanho (necessário ao abrir em modal)
      setTimeout(() => { if (!cancelled && leafletRef.current) leafletRef.current.invalidateSize() }, 150)

      if (lojaCoords) {
        const lojaIcon = (L as any).divIcon({
          className: "",
          html: `<div style="width:36px;height:36px;background:var(--pimenta);border-radius:50%;border:3px solid white;display:flex;align-items:center;justify-content:center;font-size:16px;box-shadow:0 3px 10px rgba(0,0,0,0.35)">🏪</div>`,
          iconSize: [36, 36], iconAnchor: [18, 18],
        })
        ;(L as any).marker([lojaCoords.lat, lojaCoords.lng], { icon: lojaIcon }).addTo(map).bindPopup("Sua loja")
      }
    }

    initMap()
    return () => {
      cancelled = true
      if (leafletRef.current) { leafletRef.current.remove(); leafletRef.current = null }
      mbMarkerRef.current = null; routeLayerRef.current = null
    }
  }, [trackPedido?.id, lojaCoords])

  // Atualiza marcador + rota quando posição do motoboy muda
  const fetchRota = useCallback(async (mbLat: number, mbLng: number, lojaLat: number, lojaLng: number) => {
    try {
      const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${mbLng},${mbLat};${lojaLng},${lojaLat}?overview=full&geometries=geojson`)
      const d = await r.json()
      return d.routes?.[0]?.geometry?.coordinates as [number, number][] | undefined
    } catch { return undefined }
  }, [])

  useEffect(() => {
    if (!leafletRef.current || !motoboyPos) return
    import("leaflet").then(async L => {
      if (!leafletRef.current) return
      if (mbMarkerRef.current) {
        mbMarkerRef.current.setLatLng([motoboyPos.lat, motoboyPos.lng])
      } else {
        const mbIcon = (L as any).divIcon({
          className: "",
          html: `<div style="width:40px;height:40px;background:var(--pimenta);border-radius:50%;border:3px solid white;display:flex;align-items:center;justify-content:center;font-size:18px;box-shadow:0 3px 10px rgba(0,0,0,0.4)">🛵</div>`,
          iconSize: [40, 40], iconAnchor: [20, 20],
        })
        mbMarkerRef.current = (L as any).marker([motoboyPos.lat, motoboyPos.lng], { icon: mbIcon })
          .addTo(leafletRef.current).bindPopup("Entregador")
      }
      if (lojaCoords) {
        leafletRef.current.fitBounds([[motoboyPos.lat, motoboyPos.lng], [lojaCoords.lat, lojaCoords.lng]], { padding: [50, 50], maxZoom: 16 })
        const coords = await fetchRota(motoboyPos.lat, motoboyPos.lng, lojaCoords.lat, lojaCoords.lng)
        if (coords && leafletRef.current) {
          if (routeLayerRef.current) leafletRef.current.removeLayer(routeLayerRef.current)
          routeLayerRef.current = (L as any).polyline(coords.map(([lng, lat]) => [lat, lng]), { color: "var(--pimenta)", weight: 4, opacity: 0.8 }).addTo(leafletRef.current)
        }
      }
    })
  }, [motoboyPos, lojaCoords, fetchRota])

  async function enviarPush(id: string, status: StatusPedido) {
    try {
      const { data } = await supabase.from("pedidos").select("codigo").eq("id", id).single()
      if (data) {
        await fetch("/api/push", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "send", pedido_id: id, status, codigo: data.codigo }),
        })
      }
    } catch {}
  }

  // Antes só tratava 401 — qualquer outra falha (409, 500, rede caindo) era engolida em
  // silêncio e o botão simplesmente "não fazia nada", levando o lojista a clicar de novo.
  async function chamarApiLoja(pedido_id: string, status: string): Promise<boolean> {
    let res: Response
    try {
      res = await fetch("/api/loja/status-pedido", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pedido_id, status, loja_id }),
      })
    } catch {
      alert("Sem conexão com o servidor. Verifique a internet e tente de novo.")
      return false
    }
    if (res.status === 401) {
      alert("Sua sessão expirou. Faça login novamente.")
      logout()
      router.push("/loja/entrar")
      return false
    }
    if (!res.ok) {
      const json = await res.json().catch(() => null)
      alert(json?.error ?? "Não foi possível atualizar o pedido. Tente de novo.")
      load()
      return false
    }
    return true
  }

  // Aplica o novo status na tela na hora (sem esperar o load completo, que segurava os
  // botões travados em "..." por vários segundos) — o load em seguida confirma do banco.
  function aplicarStatusLocal(id: string, status: StatusPedido) {
    loadSeqRef.current++ // descarta qualquer load em andamento com o status antigo
    setPedidos(prev => prev.map(p => p.id === id ? { ...p, status } : p))
  }

  async function avancarStatus(id: string, statusAtual: StatusPedido) {
    const proximo = PROXIMO_STATUS[statusAtual]
    if (!proximo || !loja_id) return
    setAtualizando(id)
    const ok = await chamarApiLoja(id, proximo)
    setAtualizando(null)
    if (ok) {
      aplicarStatusLocal(id, proximo as StatusPedido)
      enviarPush(id, proximo as StatusPedido)
      load()
    }
  }

  async function confirmarRetirada(id: string) {
    setAtualizando(id)
    const ok = await chamarApiLoja(id, "entregue")
    setAtualizando(null)
    if (ok) {
      enviarPush(id, "entregue")
      load()
    }
  }

  async function cancelar(id: string) {
    if (!confirm("Cancelar este pedido?") || !loja_id) return
    setAtualizando(id)
    const ok = await chamarApiLoja(id, "cancelado")
    setAtualizando(null)
    if (ok) {
      enviarPush(id, "cancelado")
      load()
    }
  }

  // Antes ignorava a resposta: sem motoboy disponível/no raio, a escalada devolvia o
  // pedido pra "pronto" sem avisar ninguém e o lojista achava que o botão não funcionou.
  async function chamarMotoboy(id: string) {
    setAtualizando(id)
    let json: any = null
    try {
      const res = await fetch("/api/escalada", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pedido_id: id }),
      })
      json = await res.json().catch(() => null)
      if (!res.ok) alert(json?.error ?? "Não foi possível chamar o motoboy. Tente de novo.")
    } catch {
      alert("Sem conexão com o servidor. Verifique a internet e tente de novo.")
    }
    setAtualizando(null)
    if (json?.broadcast > 0) {
      chamadoEmRef.current[id] = Date.now()
      aplicarStatusLocal(id, "aguardando_aceite")
    } else if (json?.msg === "nenhum motoboy disponível" || json?.msg === "sem candidatos elegíveis") {
      alert("Nenhum motoboy disponível perto da loja agora. O pedido continua visível pros entregadores e você pode chamar de novo em instantes.")
    }
    load()
  }

  // Pendentes primeiro, depois os em andamento (ambos já vêm do DB ordenados por criado_em DESC)
  const STATUS_PRIORITY: Record<string, number> = {
    pendente: 0, aceito: 1, preparando: 2, pronto: 3,
    aguardando_aceite: 4, indo_para_loja: 5, na_loja: 6, em_rota: 7, coletado: 8,
  }

  const pendentes   = pedidos.filter(p => p.status === "pendente")
  const emAndamento = pedidos
    .filter(p => p.status !== "pendente")
    .sort((a, b) => (STATUS_PRIORITY[a.status] ?? 9) - (STATUS_PRIORITY[b.status] ?? 9))

  // Painel por colunas — mesmo agrupamento canônico de statusOperacional() usado no
  // Dashboard (Operação Agora), nunca uma categorização paralela nesta tela.
  const COLUNAS: { chave: StatusOperacional; titulo: string }[] = [
    { chave: "novo", titulo: "Novos" },
    { chave: "preparo", titulo: "Em preparo" },
    { chave: "pronto", titulo: "Pronto" },
    { chave: "aguardando_motoboy", titulo: "Aguardando motoboy" },
    { chave: "em_entrega", titulo: "Em entrega" },
  ]
  const porColuna: Record<StatusOperacional, Pedido[]> = { novo: [], preparo: [], pronto: [], aguardando_motoboy: [], em_entrega: [] }
  for (const p of [...pendentes, ...emAndamento]) {
    const cat = statusOperacional(p.status)
    if (cat) porColuna[cat].push(p)
  }

  // Aba mobile ativa: derivada direto de "?foco=" (nunca um state próprio) — assim
  // clicar num pill (que só troca a URL) ou chegar de um link do Dashboard com
  // ?foco=X reflete na hora, sem precisar sincronizar um state secundário em effect.
  const abaAtiva: AbaPedidos = focoAtivo === "entregue"
    ? "entregue"
    : (focoAtivo && COLUNAS.some(c => c.chave === focoAtivo)) ? focoAtivo : "novo"

  // Auto-retry: pedido em aguardando_aceite há >90s → re-escalada automaticamente (nunca para retirada)
  // Contava os 90s a partir de criado_em — como o pedido quase sempre foi criado bem antes
  // de chamar o motoboy, disparava uma 2ª escalada imediatamente depois de cada "Chamar
  // motoboy" (push duplicado + mais reloads). Agora conta de quando entrou em aguardando.
  useEffect(() => {
    const aguardando = emAndamento.filter(p => p.status === "aguardando_aceite" && !p.endereco_entrega?.includes("Retirada"))
    if (aguardando.length === 0) return
    const timers = aguardando.map(p => {
      const desde = chamadoEmRef.current[p.id] ??= Date.now()
      const decorrido = Date.now() - desde
      const restante  = Math.max(0, 90_000 - decorrido)
      return setTimeout(() => {
        fetch("/api/escalada", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ pedido_id: p.id, motoboy_recusou_id: p.motoboy_id ?? undefined }),
        }).then(() => { chamadoEmRef.current[p.id] = Date.now(); load() })
      }, restante)
    })
    return () => timers.forEach(clearTimeout)
  }, [emAndamento.filter(p => p.status === "aguardando_aceite").map(p => p.id).join(",")])

  // Reembolso agora é só com o admin (20/10/2026): a loja não lista nem decide mais.

  function toggleLargura() {
    const nova = larguraPapel === "80mm" ? "58mm" : "80mm"
    setLarguraPapel(nova)
    localStorage.setItem("print_largura", nova)
  }

  // Proteção contra impressão duplicada — implementação compartilhada com o Histórico
  // (src/lib/impressao.ts), comportamento idêntico ao de antes (forcarReimpressao
  // omitido = false, igual sempre foi aqui em Pedidos).
  function imprimirComProtecao(pedido: Pedido) {
    imprimirComProtecaoShared({ pedido, larguraPapel, impressos, setImpressos })
  }

  // Handlers agrupados pra passar de uma vez pros componentes de ação (hoisted fora
  // do componente — precisam de tudo isso via props, não via closure).
  const acoesCtx: AcoesCtx = {
    atualizando, larguraPapel, impressos,
    onAvancar: avancarStatus, onCancelar: cancelar, onChamarMotoboy: chamarMotoboy,
    onConfirmarRetirada: confirmarRetirada, onTrack: setTrackPedido,
    onImprimir: imprimirComProtecao, onToggleLargura: toggleLargura,
  }

  return (
    <div className="pedidos-container" style={{ minHeight: "100vh", padding: "20px 16px", maxWidth: 600, margin: "0 auto" }}>

      {/* ── Modal de rastreio do motoboy ────────────────────────────────── */}
      {trackPedido && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 200,
          background: "rgba(0,0,0,0.55)", display: "flex", flexDirection: "column",
          WebkitBackdropFilter: "blur(4px)", backdropFilter: "blur(4px)",
        }}>
          {/* Header */}
          <div style={{
            background: "var(--grafite)", padding: "16px 20px",
            display: "flex", alignItems: "center", gap: 12,
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
          }}>
            <button onClick={() => { setTrackPedido(null); setMotoboyPos(null) }} style={{
              background: "rgba(255,255,255,0.1)", border: "none", color: "white",
              width: 36, height: 36, borderRadius: "50%", cursor: "pointer", fontSize: 18,
              display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
            }}>←</button>
            <div style={{ flex: 1 }}>
              <p style={{ color: "white", fontWeight: 800, fontSize: 15 }}>
                {trackPedido.status === "indo_para_loja" ? "🛵 Motoboy a caminho" : "🏪 Motoboy na loja"}
              </p>
              <p style={{ color: "var(--suave)", fontSize: 12 }}>Pedido #{trackPedido.codigo}</p>
            </div>
            {motoboyPos
              ? <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <div style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--folha)", boxShadow: "0 0 8px var(--folha)" }} />
                  <span style={{ color: "var(--folha)", fontSize: 12, fontWeight: 700 }}>Ao vivo</span>
                </div>
              : <span style={{ color: "var(--suave)", fontSize: 12 }}>Aguardando GPS...</span>
            }
          </div>

          {/* Mapa */}
          <div ref={mapDivRef} style={{ flex: 1, background: "#1a1a2e" }} />

          {/* Footer info */}
          <div style={{
            background: "var(--grafite)", padding: "14px 20px",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 14px)",
            display: "flex", alignItems: "center", gap: 12,
          }}>
            <div style={{ width: 40, height: 40, borderRadius: "50%", background: "var(--pimenta)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, flexShrink: 0 }}>🛵</div>
            <div style={{ flex: 1 }}>
              <p style={{ color: "white", fontWeight: 700, fontSize: 14 }}>
                {trackPedido.status === "indo_para_loja" ? "Entregador indo até sua loja" : "Entregador chegou na loja"}
              </p>
              {motoboyPos
                ? <p style={{ color: "var(--suave)", fontSize: 12, marginTop: 2 }}>Localização atualizada em tempo real</p>
                : <p style={{ color: "#eab308", fontSize: 12, marginTop: 2 }}>GPS do motoboy ainda não disponível</p>
              }
            </div>
            <div style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--pimenta)", border: "2px solid white" }} />
            <span style={{ color: "var(--suave)", fontSize: 11 }}>Loja</span>
          </div>
        </div>
      )}

      {/* Abrir/fechar a loja fica só na barra de cima (layout novo, 20/10/2026): dois botões pro mesmo campo podiam mostrar estados diferentes */}

      {/* Modal entrega manual */}
      {modalManual && (
        <div style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end", WebkitBackdropFilter: "blur(4px)", backdropFilter: "blur(4px)" }}
          onClick={e => { if (e.target === e.currentTarget) setModalManual(false) }}>
          <div style={{ background: "white", borderRadius: "20px 20px 0 0", width: "100%", padding: "24px 20px", paddingBottom: "calc(env(safe-area-inset-bottom,0px) + 24px)", maxHeight: "85vh", overflowY: "auto" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
              <div>
                <h2 style={{ margin: 0, fontWeight: 900, fontSize: 18, color: "var(--grafite)" }}>🛵 Chamar motoboy</h2>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--suave)" }}>Entrega sem pedido no app — taxa descontada do repasse</p>
              </div>
              <button onClick={() => setModalManual(false)} style={{ background: "var(--pedra)", border: "none", borderRadius: "50%", width: 32, height: 32, cursor: "pointer", fontSize: 16 }}>✕</button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--suave)", marginBottom: 5, textTransform: "uppercase" }}>Nome do cliente *</label>
                <input value={manualNome} onChange={e => setManualNome(e.target.value)} placeholder="Ex: João Silva"
                  style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: "1px solid var(--linha)", fontSize: 14, color: "var(--grafite)", outline: "none", boxSizing: "border-box" as const }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--suave)", marginBottom: 5, textTransform: "uppercase" }}>Endereço de entrega *</label>
                <input value={manualEndereco} onChange={e => setManualEndereco(e.target.value)} placeholder="Rua, número, bairro"
                  style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: "1px solid var(--linha)", fontSize: 14, color: "var(--grafite)", outline: "none", boxSizing: "border-box" as const }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--suave)", marginBottom: 5, textTransform: "uppercase" }}>Taxa de entrega (R$)</label>
                <input inputMode="numeric" value={manualTaxa} onChange={e => { const d = e.target.value.replace(/\D/g, "").slice(0, 6); setManualTaxa(d ? (Number(d) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "") }} placeholder="R$ 0,00"
                  style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: "1px solid var(--linha)", fontSize: 14, color: "var(--grafite)", outline: "none", boxSizing: "border-box" as const }} />
                <p style={{ fontSize: 11, color: "var(--suave)", marginTop: 4 }}>Cobrada do cliente por fora. Será descontada do seu repasse.</p>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--suave)", marginBottom: 5, textTransform: "uppercase" }}>Observação (opcional)</label>
                <input value={manualObs} onChange={e => setManualObs(e.target.value)} placeholder="Ex: Fragil, interfone 201..."
                  style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: "1px solid var(--linha)", fontSize: 14, color: "var(--grafite)", outline: "none", boxSizing: "border-box" as const }} />
              </div>
              {erroManual && <p style={{ color: "var(--pimenta)", fontSize: 13, fontWeight: 600 }}>{erroManual}</p>}
              <button onClick={criarEntregaManual} disabled={enviandoManual} style={{
                width: "100%", padding: "13px", borderRadius: 12, border: "none",
                background: enviandoManual ? "rgba(215,38,30,0.4)" : "var(--pimenta)",
                color: "white", fontWeight: 800, fontSize: 15, cursor: "pointer", marginTop: 4,
              }}>
                {enviandoManual ? "Chamando motoboy..." : "🛵 Confirmar e chamar motoboy"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de configuração de impressão */}
      {modalImpressao && (
        <div style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}
          onClick={() => setModalImpressao(false)}>
          <div style={{ background: "white", borderRadius: "20px 20px 0 0", padding: "24px 20px", width: "100%", maxWidth: 600, paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 24px)" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ width: 40, height: 4, background: "var(--linha)", borderRadius: 4, margin: "0 auto 20px" }} />
            <h3 style={{ fontWeight: 800, fontSize: 16, color: "var(--grafite)", marginBottom: 4 }}>Configurações de Impressão</h3>
            <p style={{ fontSize: 12, color: "var(--suave)", marginBottom: 20 }}>Selecione o formato do papel da sua impressora térmica</p>

            <p style={{ fontWeight: 700, fontSize: 13, color: "var(--texto)", marginBottom: 12 }}>Largura do papel</p>
            <div style={{ display: "flex", gap: 12, marginBottom: 24 }}>
              {(["80mm", "58mm"] as const).map(op => (
                <button key={op} onClick={() => { setLarguraPapel(op); localStorage.setItem("print_largura", op) }}
                  style={{
                    flex: 1, padding: "16px 12px", borderRadius: 14,
                    border: `2px solid ${larguraPapel === op ? "var(--pimenta)" : "var(--linha)"}`,
                    background: larguraPapel === op ? "rgba(220,38,38,0.05)" : "var(--pedra)",
                    cursor: "pointer", textAlign: "center",
                  }}>
                  <p style={{ fontWeight: 800, fontSize: 18, color: larguraPapel === op ? "var(--pimenta)" : "var(--grafite)" }}>{op}</p>
                  <p style={{ fontSize: 11, color: "var(--suave)", marginTop: 4 }}>
                    {op === "80mm" ? "Mais comum (padrão)" : "Impressoras compactas"}
                  </p>
                </button>
              ))}
            </div>

            <div style={{ background: "var(--pedra)", borderRadius: 12, padding: "14px 16px", marginBottom: 20 }}>
              <p style={{ fontWeight: 700, fontSize: 12, color: "var(--texto)", marginBottom: 6 }}>💡 Como imprimir direto sem diálogo</p>
              <p style={{ fontSize: 11, color: "var(--suave)", lineHeight: 1.5 }}>
                No Chrome/Edge: abra uma comanda, clique em Mais ▸ Imprimir ▸ selecione sua impressora ▸ marque <strong>"Sempre usar essa impressora"</strong> para imprimir direto.
              </p>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={() => {
                const pedidoTeste: any = { codigo: "TESTE", criado_em: new Date().toISOString(), itens: [{ nome: "Item de teste", quantidade: 1, preco: 10, observacao: "" }], subtotal: 10, taxa_entrega: 6, total: 16, forma_pagamento: "pix", nome_cliente: "Cliente Teste", telefone_cliente: "", endereco_entrega: "Rua Exemplo, 123" }
                imprimirPedido(pedidoTeste, larguraPapel)
              }} style={{ flex: 1, padding: "14px", borderRadius: 12, border: "1.5px solid var(--linha)", background: "white", fontWeight: 700, fontSize: 13, color: "var(--texto)", cursor: "pointer" }}>
                Imprimir teste
              </button>
              <button onClick={() => setModalImpressao(false)}
                style={{ flex: 1, padding: "14px", borderRadius: 12, border: "none", background: "var(--pimenta)", fontWeight: 700, fontSize: 13, color: "white", cursor: "pointer" }}>
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: sucessoManual ? 8 : 16, flexWrap: "wrap", gap: 10 }}>
        <div>
          <p style={{ fontSize: 14, color: "var(--suave)", margin: 0 }}>Hoje, {pedidos.length} pedido{pedidos.length !== 1 ? "s" : ""}. A lista atualiza sozinha.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setModalImpressao(true)}
            title={`Impressora: ${larguraPapel}`}
            style={{ padding: "8px 12px", borderRadius: 10, border: "1.5px solid var(--linha)", background: "white", cursor: "pointer", display: "flex", alignItems: "center", gap: 5, color: "var(--suave)", fontSize: 12, fontWeight: 600 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>
              <rect x="6" y="14" width="12" height="8"/>
            </svg>
            {larguraPapel}
          </button>

          <button onClick={() => { setLoading(true); load() }} className="btn-ghost" style={{ fontSize: 12, padding: "8px 14px" }}>
            ↻
          </button>
        </div>
      </div>

      {sucessoManual && (
        <div style={{ background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.25)", borderRadius: 12, padding: "12px 16px", marginBottom: 16 }}>
          <p style={{ color: "var(--folha)", fontWeight: 700, fontSize: 13 }}>✅ Motoboy sendo buscado! Pedido criado com sucesso.</p>
        </div>
      )}

      {/* Filtros com contadores — nas telas estreitas também funciona como seletor de
          qual coluna aparece (uma por vez); no desktop as 4 colunas ficam sempre
          visíveis lado a lado e os pills só destacam/rolam até a coluna escolhida. */}
      <div className="filtros-pedidos" style={{ display: "flex", gap: 8, marginBottom: 16, overflowX: "auto", paddingBottom: 2 }}>
        {COLUNAS.map(col => {
          const qtd = porColuna[col.chave].length
          const ativa = abaAtiva === col.chave
          return (
            <button key={col.chave}
              onClick={() => router.replace(`/loja?foco=${col.chave}`)}
              style={{
                display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 999,
                border: `1.5px solid ${ativa ? "var(--pimenta)" : "var(--linha)"}`,
                background: ativa ? "rgba(215,38,30,0.08)" : "white",
                color: ativa ? "var(--pimenta-esc)" : "var(--suave)",
                fontWeight: 700, fontSize: 12.5, whiteSpace: "nowrap", cursor: "pointer", flexShrink: 0,
              }}>
              {col.titulo}
              <span style={{
                minWidth: 18, height: 18, borderRadius: 999, padding: "0 5px",
                background: qtd > 0 ? (ativa ? "var(--pimenta)" : "var(--suave)") : "transparent",
                color: qtd > 0 ? "white" : "var(--suave)",
                fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center",
              }}>{qtd}</span>
            </button>
          )
        })}
        {/* "Entregue" — pill extra, fora de COLUNAS/porColuna de propósito (ver comentário
            de AbaPedidos acima); mesmo estilo, só lida de pedidosEntregues. */}
        <button
          onClick={() => router.replace(`/loja?foco=entregue`)}
          style={{
            display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 999,
            border: `1.5px solid ${abaAtiva === "entregue" ? "var(--pimenta)" : "var(--linha)"}`,
            background: abaAtiva === "entregue" ? "rgba(215,38,30,0.08)" : "white",
            color: abaAtiva === "entregue" ? "var(--pimenta-esc)" : "var(--suave)",
            fontWeight: 700, fontSize: 12.5, whiteSpace: "nowrap", cursor: "pointer", flexShrink: 0,
          }}>
          Entregue
          <span style={{
            minWidth: 18, height: 18, borderRadius: 999, padding: "0 5px",
            background: pedidosEntregues.length > 0 ? (abaAtiva === "entregue" ? "var(--pimenta)" : "var(--suave)") : "transparent",
            color: pedidosEntregues.length > 0 ? "white" : "var(--suave)",
            fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center",
          }}>{pedidosEntregues.length}</span>
        </button>
      </div>

      {loading ? (
        <p style={{ textAlign: "center", marginTop: 48, color: "var(--suave)" }}>Carregando pedidos...</p>
      ) : pedidos.length === 0 && pedidosEntregues.length === 0 ? (
        <div style={{ textAlign: "center", marginTop: 64 }}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--linha)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ margin: "0 auto 16px" }}><path d="M3 11l19-9-9 19-2-8-8-2z"/></svg>
          <p style={{ fontWeight: 700, color: "var(--grafite)" }}>Nenhum pedido hoje</p>
          <p style={{ fontSize: 13, color: "var(--suave)", marginTop: 4 }}>Novos pedidos aparecerão aqui automaticamente</p>
        </div>
      ) : (
        <>
          {/* Painel operacional por colunas — desktop mostra as 4 sempre; mobile mostra
              só a coluna de abaAtiva (controlada pelos pills de filtro acima). */}
          <div className="kanban-grid">
            {COLUNAS.map(col => (
              <div key={col.chave} className="kanban-coluna" data-ativa={abaAtiva === col.chave}>
                <div className="kanban-coluna-header">
                  <span>{col.titulo}</span>
                  <span className="kanban-coluna-contador">{porColuna[col.chave].length}</span>
                </div>
                <div className="kanban-coluna-lista">
                  {porColuna[col.chave].length === 0 ? (
                    <p style={{ color: "var(--suave)", fontSize: 12.5, textAlign: "center", padding: "24px 8px" }}>Nenhum pedido</p>
                  ) : (
                    porColuna[col.chave].map(p =>
                      col.chave === "novo"
                        ? <CardNovo key={p.id} p={p} contadorClientes={contadorClientes} onAbrirDetalhe={setDetalhePedido} ctx={acoesCtx} />
                        : <CardAndamento key={p.id} p={p} contadorClientes={contadorClientes} onAbrirDetalhe={setDetalhePedido} ctx={acoesCtx} />
                    )
                  )}
                </div>
              </div>
            ))}
            {/* "Entregue" — mesma estrutura visual das colunas de COLUNAS, mas lida de
                pedidosEntregues (query separada, ver comentário de AbaPedidos acima). */}
            <div className="kanban-coluna" data-ativa={abaAtiva === "entregue"}>
              <div className="kanban-coluna-header">
                <span>Entregue</span>
                <span className="kanban-coluna-contador">{pedidosEntregues.length}</span>
              </div>
              <div className="kanban-coluna-lista">
                {pedidosEntregues.length === 0 ? (
                  <p style={{ color: "var(--suave)", fontSize: 12.5, textAlign: "center", padding: "24px 8px" }}>Nenhum pedido</p>
                ) : (
                  pedidosEntregues.map(p =>
                    <CardAndamento key={p.id} p={p} contadorClientes={contadorClientes} onAbrirDetalhe={setDetalhePedido} ctx={acoesCtx} />
                  )
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Drawer/bottom-sheet de detalhe do pedido — timeline + info completa + as mesmas
          ações do card (idempotentes no backend desde as rodadas 3/4, então repetir o
          botão aqui não tem risco de duplicar efeito nenhum). Inline (não é um
          componente à parte) pra não recriar o subtree a cada render do pai. */}
      {detalhePedido && (
        <div style={{ position: "fixed", inset: 0, zIndex: 250, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "flex-end", justifyContent: "center", WebkitBackdropFilter: "blur(4px)", backdropFilter: "blur(4px)" }}
          onClick={() => setDetalhePedido(null)}>
          <div onClick={e => e.stopPropagation()} style={{
            background: "white", borderRadius: "20px 20px 0 0", width: "100%", maxWidth: 600,
            maxHeight: "88vh", overflowY: "auto", padding: "20px 20px",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)",
          }}>
            <div style={{ width: 40, height: 4, background: "var(--linha)", borderRadius: 4, margin: "0 auto 16px" }} />
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 16, gap: 8 }}>
              <div>
                <span className={detalhePedido.status === "pendente" ? "badge badge-orange" : "badge badge-blue"} style={{ fontSize: 11 }}>{STATUS_LABEL[detalhePedido.status]}</span>
                <p style={{ fontSize: 13, color: "var(--suave)", marginTop: 6 }}>Pedido #{detalhePedido.codigo}</p>
              </div>
              <button onClick={() => setDetalhePedido(null)} style={{ background: "var(--pedra)", border: "none", borderRadius: "50%", width: 32, height: 32, cursor: "pointer", fontSize: 16, flexShrink: 0 }}>✕</button>
            </div>

            <ReceberNaLoja p={detalhePedido} />
            <ClienteInfo pedido={detalhePedido} contadorClientes={contadorClientes} />

            <div style={{ marginBottom: 16 }}>
              <p style={{ fontSize: 12, fontWeight: 800, color: "var(--suave)", textTransform: "uppercase", marginBottom: 10 }}>Linha do tempo</p>
              <Timeline pedido={detalhePedido} />
            </div>

            {detalhePedido.itens && detalhePedido.itens.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 12, fontWeight: 800, color: "var(--suave)", textTransform: "uppercase", marginBottom: 8 }}>Itens</p>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {detalhePedido.itens.map((item: ItemPedido) => (
                    <div key={item.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                      <span style={{ color: "var(--grafite)", fontWeight: 700 }}>{item.quantidade}x {item.nome}<OpcoesItem item={item} /></span>
                      <span style={{ color: "var(--texto)", fontWeight: 700, whiteSpace: "nowrap" }}>{precoItemTela(item)}</span>
                    </div>
                  ))}
                </div>
                <div style={{ borderTop: "1px solid var(--pedra)", marginTop: 10, paddingTop: 10, display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: "var(--grafite)" }}>Produtos (valor da loja)</span>
                  <span style={{ fontSize: 14, fontWeight: 800, color: "var(--grafite)" }}>R$ {Number(valorLoja(detalhePedido)).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
                {entregaPedido(detalhePedido) > 0 && (
                  <div style={{ marginTop: 4, display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--suave)" }}>
                    <span>Entrega (fica com o motoboy)</span><span>R$ {Number(entregaPedido(detalhePedido)).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                )}
                <div style={{ marginTop: 4, display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--suave)" }}>
                  <span>Cliente paga no total</span><span>R$ {Number(detalhePedido.total).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>
            )}

            {detalhePedido.observacao && (
              <p style={{ fontSize: 12, fontStyle: "italic", marginBottom: 16, padding: "8px 12px", borderRadius: 10, background: "var(--pedra)", color: "var(--suave)" }}>
                💬 {detalhePedido.observacao}
              </p>
            )}

            {detalhePedido.status === "pendente" ? <AcoesNovo p={detalhePedido} ctx={acoesCtx} /> : <AcoesEmAndamento p={detalhePedido} ctx={acoesCtx} />}
          </div>
        </div>
      )}

      <style>{`
        .card-kanban { box-shadow: 0 1px 2px rgba(15,23,42,0.05); transition: box-shadow 0.15s ease, transform 0.15s ease; }
        .card-kanban:hover { box-shadow: 0 6px 18px rgba(15,23,42,0.10); transform: translateY(-2px); }
        .kanban-grid { display: flex; flex-direction: column; gap: 14px; }
        .kanban-coluna { display: none; flex-direction: column; gap: 8px; }
        .kanban-coluna[data-ativa="true"] { display: flex; }
        .kanban-coluna-header {
          display: flex; align-items: center; justify-content: space-between;
          font-size: 12.5px; font-weight: 800; color: var(--suave); text-transform: uppercase;
          letter-spacing: 0.3px; padding: 0 2px;
        }
        .kanban-coluna-contador {
          background: var(--pedra); color: var(--suave); border-radius: 999px;
          padding: 1px 8px; font-size: 11px;
        }
        .kanban-coluna-lista { display: flex; flex-direction: column; gap: 8px; }
        @media (min-width: 1024px) {
          .pedidos-container { max-width: 1240px !important; }
          /* minmax(190px, 1fr) em vez de minmax(0, 1fr): cada coluna nunca fica mais
             estreita que 190px (o que espremia o cabeçalho do card — preço quebrando
             em duas linhas, código cortado — e os botões "Marcar como pronto"/"Chamar
             motoboy" lado a lado quebravam em 2-3 linhas cada). Se a janela não couber
             as 6 colunas nessa largura mínima, o board rola na horizontal em vez de
             espremer o conteúdo — 190px é o mínimo real pra caber os botões (agora
             empilhados 100% de largura em vez de lado a lado) numa linha só. */
          .kanban-grid { display: grid; grid-template-columns: repeat(6, minmax(190px, 1fr)); gap: 10px; align-items: start; overflow-x: auto; padding-bottom: 4px; }
          .kanban-coluna { display: flex !important; min-width: 190px; }
          .kanban-coluna-lista { max-height: calc(100vh - 260px); overflow-y: auto; padding-right: 4px; }
        }
      `}</style>
    </div>
  )
}