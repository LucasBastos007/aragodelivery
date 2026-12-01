"use client"

// Desafio dos Entregadores no admin (01/12/2026). Ranking, filtros, lançamento de pontos positivos e descontos,
// extrato de cada entregador com estorno, desclassificação, conferência de pontualidade, exportação,
// validação final e controle de prêmio pago. Tudo passa por /api/admin/desafio, que confere o login do admin.
// Os pontos não entram no saldo, no repasse nem no saque do motoboy.
import { useCallback, useEffect, useMemo, useState } from "react"
import { categoriaDe, resumir, type Categoria, type Lancamento, type Motivo } from "@/lib/desafioRegras"
import "./desafio-adm.css"

type Linha = {
  motoboy_id: string; nome: string; cidade: string | null; foto: string | null; statusCadastro: string | null
  desclassificado: boolean; entregas: number; noPrazo: number; avaliacoes: number; automaticos: number; manuaisPositivos: number; descontos: number; liquido: number
  categoria: string | null; proxima: string | null; faltam: number; premio: number
  pontos_finais: number | null; categoria_final: string | null; premio_final: number | null; premio_validado_em: string | null; premio_pago_em: string | null; premio_pago_por: string | null
}
type Evento = { id: string; motoboy_id: string | null; acao: string; justificativa: string | null; dados: Record<string, unknown> | null; admin_nome: string | null; criado_em: string }
type Dados = {
  desafio: { id: string; nome: string; inicio: string; fim: string; status: "aberto" | "finalizado"; finalizado_em: string | null; finalizado_por: string | null; regras: { pontos: { entrega: number; pontualidade: number; avaliacao: number }; prazo_apos_coleta_min: number; nota_minima_positiva: number; categorias: Categoria[]; positivos: Motivo[]; negativos: Motivo[] } }
  participantes: Linha[]; lancamentos: Lancamento[]; eventos: Evento[]; conferir: { id: string; codigo: string; motoboy_id: string; entregue_em: string }[]; agora: string
}

const num = (n: number) => n.toLocaleString("pt-BR")
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " às")
const ymd = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10)
const ACOES: Record<string, string> = { desclassificado: "Desclassificou", desclassificacao_revertida: "Reverteu a desclassificação", resultado_validado: "Validou o resultado final", premio_pago: "Marcou o prêmio como pago" }
const COR_CAT: Record<string, string> = { bronze: "#A8652F", prata: "#6B7785", ouro: "#A47A00", diamante: "#1E5BD8" }

