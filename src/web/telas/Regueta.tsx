import { faixasDePreco, type Regua } from '../../core/regua.ts'
import type { Item } from '../../core/tipos.ts'
import { dinheiro } from '../kit/formato.ts'
import { NOME_ZONA } from '../comum.tsx'

/** O eixo de preços pintado pela régua: onde o agente anda sozinho, onde pergunta e onde não entra. */
export function Regueta(p: { item: Item; regua: Regua; referencia: number; para: number; aoMover?: (centavos: number) => void }) {
  const atual = p.item.anuncio.preco
  const folga = Math.max((p.referencia * p.regua.variacaoMaximaBp * 1.45) / 10000, Math.abs(p.para - p.referencia) * 1.15, Math.abs(atual - p.referencia) * 1.15, 50)
  const min = Math.max(1, Math.round(p.referencia - folga))
  const max = Math.round(p.referencia + folga)
  const em = (v: number) => ((v - min) / (max - min)) * 100
  const faixas = faixasDePreco(p.item, p.regua, p.referencia, min, max)
  return (
    <div className="regueta">
      <div className="regueta-faixas">
        {faixas.map((f) => <i key={f.de} className={`z-${f.zona}`} style={{ left: `${f.de * 100}%`, width: `${(f.ate - f.de) * 100}%` }}>{f.ate - f.de > 0.11 && <span>{NOME_ZONA[f.zona]}</span>}</i>)}
        <b className="hoje" style={{ left: `${em(atual)}%` }}><small>Hoje</small></b>
        <b className="agulha" style={{ left: `${Math.max(0, Math.min(100, em(p.para)))}%` }} />
        {p.aoMover && <input type="range" aria-label="Preço" min={min} max={max} step={10} value={p.para} onChange={(e) => p.aoMover!(Number(e.target.value))} />}
      </div>
      <div className="regueta-eixo">{faixas.slice(1).map((f, i, l) => {
        const antes = l[i - 1]
        return (!antes || f.de - antes.de > 0.13) && <span key={f.de} style={{ left: `${f.de * 100}%` }}>{dinheiro(min + (max - min) * f.de).replace(/^R\$\s*/, '')}</span>
      })}</div>
    </div>
  )
}
