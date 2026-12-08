"use client"

// Detalhes de Natal fora da abertura (proposta de 05/12/2026, aguardando OK do Lucas).
// NeveChegada: quando a abertura termina, cai um pouco de neve por cima do app e some sozinha.
// PresenteCaindo: na página da loja, depois de um tempo, um presentinho desce balançando; quem
// tocar nele vê ele abrir com faíscas e um "Feliz Natal" com uma frase de família (muda a cada toque).
// Desde 08/12 cai também no início, uma vez a cada entrada no app. Não dá prêmio nem desconto.
// Os dois só aparecem no período do Natal (lib/natal.ts) e não bloqueiam toque no app.

import { useEffect, useRef, useState } from "react"
import { natalAtivo } from "@/lib/natal"
import Presente3D from "@/components/Presente3D"

export function NeveChegada({ duracao = 7000 }: { duracao?: number }) {
  const [vivo, setVivo] = useState(false)
  const tela = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    if (!natalAtivo() || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const id = setTimeout(() => setVivo(true), 0)
    return () => clearTimeout(id)
  }, [])
  useEffect(() => {
    if (!vivo) return
    const cv = tela.current; if (!cv) return
    const ctx = cv.getContext("2d"); if (!ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    const W = cv.clientWidth, H = cv.clientHeight
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const fl = document.createElement("canvas"); fl.width = fl.height = 32
    const g = fl.getContext("2d")!, gr = g.createRadialGradient(16, 16, 0, 16, 16, 16)
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(.45, "rgba(240,246,252,.95)"); gr.addColorStop(.72, "rgba(150,172,200,.55)"); gr.addColorStop(1, "rgba(150,172,200,0)") // borda azulada pra aparecer no fundo branco
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32)
    const flocos = Array.from({ length: 70 }, () => { const z = Math.random(); return { x: Math.random() * W, y: Math.random() * H * .8 - H * .3, r: 1.5 + z * 3.5, v: 40 + z * 70, d: Math.random() * 6, z } })
    const t0 = performance.now(); let ult = t0, raf = 0
    const quadro = (agora: number) => {
      const t = agora - t0, dt = Math.min(.05, (agora - ult) / 1000); ult = agora
      ctx.clearRect(0, 0, W, H)
      const fade = Math.min(1, t / 600) * (t > duracao - 1500 ? Math.max(0, (duracao - t) / 1500) : 1)
      for (const f of flocos) {
        f.y += f.v * dt; f.d += dt
        ctx.globalAlpha = fade * (.55 + f.z * .45)
        const r = f.r * 1.6, x = f.x + Math.sin(f.d * (1 + f.z)) * 12
        ctx.drawImage(fl, x - r, f.y - r, r * 2, r * 2)
      }
      if (t < duracao) raf = requestAnimationFrame(quadro); else setVivo(false)
    }
    raf = requestAnimationFrame(quadro)
    return () => cancelAnimationFrame(raf)
  }, [vivo, duracao])
  if (!vivo) return null
  return <canvas ref={tela} aria-hidden="true" style={{ position: "fixed", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 60 }} />
}

// Frases do presente (08/12/2026, pedido do Lucas): família, alegria, mesa cheia.
// Cada toque mostra a próxima de uma fila embaralhada guardada no celular, então não repete
// até passar por todas.
const FRASES_NATAL = [
  "Que a sua mesa fique cheia de gente que você ama.",
  "O melhor presente é ter a família por perto.",
  "Natal é casa cheia, risada alta e prato repetido.",
  "Que não falte abraço apertado nessas festas.",
  "Liga pra quem você ama. Saudade também se resolve no Natal.",
  "Que a alegria das crianças contagie a casa inteira.",
  "Tem coisa melhor que reunir a família em volta da mesa?",
  "Que o ano novo chegue leve e cheio de motivos pra sorrir.",
  "Família é onde a gente sempre tem lugar.",
  "Que nunca falte pão na mesa nem amor em casa.",
  "Natal bom é aquele com cheiro de comida e barulho de família.",
  "Agradeça hoje por quem está do seu lado.",
  "Que a sua casa seja sempre lugar de paz e de encontro.",
  "Um abraço da vó vale mais que qualquer presente.",
  "Sorria: alguém que gosta de você está pensando em você agora.",
  "Que as brigas fiquem pra trás e as risadas venham junto.",
  "Junte a turma, puxe mais uma cadeira. Sempre cabe mais um.",
  "Que você tenha saúde pra comemorar muitos Natais.",
  "A alegria dobra quando a gente divide.",
  "Que esse Natal traga reencontros que o coração esperava.",
  "Pequenos momentos em família viram as melhores lembranças.",
  "Que a fé e a esperança renovem a sua casa.",
  "Natal é tempo de perdoar, agradecer e recomeçar.",
  "Que o seu coração fique tão cheio quanto a ceia.",
  "Quem tem família tem tudo. Feliz Natal!",
  "Que a luz do Natal ilumine os seus dias o ano todo.",
  "Brinde com quem esteve com você nos dias difíceis.",
  "Que não falte gentileza, nem na mesa, nem na vida.",
  "Criança feliz, casa feliz. Feliz Natal pra sua família!",
  "Que 2027 seja de casa cheia e coração tranquilo.",
]
function proximaFrase(): string {
  try {
    const k = "chego_natal_frases"
    let fila: number[] = JSON.parse(localStorage.getItem(k) || "[]")
    if (!Array.isArray(fila) || !fila.length || fila.some(n => typeof n !== "number" || n >= FRASES_NATAL.length)) {
      fila = FRASES_NATAL.map((_, i) => i)
      for (let i = fila.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [fila[i], fila[j]] = [fila[j], fila[i]] }
    }
    const i = fila.shift()!
    localStorage.setItem(k, JSON.stringify(fila))
    return FRASES_NATAL[i]
  } catch { return FRASES_NATAL[Math.floor(Math.random() * FRASES_NATAL.length)] }
}

