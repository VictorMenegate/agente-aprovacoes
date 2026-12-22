import { useEffect, useMemo, useState } from 'react'
import { verificar, type Entrada, type Quebra, type Verificacao } from '../../core/auditoria.ts'
import { useDados } from '../kit/api.ts'
import { dataHora, numero } from '../kit/formato.ts'
import { Botao, Estado, Topo, Vazio, avisar } from '../kit/ui.tsx'
import { EVENTO, detalhe } from './eventos.ts'

const QUEBRA: Record<Quebra, string> = { sequencia: 'falta uma linha', elo: 'não encaixa na anterior', conteudo: 'conteúdo não bate com o hash', ancora: 'o hash guardado não está na corrente' }
const PAGINA = 40

export function Auditoria() {
  const d = useDados<Entrada[]>('/api/auditoria')
  const [adulterada, setAdulterada] = useState<number | null>(null)
  const [ancora, setAncora] = useState('')
  const [busca, setBusca] = useState('')
  const [ate, setAte] = useState(PAGINA)
  const [r, setR] = useState<Verificacao | null>(null)
  // A adulteração é só na cópia que está nesta página: serve para ver a conferência pegar.
  const entradas = useMemo(() => d.dados?.map((e) => (e.seq === adulterada ? { ...e, ator: 'Outra pessoa' } : e)), [d.dados, adulterada])
  const guardado = ancora.trim().toLowerCase()
  useEffect(() => {
    if (!entradas) return
    let vale = true
    void verificar(entradas, guardado || undefined).then((x) => { if (vale) setR(x) })
    return () => { vale = false }
  }, [entradas, guardado])

  const linhas = [...(entradas ?? [])].reverse().filter((e) => `${e.ator} ${EVENTO[e.evento] ?? e.evento} ${detalhe(e)}`.toLowerCase().includes(busca.trim().toLowerCase()))
  const quebrou = r && !r.ok ? r.seq : null
  const ultimo = d.dados?.at(-1)?.hash
  return (
    <>
      <Topo titulo="Auditoria"><input type="search" aria-label="Buscar" placeholder="Buscar" value={busca} onChange={(e) => { setBusca(e.target.value); setAte(PAGINA) }} /><Botao onClick={() => { setAdulterada(null); void d.recarregar() }}>Conferir de novo</Botao></Topo>
      <Estado {...d}>
        <section className={`lacre ${r ? (r.ok ? 'integro' : 'rompido') : ''}`} aria-live="polite">
          <div><strong>{!r ? 'Conferindo' : r.ok ? 'Corrente íntegra' : r.seq === null ? 'Hash não encontrado' : `Corrente rompida na linha ${r.seq}`}</strong>
            <span>{r?.ok ? `${numero(r.total)} linhas conferidas neste navegador` : r && QUEBRA[r.quebra]}</span></div>
          {ultimo && <div className="lacre-hash"><code title={ultimo}>{ultimo}</code><Botao pequeno onClick={() => navigator.clipboard.writeText(ultimo).then(() => avisar('Hash copiado'), () => avisar('Não deu para copiar', 'ruim'))}>Copiar</Botao></div>}
          <input aria-label="Conferir com um hash guardado" placeholder="Conferir com um hash guardado" value={ancora} onChange={(e) => setAncora(e.target.value)} spellCheck={false} />
        </section>
        {linhas.length ? <ol className="corrente">{linhas.slice(0, ate).map((e) => (
          <li key={e.seq} className={quebrou !== null && e.seq === quebrou ? 'quebra' : quebrou !== null && e.seq > quebrou ? 'suspeita' : ''}>
            <span className="elo">{e.seq}</span>
            <div><b>{e.ator === 'agente' ? 'Agente' : e.ator}</b> {EVENTO[e.evento] ?? e.evento}{e.propostaId !== null && <span className="mudo"> nº {e.propostaId}</span>}<small>{detalhe(e)}</small></div>
            <time>{dataHora(e.em)}</time>
            <code title={e.hash ?? ''}>{e.hash?.slice(0, 10)}</code>
            <Botao pequeno tipo="fantasma" onClick={() => setAdulterada(adulterada === e.seq ? null : e.seq)}>{adulterada === e.seq ? 'Restaurar' : 'Simular fraude'}</Botao>
          </li>))}</ol> : <Vazio>Nada encontrado</Vazio>}
        {linhas.length > ate && <Botao onClick={() => setAte(ate + PAGINA)}>Mostrar mais</Botao>}
      </Estado>
    </>
  )
}
