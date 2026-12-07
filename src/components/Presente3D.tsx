// Presente de Natal em 3D (frente, lateral e tampa em perspectiva), usado na abertura e no
// presentinho que cai na loja. As classes (caixa, tampa, laço, boca) servem pras animações de abrir.
export default function Presente3D({ id = "p3", classes = {} }: { id?: string; classes?: Partial<Record<"caixa" | "tampa" | "laco" | "boca" | "luz" | "sombra", string>> }) {
  const u = (n: string) => `url(#${id}${n})`
  return (
    <svg viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}F`} x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#f0463b" /><stop offset=".45" stopColor="#d1261d" /><stop offset="1" stopColor="#7d0f0b" /></linearGradient>
        <linearGradient id={`${id}L`} x1="0" x2="1"><stop offset="0" stopColor="#9b150f" /><stop offset="1" stopColor="#5e0a07" /></linearGradient>
        <linearGradient id={`${id}T`} x1="0" x2="1" y1="1" y2="0"><stop offset="0" stopColor="#e3362b" /><stop offset="1" stopColor="#ff6b5e" /></linearGradient>
        <linearGradient id={`${id}O`} x1="0" x2="1"><stop offset="0" stopColor="#a8741a" /><stop offset=".35" stopColor="#ffe28f" /><stop offset=".6" stopColor="#f3c14b" /><stop offset="1" stopColor="#9c6a12" /></linearGradient>
        <linearGradient id={`${id}OL`} x1="0" x2="1"><stop offset="0" stopColor="#b98220" /><stop offset="1" stopColor="#7a5410" /></linearGradient>
        <linearGradient id={`${id}OT`} x1="0" x2="1"><stop offset="0" stopColor="#f6cf63" /><stop offset="1" stopColor="#fff0b8" /></linearGradient>
        <radialGradient id={`${id}B`} cx=".35" cy=".3" r=".8"><stop offset="0" stopColor="#fff3c0" /><stop offset=".45" stopColor="#f3c14b" /><stop offset="1" stopColor="#a8741a" /></radialGradient>
        <radialGradient id={`${id}Luz`} cx=".5" cy="0" r=".9"><stop offset="0" stopColor="#fff3c4" stopOpacity=".95" /><stop offset="1" stopColor="#ffb547" stopOpacity="0" /></radialGradient>
        <linearGradient id={`${id}Br`} x1="0" x2="1"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset=".5" stopColor="#fff" stopOpacity=".28" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      <ellipse className={classes.sombra} cx="124" cy="230" rx="100" ry="9" fill="#000" opacity=".4" />
      <g className={classes.caixa}>
        {/* interior (aparece quando a tampa sai) */}
        <polygon points="30,112 180,112 214,97 64,97" fill="#4a0705" />
        <polygon className={classes.boca} points="30,112 180,112 214,97 64,97" fill="#fff1b8" />
        <rect className={classes.luz} x="30" y="72" width="184" height="60" fill={u("Luz")} />
        {/* lateral */}
        <polygon points="180,112 214,97 214,206 180,226" fill={u("L")} />
        <polygon points="192,107 202,103 202,211 192,217" fill={u("OL")} />
        {/* frente */}
        <rect x="30" y="112" width="150" height="114" rx="3" fill={u("F")} />
        <rect x="95" y="112" width="20" height="114" fill={u("O")} />
        <rect x="30" y="112" width="150" height="114" rx="3" fill={u("Br")} opacity=".7" />
        <path d="M33 116 L33 222" stroke="#fff" strokeOpacity=".25" strokeWidth="2" />
      </g>
      <g className={classes.tampa}>
        <polygon points="20,94 190,94 224,79 54,79" fill={u("T")} />
        <polygon points="96,94 116,94 150,79 130,79" fill={u("OT")} />
        <polygon points="37,86.5 207,86.5 211,84.8 41,84.8" fill={u("OT")} opacity=".9" />
        <polygon points="190,94 224,79 224,104 190,120" fill={u("L")} />
        <polygon points="203,88 211,84.5 211,109 203,113" fill={u("OL")} />
        <rect x="20" y="94" width="170" height="26" rx="2" fill={u("F")} />
        <rect x="96" y="94" width="20" height="26" fill={u("O")} />
        <path d="M22 95 L188 95" stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" />
        <g className={classes.laco}>
          <path d="M122 84 C 104 82, 92 96, 82 92 C 70 88, 74 102, 88 104 C 98 105, 110 98, 122 88 Z" fill={u("O")} />
          <path d="M122 84 C 128 70, 120 52, 108 46 C 96 40, 90 54, 98 66 C 104 75, 114 80, 122 86 Z" fill={u("B")} />
          <path d="M122 84 C 132 72, 148 60, 160 62 C 174 64, 172 80, 158 86 C 146 90, 132 88, 122 88 Z" fill={u("B")} />
          <path d="M104 50 C 104 58, 110 68, 118 74" stroke="#a8741a" strokeWidth="1.6" fill="none" opacity=".6" />
          <path d="M150 66 C 142 70, 134 76, 128 82" stroke="#a8741a" strokeWidth="1.6" fill="none" opacity=".6" />
          <ellipse cx="122" cy="85" rx="9" ry="7" fill={u("B")} />
          <ellipse cx="119" cy="82" rx="3" ry="2" fill="#fff" opacity=".7" />
        </g>
      </g>
    </svg>
  )
}
