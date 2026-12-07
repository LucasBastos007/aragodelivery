"use client"

// Abertura de Natal do app do cliente (proposta de 05/12/2026, aguardando OK do Lucas).
// Noite com lua, estrelas e as luzes da cidade desfocadas. O trenó do Papai Noel passa ao longe
// da esquerda pra direita, volta mais perto da direita pra esquerda e, no meio da tela, joga um
// presente pra cima. O presente cai no centro, quica, desamarra, abre soltando luz e faíscas e
// de dentro sobe a logo do Chegô. Fecha com "Feliz Natal. Pediu, Chegô."
// Leve no celular: luzes, neve e faíscas são figuras prontas (desenhadas uma vez) só copiadas a
// cada quadro; nada de desfoque animado na tela inteira.
// Só aparece no período do Natal (lib/natal.ts); fora dele continua a AberturaChego de sempre.

import { useEffect, useRef, useState } from "react"
import Presente3D from "@/components/Presente3D"

const DURACAO_MS = 11000
const T_IDA = [0.9, 3.2], T_VOLTA = [3.5, 6.0], T_JOGA = 4.75, VOO = 1.25, T_ABRE = 6.6
const CORES = ["255,183,71", "255,90,60", "255,214,140", "110,214,150", "255,240,210"]

type Luz = { x: number; y: number; r: number; s: number; a: number; f: number }
type Floco = { x: number; y: number; r: number; v: number; d: number; z: number }
type Ponto = { x: number; y: number; vx: number; vy: number; vida: number; max: number; r: number; g: number }

function figura(tam: number, pinta: (c: CanvasRenderingContext2D, t: number) => void) {
  const c = document.createElement("canvas"); c.width = c.height = tam
  pinta(c.getContext("2d")!, tam); return c
}
const suave = (x: number) => x * x * (3 - 2 * x)

