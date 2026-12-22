import { diferenca } from '../../core/diff.ts'
import { evidenciar } from '../../core/fatos.ts'
import { avaliar, variacaoBp, type Regua } from '../../core/regua.ts'
import { emPct } from '../../core/texto.ts'
import type { Acao } from '../../core/tipos.ts'
import { NOME_TIPO, SeloZona, falta, mostrar, valorDeFato, type NaFila } from '../comum.tsx'
import { centavos, dinheiro } from '../kit/formato.ts'
import { Regueta } from './Regueta.tsx'

export const lerRascunho = (p: NaFila, texto: string): string | number | null => (p.tipo === 'preco' ? centavos(texto) : texto.trim() || null)

/** O diff, a evidência e o parecer da régua. Com `rascunho`, tudo responde ao valor digitado. */
export function Ficha({ p, regua, rascunho, aoRascunhar }: { p: NaFila; regua: Regua; rascunho: string | null; aoRascunhar: (t: string) => void }) {
  const editando = rascunho !== null
  const lido = editando ? lerRascunho(p, rascunho) : p.para
  const para = lido ?? p.para
  const a = avaliar({ tipo: p.tipo, para } as Acao, p.item, regua, p.referencia)
  const agora = evidenciar(p.item, p.evidencias.map((e) => e.fato))
  return (
    <>
      <header className="ficha-topo">
        <div><span className="mudo">{NOME_TIPO[p.tipo]} · {p.sku}</span><h2>{p.nome}</h2><p>{p.motivo}</p></div>
        <span className="mudo vence">Vence em {falta(p.expiraEm)}</span>
      </header>

      {p.tipo === 'preco' && (
        <div className="diff-preco">
          <div className="diff-linha">
            <s>{dinheiro(p.de as number)}</s><span aria-hidden="true">→</span>
            {editando
              ? <input autoFocus aria-label="Novo preço" inputMode="decimal" value={rascunho} aria-invalid={lido === null} onFocus={(e) => e.target.select()} onChange={(e) => aoRascunhar(e.target.value)} />
              : <strong>{dinheiro(p.para as number)}</strong>}
            <em>{emPct(variacaoBp(p.de as number, para as number), true)}</em>
          </div>
          <Regueta item={p.item} regua={regua} referencia={p.referencia} para={para as number}
            aoMover={editando ? (v) => aoRascunhar((v / 100).toFixed(2).replace('.', ',')) : undefined} />
        </div>
      )}
      {p.tipo === 'titulo' && (
        <div className="diff-titulo">
          <p className="diff-palavras">{diferenca(String(p.de), String(para)).map((d, i) => d.tipo === 'igual' ? <span key={i}>{d.texto}</span> : d.tipo === 'sai' ? <del key={i}>{d.texto}</del> : <ins key={i}>{d.texto}</ins>)}</p>
          {editando && <input autoFocus aria-label="Novo título" value={rascunho} onChange={(e) => aoRascunhar(e.target.value)} />}
        </div>
      )}
      {p.tipo === 'situacao' && (
        <div className="diff-situacao"><span className={`placa placa-${p.de}`}>{mostrar(p.tipo, p.de)}</span><span aria-hidden="true">→</span><span className={`placa placa-${p.para} nova`}>{mostrar(p.tipo, p.para)}</span></div>
      )}

      <div className="ficha-corpo">
        <section><h3>Evidência</h3>
          <dl className="evidencias">{p.evidencias.map((e, i) => {
            const novo = agora[i]!.valor
            return <div key={e.fato}><dt>{e.rotulo}</dt><dd>{valorDeFato(e.unidade, e.valor)}{novo !== e.valor && <small className="tom-aviso">agora {valorDeFato(e.unidade, novo)}</small>}</dd></div>
          })}</dl>
        </section>
        <section><h3>Régua <SeloZona zona={a.zona} /></h3>
          <ul className="conferencias">{a.conferencias.map((c) => <li key={c.regra} className={`c-${c.zona}`}>{c.texto}</li>)}</ul>
        </section>
      </div>
    </>
  )
}