export default function DesafioAdmin() {
  const [d, setD] = useState<Dados | null>(null)
  const [erro, setErro] = useState("")
  const [quem, setQuem] = useState("")
  const [busca, setBusca] = useState("")
  const [fCat, setFCat] = useState("")
  const [fCidade, setFCidade] = useState("")
  const [de, setDe] = useState("")
  const [ate, setAte] = useState("")
  const [aberto, setAberto] = useState<string | null>(null)
  const [janela, setJanela] = useState<null | { tipo: "lancar" | "estornar" | "desclassificar" | "reclassificar" | "conferir" | "validar" | "pago"; motoboy_id?: string; lanc?: Lancamento; pedido?: { id: string; codigo: string } }>(null)
  const [toast, setToast] = useState("")

  useEffect(() => { setQuem(localStorage.getItem("desafio_quem") ?? "") }, [])
  const carregar = useCallback((forcar = false) => fetch(`/api/admin/desafio${forcar ? "?sincronizar=1" : ""}`, { credentials: "include", cache: "no-store" })
    .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "Não carregou."); setD(j); setErro("") })
    .catch(e => setErro(e.message)), [])
  useEffect(() => { carregar(true) }, [carregar])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 3500); return () => clearTimeout(t) }, [toast])

  const cats = useMemo(() => d ? [...d.desafio.regras.categorias].sort((a, b) => a.meta - b.meta) : [], [d])
  const cidades = useMemo(() => d ? [...new Set(d.participantes.map(p => p.cidade ?? ""))].sort() : [], [d])

  // Período: recalcula entregas e pontos só com os lançamentos entre as datas. Categoria e prêmio olham o mês inteiro.
  const linhas = useMemo(() => {
    if (!d) return []
    const filtrando = !!(de || ate)
    return d.participantes.map(p => {
      if (!filtrando) return p
      const ls = d.lancamentos.filter(l => l.motoboy_id === p.motoboy_id && (!de || ymd(l.ocorrido_em) >= de) && (!ate || ymd(l.ocorrido_em) <= ate))
      return { ...p, ...resumir(ls), liquidoMes: p.liquido }
    }).filter(p => (!busca || p.nome.toLowerCase().includes(busca.toLowerCase()))
      && (!fCat || (fCat === "nenhuma" ? !p.categoria && !p.desclassificado : fCat === "desclassificado" ? p.desclassificado : p.categoria === fCat))
      && (!fCidade || (p.cidade ?? "") === fCidade))
      .sort((a, b) => b.liquido - a.liquido || a.nome.localeCompare(b.nome))
  }, [d, busca, fCat, fCidade, de, ate])

  if (erro && !d) return <div className="dza"><h1 className="t28">Desafio dos Entregadores</h1><div className="cartao dza-erro">{erro}</div></div>
  if (!d) return <div className="dza"><h1 className="t28">Desafio dos Entregadores</h1><div className="cartao vazio">Carregando…</div></div>

  const des = d.desafio
  const finalizado = des.status === "finalizado"
  const terminou = Date.parse(d.agora) > Date.parse(des.fim)
  const validos = d.participantes.filter(p => !p.desclassificado)
  const porCat = cats.map(c => ({ c, n: validos.filter(p => p.categoria === c.codigo).length }))
  const premioTotal = validos.reduce((t, p) => t + (finalizado ? Number(p.premio_final ?? 0) : p.premio), 0)
  const totalPontos = d.participantes.reduce((t, p) => t + p.liquido, 0)
  const totalEntregas = d.participantes.reduce((t, p) => t + p.entregas, 0)
  const sel = aberto ? d.participantes.find(p => p.motoboy_id === aberto) ?? null : null
  const nomeDe = (id: string | null) => d.participantes.find(p => p.motoboy_id === id)?.nome ?? ""
  const catNome = (c: string | null) => cats.find(x => x.codigo === c)?.nome ?? (c === "desclassificado" ? "Desclassificado" : "Nenhuma")

  function exportar() {
    const cab = ["Posição", "Entregador", "Cidade", "Entregas válidas", "No prazo", "Avaliações positivas", "Pontos automáticos", "Pontos manuais", "Pontos descontados", "Pontuação líquida", "Categoria", "Pontos para a próxima", "Prêmio estimado", "Desclassificado", "Prêmio validado", "Prêmio pago em"]
    const lin = linhas.map((p, i) => [i + 1, p.nome, p.cidade ?? "", p.entregas, p.noPrazo, p.avaliacoes, p.automaticos, p.manuaisPositivos, p.descontos, p.liquido, p.desclassificado ? "Desclassificado" : catNome(p.categoria), p.proxima ? p.faltam : "", String(p.premio.toFixed(2)).replace(".", ","), p.desclassificado ? "Sim" : "Não", p.premio_final != null ? String(Number(p.premio_final).toFixed(2)).replace(".", ",") : "", p.premio_pago_em ? dataHora(p.premio_pago_em) : ""])
    const ext = d!.lancamentos.map(l => [dataHora(l.ocorrido_em), nomeDe(l.motoboy_id), l.motivo, l.pedido_codigo ?? "", l.pontos, l.origem === "automatico" ? "Automático" : "Manual", l.justificativa ?? "", l.admin_nome ?? "", dataHora(l.criado_em)])
    const csv = (rows: (string | number)[][]) => rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n")
    const texto = csv([cab, ...lin]) + "\r\n\r\n" + csv([["Data da ocorrência", "Entregador", "Motivo", "Pedido", "Pontos", "Origem", "Justificativa", "Lançado por", "Registrado em"], ...ext])
    const url = URL.createObjectURL(new Blob(["﻿" + texto], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a"); a.href = url; a.download = `desafio-entregadores-${ymd(d!.agora)}.csv`; a.click(); URL.revokeObjectURL(url)
  }

  return (
    <div className="dza">
      <div className="dza-topo">
        <div>
          <h1 className="t28">Desafio dos Entregadores</h1>
          <p className="mut">{des.nome}: de {new Date(des.inicio).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} a {new Date(des.fim).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} às 23h59.{" "}
            {finalizado ? `Resultado validado por ${des.finalizado_por} em ${dataHora(des.finalizado_em!)}.` : terminou ? "Período encerrado, falta validar o resultado." : "Em andamento. Os pontos automáticos são contados a cada 10 minutos."}</p>
        </div>
        <label className="campo dza-quem"><span>Quem está lançando</span>
          <input value={quem} maxLength={60} placeholder="Seu nome" onChange={e => { setQuem(e.target.value); localStorage.setItem("desafio_quem", e.target.value) }} />
        </label>
      </div>

      <div className="kpis4">
        <div className="cartao kpi2"><small>Entregadores no desafio</small><b>{num(d.participantes.length)}</b><span className="mut t12">{num(d.participantes.filter(p => p.desclassificado).length)} desclassificados</span></div>
        <div className="cartao kpi2"><small>Entregas que pontuaram</small><b>{num(totalEntregas)}</b><span className="mut t12">{num(totalPontos)} pontos no total</span></div>
        <div className="cartao kpi2"><small>{finalizado ? "Prêmios validados" : "Prêmios estimados"}</small><b>{brl(premioTotal)}</b><span className="mut t12">{finalizado ? `${num(validos.filter(p => p.premio_pago_em).length)} já pagos` : "não entra no saldo de ninguém"}</span></div>
        <div className="cartao kpi2 dza-cats">
          <small>Por categoria</small>
          <div>{porCat.map(({ c, n }) => <span key={c.codigo} style={{ color: COR_CAT[c.codigo] }}><b>{n}</b> {c.nome}</span>)}</div>
        </div>
      </div>

      <div className="cartao dza-filtros">
        <label className="campo"><span>Entregador</span><input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar pelo nome" /></label>
        <label className="campo"><span>Categoria</span>
          <select value={fCat} onChange={e => setFCat(e.target.value)}>
            <option value="">Todas</option>{cats.map(c => <option key={c.codigo} value={c.codigo}>{c.nome}</option>)}<option value="nenhuma">Sem categoria</option><option value="desclassificado">Desclassificados</option>
          </select></label>
        <label className="campo"><span>Cidade</span>
          <select value={fCidade} onChange={e => setFCidade(e.target.value)}>
            <option value="">Todas</option>{cidades.map(c => <option key={c} value={c}>{c || "Sem cidade fixa"}</option>)}
          </select></label>
        <label className="campo"><span>De</span><input type="date" value={de} min={ymd(des.inicio)} max={ymd(des.fim)} onChange={e => setDe(e.target.value)} /></label>
        <label className="campo"><span>Até</span><input type="date" value={ate} min={ymd(des.inicio)} max={ymd(des.fim)} onChange={e => setAte(e.target.value)} /></label>
      </div>

      <div className="dza-acoes">
        {!finalizado && <button className="btn btn-p" onClick={() => setJanela({ tipo: "lancar" })}>Lançar pontos</button>}
        <button className="btn btn-s" onClick={exportar}>Exportar para Excel</button>
        <button className="btn btn-s" onClick={() => carregar(true).then(() => setToast("Pontos atualizados."))}>Atualizar agora</button>
        {!finalizado && <button className="btn btn-g" disabled={!terminou} title={terminou ? "" : "Libera depois de 31/12 às 23h59"} onClick={() => setJanela({ tipo: "validar" })}>Validar resultado final</button>}
      </div>
      {(de || ate) && <p className="mut t14 dza-obs">Entregas e pontos da tabela mostram só o período escolhido. Categoria e prêmio continuam olhando o mês inteiro.</p>}

      <div className="cartao dza-tabela">
        <table className="tabela">
          <thead><tr><th>#</th><th>Entregador</th><th>Cidade</th><th className="n">Entregas</th><th className="n">No prazo</th><th className="n">Avaliações</th><th className="n">Automáticos</th><th className="n">Manuais</th><th className="n">Descontos</th><th className="n">Líquido</th><th>Categoria</th><th className="n">Falta para a próxima</th><th className="n">Prêmio</th><th></th></tr></thead>
          <tbody>
            {linhas.length === 0 && <tr><td colSpan={14} className="vazio">Ninguém com esses filtros.</td></tr>}
            {linhas.map((p, i) => (
              <tr key={p.motoboy_id} className={p.desclassificado ? "dza-desc" : ""} onClick={() => setAberto(p.motoboy_id)}>
                <td className="num mut">{i + 1}</td>
                <td><b>{p.nome}</b>{p.statusCadastro && p.statusCadastro !== "ativo" && <span className="selo cinza dza-sm">cadastro {p.statusCadastro}</span>}</td>
                <td className="mut">{p.cidade ?? "Sem cidade fixa"}</td>
                <td className="num n">{num(p.entregas)}</td><td className="num n">{num(p.noPrazo)}</td><td className="num n">{num(p.avaliacoes)}</td>
                <td className="num n">{num(p.automaticos)}</td><td className="num n">{num(p.manuaisPositivos)}</td><td className="num n dza-neg">{p.descontos ? `-${num(p.descontos)}` : "0"}</td>
                <td className="num n"><b>{num(p.liquido)}</b></td>
                <td>{p.desclassificado ? <span className="selo vermelho">Desclassificado</span> : p.categoria ? <span className="selo" style={{ background: "#EEF3FF", color: COR_CAT[p.categoria] }}>{catNome(p.categoria)}</span> : <span className="mut">Nenhuma</span>}</td>
                <td className="num n mut">{p.desclassificado ? "" : p.proxima ? `${num(p.faltam)} para ${catNome(p.proxima)}` : "Categoria máxima"}</td>
                <td className="num n">{brl(finalizado ? Number(p.premio_final ?? 0) : p.premio)}{finalizado && Number(p.premio_final) > 0 && <div className="t12">{p.premio_pago_em ? <span className="selo verde">pago</span> : <span className="selo amarelo">a pagar</span>}</div>}</td>
                <td><button className="btn btn-l" onClick={e => { e.stopPropagation(); setAberto(p.motoboy_id) }}>Ver extrato</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {d.conferir.length > 0 && !finalizado && (
        <div className="cartao dza-bloco">
          <h2 className="t20">Pontualidade a conferir</h2>
          <p className="mut t14">Entregas sem o horário de coleta registrado. Sem esse dado o sistema não dá nem tira o bônus. Confira e libere se a entrega foi no prazo.</p>
          {d.conferir.map(p => (
            <div key={p.id} className="dza-conf"><span><b>#{p.codigo}</b> {nomeDe(p.motoboy_id)}, entregue em {dataHora(p.entregue_em)}</span>
              <button className="btn btn-s" onClick={() => setJanela({ tipo: "conferir", pedido: { id: p.id, codigo: p.codigo } })}>Liberar bônus</button></div>
          ))}
        </div>
      )}

      {d.eventos.length > 0 && (
        <div className="cartao dza-bloco">
          <h2 className="t20">Registro da administração</h2>
          {d.eventos.slice(0, 30).map(e => (
            <div key={e.id} className="dza-ev"><b>{e.admin_nome}</b> {ACOES[e.acao]?.toLowerCase() ?? e.acao}{e.motoboy_id ? ` (${nomeDe(e.motoboy_id)})` : ""}, {dataHora(e.criado_em)}{e.justificativa ? `: ${e.justificativa}` : ""}</div>
          ))}
        </div>
      )}

      {sel && <Extrato d={d} p={sel} catNome={catNome} finalizado={finalizado} fechar={() => setAberto(null)}
        acao={(tipo, extra) => setJanela({ tipo, motoboy_id: sel.motoboy_id, ...extra })} />}

      {janela && <Janela d={d} janela={janela} quem={quem} fechar={() => setJanela(null)} pronto={msg => { setJanela(null); setToast(msg); carregar() }} />}
      <div className={`toast ${toast ? "on" : ""}`} role="status">{toast}</div>
    </div>
  )
}

function Extrato({ d, p, catNome, finalizado, fechar, acao }: { d: Dados; p: Linha; catNome: (c: string | null) => string; finalizado: boolean; fechar: () => void; acao: (t: "lancar" | "estornar" | "desclassificar" | "reclassificar" | "pago", extra?: { lanc?: Lancamento }) => void }) {
  const ls = d.lancamentos.filter(l => l.motoboy_id === p.motoboy_id).sort((a, b) => b.ocorrido_em.localeCompare(a.ocorrido_em))
  const estornados = new Set(ls.filter(l => l.estorna_id).map(l => l.estorna_id))
  const c = categoriaDe(p.liquido, d.desafio.regras.categorias)
  return (
    <div className="dza-fundo" onClick={fechar}>
      <aside className="dza-gaveta" onClick={e => e.stopPropagation()} aria-label={`Extrato de ${p.nome}`}>
        <div className="dza-g-topo">
          <div><h2 className="t20">{p.nome}</h2><p className="mut t14">{num(p.liquido)} pontos, {p.desclassificado ? "desclassificado" : catNome(c.atual?.codigo ?? null).toLowerCase()}{!p.desclassificado && c.proxima ? `, faltam ${num(c.faltam)} para ${c.proxima.nome}` : ""}</p></div>
          <button className="btn btn-l" onClick={fechar}>Fechar</button>
        </div>
        <div className="dza-g-acoes">
          {!finalizado && <button className="btn btn-p" onClick={() => acao("lancar")}>Lançar pontos</button>}
          {!finalizado && (p.desclassificado
            ? <button className="btn btn-s" onClick={() => acao("reclassificar")}>Reverter desclassificação</button>
            : <button className="btn btn-s" onClick={() => acao("desclassificar")}>Desclassificar</button>)}
          {finalizado && Number(p.premio_final) > 0 && !p.premio_pago_em && <button className="btn btn-v" onClick={() => acao("pago")}>Marcar prêmio como pago</button>}
          {p.premio_pago_em && <span className="selo verde">Prêmio pago em {dataHora(p.premio_pago_em)} por {p.premio_pago_por}</span>}
        </div>
        <div className="dza-g-lista">
          {ls.length === 0 && <p className="vazio">Nenhum ponto ainda.</p>}
          {ls.map(l => (
            <div key={l.id} className={`dza-l ${estornados.has(l.id) ? "riscado" : ""}`}>
              <div className="dza-l-t">
                <b>{l.motivo}</b>
                <span className="mut t12">{dataHora(l.ocorrido_em)}{l.pedido_codigo ? `, pedido #${l.pedido_codigo}` : ""}, {l.origem === "automatico" ? "automático" : `manual, por ${l.admin_nome}`}{l.retroativo ? ", contagem retroativa" : ""}{l.origem === "manual" ? `, registrado em ${dataHora(l.criado_em)}` : ""}</span>
                {l.justificativa && <span className="dza-just">{l.justificativa}</span>}
              </div>
              <div className={`num dza-l-p ${l.pontos > 0 ? "dza-pos" : "dza-neg"}`}>{l.pontos > 0 ? "+" : ""}{num(l.pontos)}</div>
              {!finalizado && l.tipo !== "estorno" && !estornados.has(l.id) && <button className="btn btn-l" onClick={() => acao("estornar", { lanc: l })}>Estornar</button>}
              {estornados.has(l.id) && <span className="selo cinza">estornado</span>}
            </div>
          ))}
        </div>
      </aside>
    </div>
  )
}

function Janela({ d, janela, quem, fechar, pronto }: { d: Dados; janela: { tipo: string; motoboy_id?: string; lanc?: Lancamento; pedido?: { id: string; codigo: string } }; quem: string; fechar: () => void; pronto: (msg: string) => void }) {
  const regras = d.desafio.regras
  const [moto, setMoto] = useState(janela.motoboy_id ?? "")
  const [sinal, setSinal] = useState<"pos" | "neg">("pos")
  const [codigo, setCodigo] = useState("")
  const [pontos, setPontos] = useState("")
  const [data, setData] = useState(() => { const h = ymd(d.agora); return h > ymd(d.desafio.fim) ? ymd(d.desafio.fim) : h < ymd(d.desafio.inicio) ? ymd(d.desafio.inicio) : h })
  const [hora, setHora] = useState("")
  const [pedido, setPedido] = useState("")
  const [just, setJust] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState("")
  const motivos = sinal === "pos" ? regras.positivos : regras.negativos
  const motivo = motivos.find(m => m.codigo === codigo)
  const nome = d.participantes.find(p => p.motoboy_id === moto)?.nome ?? ""

  const titulo = { lancar: "Lançar pontos", estornar: "Estornar lançamento", desclassificar: `Desclassificar ${nome}`, reclassificar: `Reverter a desclassificação de ${nome}`, conferir: `Liberar bônus de pontualidade do pedido #${janela.pedido?.codigo}`, validar: "Validar resultado final", pago: `Marcar prêmio de ${nome} como pago` }[janela.tipo]
  const precisaJust = janela.tipo === "estornar" || janela.tipo === "desclassificar" || janela.tipo === "reclassificar" || (janela.tipo === "lancar" && motivo?.pontos == null)

  async function enviar() {
    setErro("")
    if (quem.trim().length < 2) return setErro("Escreva seu nome em \"Quem está lançando\", no alto da página.")
    if (precisaJust && just.trim().length < 5) return setErro("Escreva a justificativa.")
    const corpo: Record<string, unknown> = { admin_nome: quem, justificativa: just }
    if (janela.tipo === "lancar") Object.assign(corpo, { acao: "lancar", motoboy_id: moto, codigo, pontos: Number(pontos.replace(/\D/g, "")), data, hora, pedido })
    if (janela.tipo === "estornar") Object.assign(corpo, { acao: "estornar", lancamento_id: janela.lanc?.id })
    if (janela.tipo === "desclassificar" || janela.tipo === "reclassificar") Object.assign(corpo, { acao: janela.tipo, motoboy_id: moto })
    if (janela.tipo === "conferir") Object.assign(corpo, { acao: "conferir_pontualidade", pedido_id: janela.pedido?.id })
    if (janela.tipo === "validar") Object.assign(corpo, { acao: "validar" })
    if (janela.tipo === "pago") Object.assign(corpo, { acao: "marcar_pago", motoboy_id: moto })
    setEnviando(true)
    const r = await fetch("/api/admin/desafio", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) }).catch(() => null)
    const j = await r?.json().catch(() => ({})) ?? {}
    setEnviando(false)
    if (!r?.ok) return setErro(j.error || "Não foi possível salvar. Confira a internet e tente de novo.")
    pronto({ lancar: "Pontos lançados.", estornar: "Lançamento estornado.", desclassificar: "Entregador desclassificado.", reclassificar: "Desclassificação revertida.", conferir: "Bônus liberado.", validar: "Resultado validado.", pago: "Prêmio marcado como pago." }[janela.tipo] ?? "Salvo.")
  }

  return (
    <div className="dza-fundo dza-sobre" onClick={fechar}>
      <div className="dza-janela" role="dialog" aria-modal="true" aria-label={titulo} onClick={e => e.stopPropagation()}>
        <h2 className="t20">{titulo}</h2>
        {janela.tipo === "lancar" && <>
          <label className="campo"><span>Entregador</span>
            <select value={moto} onChange={e => setMoto(e.target.value)}><option value="">Escolha</option>
              {[...d.participantes].sort((a, b) => a.nome.localeCompare(b.nome)).map(p => <option key={p.motoboy_id} value={p.motoboy_id}>{p.nome}</option>)}</select></label>
          <div className="dza-sinal">
            <button aria-pressed={sinal === "pos"} onClick={() => { setSinal("pos"); setCodigo("") }}>Pontos positivos</button>
            <button aria-pressed={sinal === "neg"} onClick={() => { setSinal("neg"); setCodigo("") }}>Desconto</button>
          </div>
          <div className="motivos">
            {motivos.map(m => <button key={m.codigo} aria-pressed={codigo === m.codigo} onClick={() => setCodigo(m.codigo)}>
              <span>{m.nome}</span><b className={sinal === "pos" ? "dza-pos" : "dza-neg"}>{m.pontos == null ? "você define" : `${m.pontos > 0 ? "+" : ""}${m.pontos}`}</b></button>)}
          </div>
          {motivo?.pontos == null && codigo && <label className="campo"><span>Quantos pontos {sinal === "neg" ? "descontar" : "dar"}</span><input inputMode="numeric" value={pontos} onChange={e => setPontos(e.target.value.replace(/\D/g, "").slice(0, 6))} /></label>}
          <div className="dza-2">
            <label className="campo"><span>Data da ocorrência</span><input type="date" value={data} min={ymd(d.desafio.inicio)} max={ymd(d.desafio.fim)} onChange={e => setData(e.target.value)} /></label>
            <label className="campo"><span>Hora (se souber)</span><input type="time" value={hora} onChange={e => setHora(e.target.value)} /></label>
          </div>
          <label className="campo"><span>Pedido (se tiver)</span><input value={pedido} maxLength={8} placeholder="Ex.: HVG25H" onChange={e => setPedido(e.target.value.toUpperCase())} /></label>
        </>}
        {janela.tipo === "estornar" && janela.lanc && <p className="t14">{janela.lanc.motivo}, {dataHora(janela.lanc.ocorrido_em)}: <b>{janela.lanc.pontos > 0 ? "+" : ""}{num(janela.lanc.pontos)}</b>. O lançamento continua no extrato e um estorno de {janela.lanc.pontos > 0 ? "-" : "+"}{num(Math.abs(janela.lanc.pontos))} é registrado.</p>}
        {janela.tipo === "desclassificar" && <p className="t14">Os pontos continuam no extrato, mas ele sai das categorias e não recebe prêmio. Dá para reverter depois.</p>}
        {janela.tipo === "validar" && <p className="t14">Grava os pontos, a categoria e o prêmio de cada entregador e encerra o desafio. Depois disso não dá para lançar nem estornar pontos. O prêmio não entra no saldo do app: o pagamento é feito por fora e marcado aqui.</p>}
        {janela.tipo === "pago" && <p className="t14">Só marca no controle do desafio. Nenhum valor entra ou sai do saldo do motoboy no app.</p>}
        {janela.tipo !== "validar" && janela.tipo !== "pago" && <label className="campo"><span>Justificativa{precisaJust ? "" : " (opcional)"}</span><textarea value={just} maxLength={1000} onChange={e => setJust(e.target.value)} /></label>}
        {erro && <p className="dza-erro-t">{erro}</p>}
        <div className="dza-j-botoes">
          <button className="btn btn-s" onClick={fechar}>Cancelar</button>
          <button className="btn btn-p" disabled={enviando || (janela.tipo === "lancar" && (!moto || !codigo))} onClick={enviar}>{enviando ? "Salvando…" : { lancar: "Lançar pontos", estornar: "Estornar", desclassificar: "Desclassificar", reclassificar: "Reverter", conferir: "Liberar bônus", validar: "Validar resultado", pago: "Marcar como pago" }[janela.tipo]}</button>
        </div>
      </div>
    </div>
  )
}