export default function AberturaNatal({ onFim }: { onFim: () => void }) {
  const [mudo, setMudo] = useState(false)
  const [saindo, setSaindo] = useState(false)
  const [fase, setFase] = useState("")
  const audio = useRef<HTMLAudioElement | null>(null)
  const tela = useRef<HTMLCanvasElement | null>(null)
  const treno = useRef<HTMLDivElement | null>(null)
  const presente = useRef<HTMLDivElement | null>(null)
  const fim = useRef(false)

  function terminar() {
    if (fim.current) return
    fim.current = true
    audio.current?.pause()
    setSaindo(true)
    setTimeout(onFim, 500)
  }

  useEffect(() => {
    const a = new Audio("/splash.mp3"); a.volume = 0.85; audio.current = a
    const tocarNoToque = () => { if (!fim.current && !a.muted) a.play().catch(() => {}) }
    a.play().catch(() => document.addEventListener("pointerdown", tocarNoToque, { once: true, capture: true }))
    const t = setTimeout(terminar, DURACAO_MS)
    return () => { clearTimeout(t); a.pause(); document.removeEventListener("pointerdown", tocarNoToque, true) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const cv = tela.current, tr = treno.current, pr = presente.current
    if (!cv || !tr || !pr) return
    const ctx = cv.getContext("2d"); if (!ctx) return
    const calmo = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    let W = 0, H = 0
    const medir = () => { W = cv.clientWidth; H = cv.clientHeight; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0) }
    medir(); window.addEventListener("resize", medir)
    const rnd = (a: number, b: number) => a + Math.random() * (b - a)

    // Figuras prontas
    const disco = CORES.map(c => figura(128, (g, t) => {
      const r = t / 2, gr = g.createRadialGradient(r, r, 0, r, r, r)
      gr.addColorStop(0, `rgba(${c},.5)`); gr.addColorStop(.7, `rgba(${c},.62)`); gr.addColorStop(.88, `rgba(${c},.95)`); gr.addColorStop(1, `rgba(${c},0)`)
      g.fillStyle = gr; g.fillRect(0, 0, t, t)
    }))
    const floco = figura(32, (g, t) => { const r = t / 2, gr = g.createRadialGradient(r, r, 0, r, r, r); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(.35, "rgba(255,255,255,.8)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, t, t) })
    const ouro = figura(32, (g, t) => { const r = t / 2, gr = g.createRadialGradient(r, r, 0, r, r, r); gr.addColorStop(0, "rgba(255,246,200,1)"); gr.addColorStop(.25, "rgba(255,200,90,.85)"); gr.addColorStop(1, "rgba(255,150,40,0)"); g.fillStyle = gr; g.fillRect(0, 0, t, t) })

    // Luzes da cidade desfocadas (mais embaixo) e algumas no alto
    const luzes: Luz[] = Array.from({ length: 30 }, (_, i) => {
      const baixo = i < 22
      return { x: rnd(-.05, 1.05), y: baixo ? rnd(.72, 1.02) : rnd(.05, .6), r: baixo ? rnd(14, 46) : rnd(6, 18), s: Math.floor(Math.random() * disco.length), a: baixo ? rnd(.35, .8) : rnd(.15, .35), f: rnd(0, 6.28) }
    })
    const estrelas = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random() * .62, r: rnd(.4, 1.3), f: rnd(0, 6.28), v: rnd(1, 3) }))
    const neve: Floco[] = Array.from({ length: calmo ? 40 : 110 }, () => { const z = Math.random(); return { x: Math.random(), y: Math.random(), r: 1 + z * z * 4, v: .025 + z * .08, d: rnd(0, 6.28), z } })
    const pontos: Ponto[] = []
    let estourou = false, abriu = false, pousou = false
    const t0 = performance.now()
    let raf = 0, ult = t0

    // Posição do trenó: x de fora a fora, um arco suave em y
    const posTreno = (t: number) => {
      const ida = t >= T_IDA[0] && t <= T_IDA[1], volta = t >= T_VOLTA[0] && t <= T_VOLTA[1]
      if (!ida && !volta) return null
      const [a, b] = ida ? T_IDA : T_VOLTA, p = (t - a) / (b - a)
      const dir = ida ? 1 : -1, esc = ida ? .42 : .82
      const x = ida ? -0.25 * W + p * 1.5 * W : 1.25 * W - p * 1.5 * W
      const y = (ida ? .2 : .33) * H - Math.sin(p * Math.PI) * (ida ? .05 : .07) * H
      const inc = Math.cos(p * Math.PI) * (ida ? -6 : 7)
      return { x, y, dir, esc, inc }
    }
    const alvoX = () => W / 2, alvoY = () => H * .6

    const quadro = (agora: number) => {
      const t = (agora - t0) / 1000, dt = Math.min(.05, (agora - ult) / 1000); ult = agora
      ctx.clearRect(0, 0, W, H)

      // estrelas
      for (const e of estrelas) {
        ctx.globalAlpha = Math.min(1, t / 1.2) * (.45 + .55 * Math.abs(Math.sin(t * e.v + e.f)))
        ctx.fillStyle = "#fff"; ctx.fillRect(e.x * W, e.y * H, e.r, e.r)
      }
      // luzes desfocadas
      ctx.globalCompositeOperation = "lighter"
      for (const l of luzes) {
        ctx.globalAlpha = l.a * Math.min(1, t / 1.5) * (.8 + .2 * Math.sin(t * 1.2 + l.f))
        const r = l.r * (1 + Math.min(t, 11) * .012)
        ctx.drawImage(disco[l.s], l.x * W - r, l.y * H - r, r * 2, r * 2)
      }

      // trenó
      const p = posTreno(t)
      if (p) {
        tr.style.opacity = "1"
        tr.style.transform = `translate3d(${p.x}px,${p.y}px,0) translate(-50%,-50%) scale(${p.esc * p.dir},${p.esc}) rotate(${p.inc * p.dir}deg)`
        if (!calmo) for (let i = 0; i < 3; i++) pontos.push({ x: p.x - p.dir * 105 * p.esc + rnd(-4, 4), y: p.y + 16 * p.esc + rnd(-4, 4), vx: rnd(-15, 15) - p.dir * 20, vy: rnd(-8, 18), vida: 0, max: rnd(.6, 1.3), r: rnd(1.5, 3.5) * p.esc * 1.6, g: 20 })
      } else tr.style.opacity = "0"

      // presente: jogado do trenó, sobe, gira e cai no centro
      if (t >= T_JOGA) {
        const k = Math.min(1, (t - T_JOGA) / VOO)
        const x0 = alvoX() + W * .02, y0 = .33 * H - .05 * H
        const x = x0 + (alvoX() - x0) * suave(k)
        const y = (1 - k) * (1 - k) * y0 + 2 * (1 - k) * k * (y0 - .32 * H) + k * k * alvoY()
        const giro = (1 - suave(k)) * 540
        pr.style.opacity = "1"
        pr.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%) rotate(${giro}deg) scale(${.16 + .84 * suave(k)})`
        if (k >= 1 && !pousou) {
          pousou = true; setFase("pousou")
          for (let i = 0; i < 26; i++) { const a = rnd(Math.PI * 1.05, Math.PI * 1.95), v = rnd(40, 140); pontos.push({ x: alvoX() + rnd(-60, 60), y: alvoY() + 70, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vida: 0, max: rnd(.5, 1), r: rnd(2, 4), g: 120 }) }
        }
      }
      if (!abriu && t >= T_ABRE) { abriu = true; setFase("pousou abre") }
      if (!estourou && t >= T_ABRE + .85) {
        estourou = true
        for (let i = 0; i < (calmo ? 30 : 120); i++) { const a = rnd(-Math.PI * .95, -Math.PI * .05), v = rnd(70, 330); pontos.push({ x: alvoX(), y: alvoY() - 40, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vida: 0, max: rnd(1.1, 2.4), r: rnd(1.5, 3.8), g: 160 }) }
      }

      // rastro do trenó e faíscas
      for (let i = pontos.length - 1; i >= 0; i--) {
        const q = pontos[i]; q.vida += dt
        if (q.vida > q.max) { pontos.splice(i, 1); continue }
        q.vy += q.g * dt; q.vx *= .985; q.x += q.vx * dt; q.y += q.vy * dt
        ctx.globalAlpha = (1 - q.vida / q.max) * (.65 + .35 * Math.sin(q.vida * 28 + i))
        const r = q.r * 3; ctx.drawImage(ouro, q.x - r, q.y - r, r * 2, r * 2)
      }
      ctx.globalCompositeOperation = "source-over"

      // neve: perto é maior, mais rápida e mais forte
      for (const f of neve) {
        if (!calmo) { f.y += f.v * dt; f.d += dt * (.6 + f.z); if (f.y > 1.03) { f.y = -.03; f.x = Math.random() } }
        ctx.globalAlpha = .35 + f.z * .6
        const r = f.r * 1.6; ctx.drawImage(floco, f.x * W + Math.sin(f.d) * (4 + f.z * 10) - r, f.y * H - r, r * 2, r * 2)
      }
      ctx.globalAlpha = 1
      raf = requestAnimationFrame(quadro)
    }
    raf = requestAnimationFrame(quadro)
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", medir) }
  }, [])

  function alternarSom() {
    const a = audio.current; if (!a) return
    const m = !mudo; setMudo(m); a.muted = m
    if (!m && a.paused) a.play().catch(() => {})
  }

  return (
    <div className={`abn ${fase}`} style={{ opacity: saindo ? 0 : 1 }} aria-label="Abertura de Natal: o trenó do Papai Noel joga um presente, ele abre e sai a logo do Chegô">
      <div className="abn-ceu" />
      <div className="abn-lua" />
      <canvas ref={tela} className="abn-tela" />
      <button className="abn-som" onClick={alternarSom} aria-label={mudo ? "Ligar o som" : "Desligar o som"}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" />{mudo ? <path d="m23 9-6 6M17 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />}</svg>
      </button>
      <button className="abn-pular" onClick={terminar}>Pular</button>

      <div ref={treno} className="abn-treno"><Treno /></div>

      <div className="abn-centro">
        <div className="abn-raios" />
        <div className="abn-feixe" />
        <div className="abn-logo"><img src="/logo-chego-natal.png" alt="Chegô" /><i className="abn-brilho" /></div>
      </div>
      <div ref={presente} className="abn-presente"><div className="abn-quica"><Presente3D id="abnP" classes={{ caixa: "abn-caixa", tampa: "abn-tampa", laco: "abn-laco", boca: "abn-boca", luz: "abn-luzcaixa", sombra: "abn-sombra" }} /></div></div>

      <p className="abn-frase"><b>Feliz Natal</b><span>Pediu, Chegô.</span></p>
      <div className="abn-barra"><i /></div>
      <style>{CSS}</style>
    </div>
  )
}

// Trenó virado pra direita: Papai Noel com o saco de presentes e duas renas (a da frente com o nariz vermelho)
function Rena({ x, nariz }: { x: number; nariz?: boolean }) {
  return (
    <g transform={`translate(${x} 52)`}>
      <g className="abn-pata tras"><path d="M-12 4 l-5 15" /><path d="M-8 5 l2 15" /></g>
      <ellipse cx="0" cy="0" rx="19" ry="8" fill="url(#abnPelo)" />
      <path d="M11 -3 L19 -17 L25 -15 L18 2 Z" fill="url(#abnPelo)" />
      <ellipse cx="26" cy="-17" rx="7" ry="4" fill="#6e4226" transform="rotate(12 26 -17)" />
      <path d="M21 -21 L17 -32 M19 -27 L13 -30 M24 -21 L26 -33 M25.3 -28 L31 -31" stroke="#e9d3a8" strokeWidth="1.8" strokeLinecap="round" fill="none" />
      <path d="M-18 -3 l-5 -3" stroke="#6e4226" strokeWidth="3" strokeLinecap="round" />
      <path d="M-6 -6 l6 0 M4 -6 l6 0" stroke="#c81e17" strokeWidth="3" strokeLinecap="round" />
      <circle cx="25" cy="-19" r="1.2" fill="#111" />
      {nariz && <><circle cx="33" cy="-15.5" r="5" fill="#ff3b30" opacity=".35" /><circle cx="33" cy="-15.5" r="2.4" fill="#ff3b30" /></>}
      <g className="abn-pata frente"><path d="M10 4 l6 15" /><path d="M14 3 l-3 15" /></g>
    </g>
  )
}
function Treno() {
  return (
    <svg viewBox="0 0 270 96" width="270" height="96" aria-hidden="true">
      <defs>
        <linearGradient id="abnPelo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a8693d" /><stop offset="1" stopColor="#5e3a22" /></linearGradient>
        <linearGradient id="abnTrenoC" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e2382d" /><stop offset="1" stopColor="#8d140e" /></linearGradient>
      </defs>
      <path d="M78 44 C 120 40, 150 42, 196 46 M78 46 C 120 50, 160 48, 196 50" stroke="#e9c46a" strokeWidth="1.2" fill="none" opacity=".9" />
      <Rena x={150} />
      <Rena x={222} nariz />
      <circle cx="34" cy="38" r="15" fill="#7a5130" />
      <path d="M26 30 l6 -4 l4 6 Z" fill="#2f8a4c" /><path d="M36 28 l7 -2 l1 7 Z" fill="#f3c14b" />
      <circle cx="58" cy="40" r="12" fill="#d42a20" />
      <rect x="47" y="45" width="22" height="4" rx="2" fill="#fff" />
      <circle cx="62" cy="25" r="7" fill="#f5c9a6" />
      <path d="M57 27 Q 62 37 68 27 Z" fill="#fff" />
      <path d="M56 22 L66 14 L70 22 Z" fill="#d42a20" /><rect x="55" y="20.5" width="15" height="3.4" rx="1.7" fill="#fff" /><circle cx="66.5" cy="13.5" r="2.4" fill="#fff" />
      <path d="M68 38 L82 44" stroke="#d42a20" strokeWidth="4" strokeLinecap="round" />
      <path d="M14 46 L76 46 Q 88 46 84 60 L 80 72 L 22 72 Q 10 72 12 60 Z" fill="url(#abnTrenoC)" />
      <path d="M14 46 Q 2 32 12 26" stroke="url(#abnTrenoC)" strokeWidth="6" strokeLinecap="round" fill="none" />
      <path d="M16 50 L80 50" stroke="#f3c14b" strokeWidth="2" />
      <path d="M8 82 Q 2 82 4 76 M6 82 L 86 82 Q 98 82 96 72" stroke="#f3c14b" strokeWidth="3" strokeLinecap="round" fill="none" />
      <path d="M28 72 L26 82 M70 72 L72 82" stroke="#f3c14b" strokeWidth="2.4" />
    </svg>
  )
}
const CSS = `
.abn{position:fixed;inset:0;z-index:9999;overflow:hidden;background:#05070d;transition:opacity .5s;font-family:var(--font-corpo),system-ui,sans-serif}
.abn-ceu{position:absolute;inset:0;background:radial-gradient(90% 40% at 50% 100%,#3b1410 0%,rgba(59,20,16,0) 70%),radial-gradient(120% 60% at 50% 105%,#0d2a1c 0%,rgba(13,42,28,0) 60%),linear-gradient(#03050b,#0a1022 55%,#0b1512);animation:abnSurge 1.2s ease-out both}
.abn-lua{position:absolute;left:58%;top:9%;width:min(34vw,140px);aspect-ratio:1;border-radius:50%;background:radial-gradient(circle at 38% 36%,#fffbe8 0%,#f6edc9 55%,#e6d8a8 100%);box-shadow:0 0 40px 8px rgba(255,244,200,.28),0 0 120px 40px rgba(255,236,180,.12);animation:abnSurge 1.6s .2s ease-out both}
@keyframes abnSurge{from{opacity:0}}
.abn-tela{position:absolute;inset:0;width:100%;height:100%}
.abn-treno{position:absolute;left:0;top:0;opacity:0;will-change:transform;pointer-events:none}
.abn-treno svg{display:block;overflow:visible}
.abn-pata path{stroke:#5e3a22;stroke-width:3.2;stroke-linecap:round}
.abn-pata{transform-box:fill-box;transform-origin:50% 0;animation:abnGalope .32s ease-in-out infinite alternate}
.abn-pata.frente{animation-delay:-.16s}
@keyframes abnGalope{from{transform:rotate(28deg)}to{transform:rotate(-24deg)}}
.abn-presente{position:absolute;left:0;top:0;width:min(56vw,220px);aspect-ratio:1;opacity:0;will-change:transform;pointer-events:none;z-index:3}
.abn-presente svg{width:100%;height:100%;overflow:visible;display:block}
.abn-quica{width:100%;height:100%;transform-origin:50% 96%}
.abn.pousou .abn-quica{animation:abnQuica .6s cubic-bezier(.3,1.6,.5,1) both}
@keyframes abnQuica{0%{transform:scale(1.18,.78)}55%{transform:scale(.94,1.07)}100%{transform:none}}
.abn-sombra{opacity:0}.abn.pousou .abn-sombra{opacity:.45;transition:opacity .2s}
.abn-caixa,.abn-tampa,.abn-laco{transform-box:view-box}
.abn.abre .abn-laco{transform-origin:122px 84px;animation:abnLaco .6s ease-in both}
@keyframes abnLaco{to{transform:translateY(-30px) scale(.3) rotate(40deg);opacity:0}}
.abn.abre .abn-caixa{transform-origin:122px 226px;animation:abnTreme .45s .35s ease-in-out both}
@keyframes abnTreme{0%,100%{transform:none}25%{transform:rotate(-2.5deg)}50%{transform:rotate(2.5deg)}75%{transform:rotate(-1.2deg)}}
.abn.abre .abn-tampa{transform-origin:224px 92px;animation:abnTampa .9s .75s cubic-bezier(.3,0,.2,1) both}
@keyframes abnTampa{to{transform:translate(70px,-120px) rotate(58deg);opacity:0}}
.abn-boca,.abn-luzcaixa{opacity:0}
.abn.abre .abn-boca,.abn.abre .abn-luzcaixa{animation:abnAcende .5s .85s ease-out both}
@keyframes abnAcende{to{opacity:1}}
.abn-centro{position:absolute;left:50%;top:60%;width:min(56vw,220px);aspect-ratio:1;transform:translate(-50%,-50%);pointer-events:none}
.abn-raios{position:absolute;left:50%;top:44%;width:260%;aspect-ratio:1;transform:translate(-50%,-50%) scale(.2);opacity:0;border-radius:50%;
  background:repeating-conic-gradient(from 0deg,rgba(255,214,130,.22) 0 6deg,rgba(255,214,130,0) 6deg 18deg);
  -webkit-mask:radial-gradient(closest-side,#000 10%,transparent 75%);mask:radial-gradient(closest-side,#000 10%,transparent 75%)}
.abn.abre .abn-raios{animation:abnRaios 4.5s .9s ease-out both}
@keyframes abnRaios{20%{opacity:1;transform:translate(-50%,-50%) scale(1) rotate(10deg)}100%{opacity:.55;transform:translate(-50%,-50%) scale(1.1) rotate(40deg)}}
.abn-feixe{position:absolute;left:50%;bottom:56%;width:86%;height:170%;transform:translateX(-50%) scaleY(0);transform-origin:50% 100%;opacity:0;
  background:linear-gradient(0deg,rgba(255,236,170,.7),rgba(255,200,90,.25) 45%,rgba(255,200,90,0) 100%);clip-path:polygon(8% 100%,92% 100%,100% 0,0 0)}
.abn.abre .abn-feixe{animation:abnFeixe 4.2s .85s cubic-bezier(.2,.8,.2,1) both}
@keyframes abnFeixe{15%{opacity:1;transform:translateX(-50%) scaleY(1)}100%{opacity:.35;transform:translateX(-50%) scaleY(1)}}
.abn-logo{position:absolute;left:50%;top:44%;width:min(70vw,270px);transform:translate(-50%,10%) scale(.2);opacity:0;z-index:4}
.abn.abre .abn-logo{animation:abnLogo 1.3s 1.05s cubic-bezier(.2,1.3,.4,1) both}
.abn-logo img{width:100%;display:block;filter:drop-shadow(0 0 16px rgba(255,200,90,.5))}
@keyframes abnLogo{to{opacity:1;transform:translate(-50%,-128%) scale(1)}}
.abn-brilho{position:absolute;inset:0;-webkit-mask:url(/logo-chego-natal.png) center/contain no-repeat;mask:url(/logo-chego-natal.png) center/contain no-repeat;
  background:linear-gradient(105deg,transparent 35%,rgba(255,246,210,.95) 48%,transparent 60%) -150% 0/250% 100% no-repeat}
.abn.abre .abn-brilho{animation:abnBrilho 1.2s 2.3s ease-in-out both}
@keyframes abnBrilho{to{background-position:150% 0}}
.abn-frase{position:absolute;left:0;right:0;bottom:calc(env(safe-area-inset-bottom,0px) + 70px);margin:0;text-align:center;color:#fff;opacity:0}
.abn.abre .abn-frase{animation:abnFrase .8s 2.5s ease-out both}
.abn-frase b{display:block;font-family:var(--font-display),system-ui,sans-serif;font-weight:800;font-size:34px;letter-spacing:-.02em;line-height:1.05;
  background:linear-gradient(180deg,#fff6dc,#f3c14b 70%,#c48a1e);-webkit-background-clip:text;background-clip:text;color:transparent}
.abn-frase span{display:block;margin-top:6px;font-size:16px;font-weight:600;opacity:.85}
@keyframes abnFrase{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.abn-barra{position:absolute;left:24px;right:24px;bottom:calc(env(safe-area-inset-bottom,0px) + 22px);height:3px;border-radius:2px;background:rgba(255,255,255,.12);overflow:hidden}
.abn-barra i{display:block;height:100%;width:100%;transform:scaleX(0);transform-origin:0 50%;background:linear-gradient(90deg,#D7261E,#f3c14b);animation:abnBarra 11s linear both}
@keyframes abnBarra{to{transform:scaleX(1)}}
.abn-pular{position:absolute;right:16px;top:calc(env(safe-area-inset-top,0px) + 16px);z-index:5;background:rgba(255,255,255,.16);color:#fff;border:0;border-radius:999px;padding:7px 14px;font-size:13px;font-weight:700;cursor:pointer}
.abn-som{position:absolute;right:92px;top:calc(env(safe-area-inset-top,0px) + 16px);z-index:5;width:34px;height:31px;display:grid;place-items:center;background:rgba(255,255,255,.16);border:0;border-radius:999px;cursor:pointer}
@media (prefers-reduced-motion:reduce){.abn *{animation-duration:.01s!important;animation-delay:0s!important}}
`
