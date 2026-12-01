"use client"

// Desafio de Dezembro no app do entregador (01/12/2026). Somente consulta: pontos, categoria, prêmio estimado,
// quanto falta, extrato e regras. Os dados vêm de /api/motoboy/desafio, que só devolve o próprio motoboy.
import { useEffect, useState } from "react"
import "./desafio.css"

type Cat = { codigo: string; nome: string; meta: number; premio: number }
type Motivo = { codigo: string; nome: string; pontos: number | null }
type Item = { id: string; ocorrido_em: string; motivo: string; pedido: string | null; pontos: number; origem: "automatico" | "manual"; justificativa: string | null; estorno: boolean }
type Dados = {
  desafio: null | { nome: string; inicio: string; fim: string; status: string; regras: { pontos: { entrega: number; pontualidade: number; avaliacao: number }; prazo_apos_coleta_min: number; nota_minima_positiva: number; categorias: Cat[]; positivos: Motivo[]; negativos: Motivo[] } }
  participa: boolean; desclassificado: boolean; final: null | { pontos: number; categoria: string | null; premio: number; pago: boolean }
  resumo: { entregas: number; noPrazo: number; avaliacoes: number; automaticos: number; manuaisPositivos: number; descontos: number; liquido: number }
  categoria: string | null; proxima: string | null; faltam: number; premio: number
  extrato: Item[]; avisos: { id: string; titulo: string; corpo: string; criado_em: string; lido_em: string | null }[]; agora: string
}

const num = (n: number) => n.toLocaleString("pt-BR")
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const pts = (n: number) => `${num(n)} ${Math.abs(n) === 1 ? "ponto" : "pontos"}`
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " às")
const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" })

// Cores de cada medalha (desenhadas, sem emoji)
const METAL: Record<string, [string, string]> = { bronze: ["#C07A45", "#8A4E24"], prata: ["#B9C3CF", "#7C8896"], ouro: ["#F2C230", "#B68A0E"], diamante: ["#7FD3FF", "#1E5BD8"] }

function Medalha({ codigo, tam = 44, apagada = false }: { codigo: string | null; tam?: number; apagada?: boolean }) {
  const [a, b] = codigo && METAL[codigo] ? METAL[codigo] : ["#C9D6EE", "#93A6C9"]
  const id = `m-${codigo ?? "x"}-${tam}`
  return (
    <svg width={tam} height={tam} viewBox="0 0 48 48" aria-hidden style={{ opacity: apagada ? .35 : 1, flex: "none" }}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient></defs>
      <path d="M15 2h7l4 12h-7zM33 2h-7l-4 12h7z" fill="#1E5BD8" opacity=".85" />
      <circle cx="24" cy="30" r="15" fill={`url(#${id})`} />
      <circle cx="24" cy="30" r="11" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="1.5" />
      {codigo === "diamante"
        ? <path d="M18 27h12l-6 9z M18 27l3-4h6l3 4" fill="#fff" fillOpacity=".9" />
        : <path d="m24 23 2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7-3.4-3.3 4.7-.7z" fill="#fff" fillOpacity=".9" />}
    </svg>
  )
}

function Trofeu() {
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden>
      <path d="M20 8h24v14a12 12 0 0 1-24 0z" fill="#F2C230" />
      <path d="M20 12h-7a8 8 0 0 0 9 11M44 12h7a8 8 0 0 1-9 11" fill="none" stroke="#F2C230" strokeWidth="3.5" />
      <path d="M29 33h6v9h-6z" fill="#D9A90F" /><rect x="21" y="42" width="22" height="6" rx="2" fill="#0B3B9E" /><rect x="17" y="48" width="30" height="7" rx="2" fill="#1E5BD8" />
      <path d="m32 13 1.8 3.7 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6z" fill="#fff" />
    </svg>
  )
}