export function PresenteCaindo({ espera = 12000, umaVezPorEntrada }: { espera?: number; umaVezPorEntrada?: string }) {
  const [estado, setEstado] = useState<"nada" | "caindo" | "aberto">("nada")
  const [x] = useState(() => 14 + Math.random() * 62)
  const [y, setY] = useState(0)
  const [frase, setFrase] = useState("")
  useEffect(() => {
    if (!natalAtivo() || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    if (umaVezPorEntrada) { try { if (sessionStorage.getItem(umaVezPorEntrada)) return } catch {} }
    const t = setTimeout(() => { if (umaVezPorEntrada) { try { sessionStorage.setItem(umaVezPorEntrada, "1") } catch {} } setEstado("caindo") }, espera)
    return () => clearTimeout(t)
  }, [espera, umaVezPorEntrada])
  useEffect(() => {
    if (estado === "caindo") { const t = setTimeout(() => setEstado(e => e === "caindo" ? "nada" : e), 9000); return () => clearTimeout(t) }
    if (estado === "aberto") { const t = setTimeout(() => setEstado("nada"), 6200); return () => clearTimeout(t) }
  }, [estado])
  if (estado === "nada") return null
  return (
    <>
    <div className={`pcn ${estado}`} style={{ left: `${x}%`, ["--y" as string]: `${y}px` }}>
      <button className="pcn-bt" aria-label="Abrir o presente de Natal" onClick={e => { setY((e.currentTarget.parentElement as HTMLElement).getBoundingClientRect().top); setFrase(proximaFrase()); setEstado("aberto") }}>
        <Presente3D id="pcnP" classes={{ tampa: "pcn-tampa", laco: "pcn-laco", boca: "pcn-boca", luz: "pcn-luz" }} />
      </button>
      {estado === "aberto" && <>
        <span className="pcn-faiscas" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ ["--a" as string]: `${i * 25.7}deg`, ["--d" as string]: `${38 + (i % 3) * 14}px` }} />)}</span>
      </>}
    </div>
    {/* fora do .pcn: ele se move com transform e prenderia o cartão no lugar do presente */}
    {estado === "aberto" && (
      <div className="pcn-cartao" role="status">
        <img src="/logo-chego-natal.png" alt="" />
        <span><b>Feliz Natal!</b><small>{frase}</small><i>Com carinho, time do Chegô</i></span>
      </div>
    )}
    <style>{CSS_PRESENTE}</style>
    </>
  )
}

