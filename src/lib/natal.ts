// Clima de Natal no app do cliente (aprovado pelo Lucas em 07/12/2026 para entrar às 00:00 de 08/12).
// Liga sozinho de 08/12 até 06/01 (Dia de Reis), pelo horário de Brasília.
// Para conferir antes: abrir o app com ?natal=1 (fica guardado no aparelho; ?natal=0 desliga).
import { useEffect, useState } from "react"
export const NATAL_INICIO = "2026-12-08T00:00:00-03:00"
export const NATAL_FIM = "2027-01-07T00:00:00-03:00"

export function natalAtivo(agora = Date.now()): boolean {
  if (typeof window !== "undefined") {
    const q = new URLSearchParams(window.location.search).get("natal")
    if (q === "1" || q === "0") { try { localStorage.setItem("chego_natal", q) } catch {} }
    let f: string | null = null
    try { f = localStorage.getItem("chego_natal") } catch {}
    if (f === "1") return true
    if (f === "0") return false
  }
  return agora >= Date.parse(NATAL_INICIO) && agora < Date.parse(NATAL_FIM)
}

/** Frase do cartão de Natal conforme o dia (horário de Brasília) */
export function fraseNatal(agora = new Date()): { titulo: string; texto: string } {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora)
  const [a, m, d] = p.split("-").map(Number)
  const hoje = Date.UTC(a, m - 1, d), natal = Date.UTC(a, 11, 25)
  const faltam = Math.round((natal - hoje) / 864e5)
  if (m === 12 && faltam > 1) return { titulo: `Faltam ${faltam} dias pro Natal`, texto: "Ceia, panetone e sobremesa das lojas da cidade, entregues na sua porta." }
  if (m === 12 && faltam === 1) return { titulo: "Amanhã é Natal", texto: "Deixe a ceia por nossa conta: peça das lojas da cidade." }
  if (m === 12 && faltam === 0) return { titulo: "Feliz Natal", texto: "Hoje a cozinha descansa. Peça das lojas da cidade." }
  if (m === 12) return { titulo: "Boas festas", texto: "A virada vem aí. Peça o que vai ter na mesa." }
  return { titulo: "Feliz ano novo", texto: "Obrigado por pedir das lojas da nossa cidade." }
}

/** Liga a decoração de Natal depois de montar a tela (evita diferença entre servidor e aparelho) */
export function useNatal(): boolean {
  const [n, setN] = useState(false)
  useEffect(() => { const id = setTimeout(() => setN(natalAtivo()), 0); return () => clearTimeout(id) }, [])
  return n
}