export default function DesafioMotoboy() {
  const [d, setD] = useState<Dados | null>(null)
  const [erro, setErro] = useState("")
  const [aba, setAba] = useState<"extrato" | "regras">("extrato")

  useEffect(() => {
    let vivo = true
    const carregar = () => fetch("/api/motoboy/desafio", { credentials: "include", cache: "no-store" })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "Não carregou."); return j })
      .then(j => { if (!vivo) return; setD(j); setErro(""); if (j.avisos?.some((a: { lido_em: string | null }) => !a.lido_em)) fetch("/api/motoboy/desafio", { method: "POST", credentials: "include" }) })
      .catch(e => vivo && setErro(e.message))
    carregar()
    const t = setInterval(carregar, 60_000)
    return () => { vivo = false; clearInterval(t) }
  }, [])

  if (erro && !d) return <div className="mb-pagina dz"><h1 className="t28">Desafio</h1><p className="dz-aviso">{erro}</p></div>
  if (!d) return <div className="mb-pagina dz"><h1 className="t28">Desafio</h1><div className="dz-carregando" /></div>
  if (!d.desafio) return <div className="mb-pagina dz"><h1 className="t28">Desafio</h1><p className="dz-aviso">Nenhum desafio em andamento agora.</p></div>

  const { desafio: des, resumo: r } = d
  const cats = [...des.regras.categorias].sort((a, b) => a.meta - b.meta)
  const atual = cats.find(c => c.codigo === d.categoria) ?? null
  const proxima = cats.find(c => c.codigo === d.proxima) ?? null
  const maxima = cats[cats.length - 1]
  const encerrado = des.status === "finalizado" || Date.parse(d.agora) > Date.parse(des.fim)
  const diasRestantes = Math.max(0, Math.ceil((Date.parse(des.fim) - Date.parse(d.agora)) / 86_400_000))
  const base = atual?.meta ?? 0
  const alvo = proxima?.meta ?? maxima.meta
  const progresso = proxima ? Math.max(0, Math.min(1, (r.liquido - base) / (alvo - base))) : 1
  const naoLidos = d.avisos.filter(a => !a.lido_em)

  let frase: string
  if (d.desclassificado) frase = "Você foi desclassificado deste desafio pela administração. Os pontos continuam no extrato para consulta."
  else if (d.final) frase = d.final.premio > 0 ? `Resultado validado: categoria ${cats.find(c => c.codigo === d.final!.categoria)?.nome} e prêmio de ${brl(d.final.premio)}${d.final.pago ? ", já pago." : ". O pagamento é feito pela equipe Chegô."}` : "Resultado validado. Desta vez você não alcançou uma categoria. No próximo desafio a gente conta com você."
  else if (!atual) frase = `Você ainda não alcançou uma categoria. Continue realizando suas entregas com qualidade e pontualidade. Faltam ${pts(d.faltam)} para o ${proxima?.nome}.`
  else if (!proxima) frase = `Você alcançou a categoria máxima do ${des.nome}. Mantenha o ritmo até o fim do mês.`
  else frase = `Faltam ${pts(d.faltam)} para a categoria ${proxima.nome}.`

  return (
    <div className="mb-pagina dz">
      <header className="dz-topo">
        <Trofeu />
        <div>
          <h1 className="dz-titulo">{des.nome}</h1>
          <p className="dz-periodo">{dia(des.inicio)} a {dia(des.fim)}{encerrado ? ", encerrado" : diasRestantes === 1 ? ", termina hoje" : `, faltam ${diasRestantes} dias`}</p>
        </div>
      </header>

      {naoLidos.length > 0 && (
        <div className="dz-avisos">
          {naoLidos.slice(0, 3).map(a => <div key={a.id}><b>{a.titulo}</b><span>{a.corpo}</span></div>)}
        </div>
      )}

      <section className={`dz-placar ${d.categoria ?? "sem"}`}>
        <div className="dz-placar-linha">
          <Medalha codigo={d.desclassificado ? null : d.categoria} tam={64} apagada={!d.categoria || d.desclassificado} />
          <div>
            <div className="dz-pontos">{num(r.liquido)}</div>
            <div className="dz-pontos-r">pontos no desafio</div>
          </div>
        </div>
        <div className="dz-cat">
          <div><span>Categoria</span><b>{d.desclassificado ? "Desclassificado" : atual?.nome ?? "Nenhuma ainda"}</b></div>
          <div><span>Prêmio estimado</span><b>{brl(d.final ? d.final.premio : d.premio)}</b></div>
        </div>
        {!d.desclassificado && (
          <div className="dz-barra-caixa">
            <div className="dz-barra"><i style={{ width: `${Math.round(progresso * 100)}%` }} /></div>
            <div className="dz-barra-leg"><span>{atual ? atual.nome : "Início"}</span><span>{proxima ? `${proxima.nome}, ${num(proxima.meta)}` : "Categoria máxima"}</span></div>
          </div>
        )}
        <p className="dz-frase">{frase}</p>
      </section>

      <section className="dz-numeros">
        <div><b>{num(r.entregas)}</b><span>entregas válidas</span></div>
        <div><b>{num(r.noPrazo)}</b><span>dentro do prazo</span></div>
        <div><b>{num(r.avaliacoes)}</b><span>avaliações positivas</span></div>
        <div><b className="pos">+{num(r.automaticos + r.manuaisPositivos)}</b><span>pontos ganhos</span></div>
        <div><b className={r.descontos ? "neg" : ""}>{r.descontos ? `-${num(r.descontos)}` : "0"}</b><span>pontos descontados</span></div>
        <div><b>{num(r.manuaisPositivos)}</b><span>bônus da equipe</span></div>
      </section>

      <section className="dz-escada" aria-label="Categorias">
        {cats.map(c => {
          const chegou = !d.desclassificado && r.liquido >= c.meta
          return (
            <div key={c.codigo} className={`dz-degrau ${chegou ? "ok" : ""} ${c.codigo === d.categoria ? "atual" : ""}`}>
              <Medalha codigo={c.codigo} tam={36} apagada={!chegou} />
              <div className="dz-degrau-t"><b>{c.nome}</b><span>{num(c.meta)} pontos</span></div>
              <div className="dz-degrau-p">{brl(c.premio)}</div>
            </div>
          )
        })}
        <p className="dz-nota">O prêmio não acumula: vale só a maior categoria alcançada no fim do mês. Os valores são estimados até a validação final da equipe Chegô.</p>
      </section>

      <div className="dz-abas" role="tablist">
        <button role="tab" aria-selected={aba === "extrato"} className={aba === "extrato" ? "on" : ""} onClick={() => setAba("extrato")}>Extrato</button>
        <button role="tab" aria-selected={aba === "regras"} className={aba === "regras" ? "on" : ""} onClick={() => setAba("regras")}>Regras</button>
      </div>

      {aba === "extrato" ? (
        <section className="dz-extrato">
          {d.extrato.length === 0 && <p className="dz-vazio">Seus pontos aparecem aqui a cada entrega concluída.</p>}
          {d.extrato.map(l => (
            <div key={l.id} className={`dz-lin ${l.estorno ? "estorno" : ""}`}>
              <div className="dz-lin-t">
                <b>{l.motivo}</b>
                <span>{quando(l.ocorrido_em)}{l.pedido ? `, pedido ${l.pedido}` : ""}, {l.origem === "automatico" ? "automático" : "lançado pela equipe"}</span>
                {l.justificativa && <em>{l.justificativa}</em>}
              </div>
              <div className={`dz-lin-p ${l.pontos > 0 ? "pos" : "neg"}`}>{l.pontos > 0 ? "+" : ""}{num(l.pontos)}</div>
            </div>
          ))}
        </section>
      ) : (
        <section className="dz-regras">
          <h2>Como ganhar pontos</h2>
          <ul>
            <li><span>Entrega concluída</span><b className="pos">+{des.regras.pontos.entrega}</b></li>
            <li><span>Entrega dentro do prazo (até {des.regras.prazo_apos_coleta_min} min depois de coletar na loja)</span><b className="pos">+{des.regras.pontos.pontualidade}</b></li>
            <li><span>Avaliação positiva do cliente ({des.regras.nota_minima_positiva} ou 5 estrelas)</span><b className="pos">+{des.regras.pontos.avaliacao}</b></li>
            {des.regras.positivos.filter(m => m.pontos != null).map(m => <li key={m.codigo}><span>{m.nome}</span><b className="pos">+{m.pontos}</b></li>)}
          </ul>
          <h2>O que tira pontos</h2>
          <ul>
            {des.regras.negativos.filter(m => m.pontos != null).map(m => <li key={m.codigo}><span>{m.nome}</span><b className="neg">{m.pontos}</b></li>)}
          </ul>
          <h2>Bom saber</h2>
          <p>Pedido cancelado não conta ponto. Os descontos são lançados pela equipe Chegô, sempre com o motivo, e aparecem no seu extrato.</p>
          <p>Os pontos do desafio não mexem no seu saldo, nos seus ganhos nem nos repasses.</p>
          <p>Contam as entregas de {dia(des.inicio)} até {dia(des.fim)} às 23h59. O prazo é generoso de propósito: segurança vem antes de pressa, sem correr no trânsito.</p>
        </section>
      )}
    </div>
  )
}