const CSS_PRESENTE = `
.pcn{position:fixed;top:0;z-index:70;transform:translateX(-50%);pointer-events:none}
.pcn-bt{pointer-events:auto;background:none;border:0;padding:4px;cursor:pointer;display:block;width:76px;height:76px;filter:drop-shadow(0 8px 10px rgba(0,0,0,.28));-webkit-tap-highlight-color:transparent}
.pcn-bt svg{width:100%;height:100%;display:block;overflow:visible}
.pcn.caindo{animation:pcnCai 8.5s linear both}
.pcn.caindo .pcn-bt{animation:pcnBalanca 1.5s ease-in-out infinite alternate}
@keyframes pcnCai{from{transform:translate(-50%,-100px)}to{transform:translate(-50%,calc(100vh + 20px))}}
@keyframes pcnBalanca{from{transform:rotate(-12deg) translateX(-10px)}to{transform:rotate(12deg) translateX(10px)}}
.pcn.aberto{animation:none;transform:translate(-50%,var(--y,40vh))}
.pcn.aberto .pcn-bt{animation:pcnPula .9s cubic-bezier(.3,1.6,.5,1) both}
@keyframes pcnPula{0%{transform:scale(.85)}35%{transform:scale(1.18)}100%{transform:scale(1.05);opacity:0}}
.pcn-tampa,.pcn-laco{transform-box:view-box}
.pcn.aberto .pcn-laco{transform-origin:122px 84px;animation:pcnLaco .4s ease-in both}
@keyframes pcnLaco{to{transform:translateY(-24px) scale(.3) rotate(40deg);opacity:0}}
.pcn.aberto .pcn-tampa{transform-origin:224px 92px;animation:pcnTampa .6s .15s ease-out both}
@keyframes pcnTampa{to{transform:translate(60px,-90px) rotate(50deg);opacity:0}}
.pcn-boca,.pcn-luz{opacity:0}.pcn.aberto .pcn-boca,.pcn.aberto .pcn-luz{animation:pcnAcende .3s .25s both}
@keyframes pcnAcende{to{opacity:1}}
.pcn-faiscas{position:absolute;left:50%;top:38%}
.pcn-faiscas i{position:absolute;width:8px;height:8px;margin:-4px;border-radius:50%;background:radial-gradient(circle,#fff6c8,#f3c14b 55%,rgba(243,193,75,0) 70%);animation:pcnFaisca 1s .25s ease-out both}
@keyframes pcnFaisca{from{transform:rotate(var(--a)) translateY(0) scale(.4);opacity:1}to{transform:rotate(var(--a)) translateY(calc(var(--d) * -1.3)) scale(1);opacity:0}}
.pcn-cartao{position:fixed;z-index:80;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 104px);transform:translateX(-50%);width:min(86vw,340px);display:flex;gap:12px;align-items:center;padding:12px 16px 12px 12px;
  background:linear-gradient(180deg,#fffdf6,#fff6e0);border:1.5px solid #e9c46a;border-radius:18px;box-shadow:0 14px 34px rgba(34,32,28,.22),inset 0 0 0 4px #fff;pointer-events:none;
  animation:pcnCartao 6s cubic-bezier(.2,1.2,.4,1) both}
.pcn-cartao::before{content:"";position:absolute;left:0;right:0;top:0;height:6px;border-radius:18px 18px 0 0;background:repeating-linear-gradient(-45deg,#D7261E 0 9px,#fff 9px 18px)}
.pcn-cartao img{width:64px;flex:none}
.pcn-cartao b{display:block;font-family:var(--font-display),system-ui,sans-serif;font-weight:800;font-size:20px;color:#B01D16;letter-spacing:-.02em}
.pcn-cartao small{display:block;font-size:14px;line-height:1.38;color:#3D3A35;margin-top:3px}
.pcn-cartao span i{display:block;font-style:normal;font-size:11.5px;color:#8a6a2a;margin-top:5px;font-weight:600}
@keyframes pcnCartao{0%{opacity:0;transform:translate(-50%,30px) scale(.9)}7%{opacity:1;transform:translate(-50%,0) scale(1)}92%{opacity:1;transform:translate(-50%,0)}100%{opacity:0;transform:translate(-50%,10px)}}
`

// Varal de luzes de vidro (cabeçalho do início, capa da loja e acompanhamento do pedido)
const CORES_LUZ = ["#F5B700", "#D7261E", "#FFFFFF", "#43C477"]
export const LuzesNatal = () => (
  <svg className="nt-luzes" viewBox="0 0 390 26" preserveAspectRatio="none" aria-hidden="true">
    <defs><filter id="ntHalo" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="3.2" /></filter></defs>
    <path d="M0 4 Q 24 18 48 6 T 96 6 T 144 6 T 192 6 T 240 6 T 288 6 T 336 6 T 390 6" fill="none" stroke="#0A3A20" strokeWidth="1.6" />
    {Array.from({ length: 16 }, (_, i) => { const x = 12 + i * 24.4, y = 10 + (i % 2 ? 1 : 4); return (
      <g key={i} transform={`translate(${x} ${y})`}><rect x="-1.6" y="-2" width="3.2" height="3" rx=".8" fill="#0A3A20" /><g className="nt-bulbo" style={{ animationDelay: `${(i % 4) * 0.45 + (i % 3) * 0.2}s` }}><circle cx="0" cy="6" r="6" fill={CORES_LUZ[i % 4]} opacity=".55" filter="url(#ntHalo)" /><ellipse cx="0" cy="5" rx="3.4" ry="4.6" fill={CORES_LUZ[i % 4]} /><ellipse cx="-1.1" cy="3.6" rx=".9" ry="1.5" fill="#fff" opacity=".7" /></g></g>
    ) })}
  </svg>
)
