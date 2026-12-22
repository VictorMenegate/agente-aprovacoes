import { useCallback, useEffect, useRef, useState } from 'react'
import type { Regua } from '../../core/regua.ts'
import type { Proposta } from '../../server/repo.ts'
import { Mudanca, NOME_TIPO, falta, useAcao, useApp, useVivo, type NaFila } from '../comum.tsx'
import { dataHora } from '../kit/formato.ts'
import { Botao, Cartao, Dialogo, Estado, Topo, Vazio, avisar, tentar } from '../kit/ui.tsx'
import { Ficha, lerRascunho } from './Ficha.tsx'

const MOTIVOS = ['Valor errado', 'Momento ruim', 'Dado desatualizado', 'Outro motivo']
const Tecla = ({ children }: { children: string }) => <kbd aria-hidden="true">{children}</kbd>

export function Fila() {
  const { painel } = useApp()
  const acao = useAcao()
  const fila = useVivo<{ propostas: NaFila[]; regua: Regua }>('/api/fila', 3000)
  const { recarregar } = fila
  const [ocultas, setOcultas] = useState<ReadonlySet<number>>(new Set())
  const [escolhida, setEscolhida] = useState<number | null>(null)
  const [rascunho, setRascunho] = useState<string | null>(null)
  const [rejeitando, setRejeitando] = useState(false)
  const [varrendo, setVarrendo] = useState(false)
  const [ultima, setUltima] = useState<{ id: number; nome: string; feito: string; ate: number | null } | null>(null)
  const ocupado = useRef(false)

  const lista = (fila.dados?.propostas ?? []).filter((p) => !ocultas.has(p.id))
  const achado = lista.findIndex((p) => p.id === escolhida)
  const indice = achado < 0 ? 0 : achado
  const atual = lista[indice]

  const abrir = useCallback((id: number | undefined) => { setEscolhida(id ?? null); setRascunho(null) }, [])
  const andar = (passo: number) => { const p = lista[Math.max(0, Math.min(lista.length - 1, indice + passo))]; if (p) abrir(p.id) }

  /** Some da lista na hora; volta se a API recusar. */
  async function decidir(p: NaFila, feito: string, fn: () => Promise<Proposta>) {
    if (ocupado.current) return
    ocupado.current = true
    const seguinte = lista[indice + 1] ?? lista[indice - 1]
    const ok = await tentar(async () => {
      const r = await fn()
      setOcultas((o) => new Set(o).add(p.id))
      setUltima({ id: p.id, nome: p.nome, feito, ate: r.envio ? new Date(r.envio.proximoEm).getTime() : null })
      abrir(seguinte?.id)
    })
    ocupado.current = false
    if (!ok) void recarregar()
  }
  const aprovar = () => {
    if (!atual) return
    const para = rascunho === null ? undefined : lerRascunho(atual, rascunho)
    if (para === null) return avisar('Valor inválido', 'ruim')
    void decidir(atual, 'Aprovada', () => acao(`/api/propostas/${atual.id}/aprovar`, para === undefined ? {} : { para }))
  }
  const rejeitar = (motivo: string) => { setRejeitando(false); if (atual) void decidir(atual, 'Rejeitada', () => acao(`/api/propostas/${atual.id}/rejeitar`, { motivo })) }
  const editar = () => { if (atual && atual.tipo !== 'situacao') setRascunho(atual.tipo === 'preco' ? ((atual.para as number) / 100).toFixed(2).replace('.', ',') : String(atual.para)) }
  const voltar = async () => {
    if (!ultima || ocupado.current) return
    ocupado.current = true
    const { id } = ultima
    if (await tentar(() => acao(`/api/propostas/${id}/voltar`))) {
      await recarregar()
      setOcultas((o) => { const n = new Set(o); n.delete(id); return n })
      abrir(id)
    }
    setUltima(null)
    ocupado.current = false
  }
  const varrer = async () => {
    setVarrendo(true)
    await tentar(async () => {
      const r = await acao<{ automaticas: number; naFila: number; barradas: number }>('/api/rodadas')
      await recarregar()
      const n = r.automaticas + r.naFila + r.barradas
      avisar(n ? `${r.naFila} na fila, ${r.automaticas} automáticas, ${r.barradas} barradas` : 'Nenhuma sugestão nova')
    })
    setVarrendo(false)
  }

  useEffect(() => {
    if (!ultima?.ate) return
    const t = setTimeout(() => setUltima((u) => (u === ultima ? null : u)), Math.max(0, ultima.ate - Date.now()))
    return () => clearTimeout(t)
  }, [ultima])

  const teclas = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    teclas.current = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (rejeitando) { const m = MOTIVOS[Number(e.key) - 1]; if (m && !e.repeat) { e.preventDefault(); rejeitar(m) } return }
      const alvo = e.target as HTMLElement
      if (rascunho !== null) {
        if (e.key === 'Escape') setRascunho(null)
        else if (e.key === 'Enter' && alvo.tagName === 'INPUT' && !e.repeat) aprovar()
        return
      }
      if (alvo.closest('input, select, textarea, dialog')) return
      const k = e.key.toLowerCase()
      if (k === 'arrowdown' || k === 'j') { e.preventDefault(); andar(1) }
      else if (k === 'arrowup' || k === 'k') { e.preventDefault(); andar(-1) }
      else if (e.repeat) return
      else if (k === 'a') aprovar()
      else if (k === 'e') { e.preventDefault(); editar() }
      else if (k === 'r' && atual) { e.preventDefault(); setRejeitando(true) }
      else if (k === 'z') void voltar()
    }
  })
  useEffect(() => {
    const f = (e: KeyboardEvent) => teclas.current(e)
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])
  const marcada = useRef<HTMLButtonElement>(null)
  // No celular a lista fica embaixo da ficha: rolar até ela tiraria a decisão da vista.
  useEffect(() => { if (matchMedia('(min-width: 961px)').matches) marcada.current?.scrollIntoView({ block: 'nearest' }) }, [atual?.id])

  return (
    <>
      <Topo titulo="Para decidir" sub={painel?.ultimaRodada && `Última varredura ${dataHora(painel.ultimaRodada)}`}>
        <Botao onClick={varrer} disabled={varrendo || !painel?.ligado}>Varrer catálogo</Botao>
        {painel && <button type="button" role="switch" aria-checked={painel.ligado} className="chave" onClick={() => tentar(() => acao('/api/interruptor', { ligado: !painel.ligado }))}><i />{painel.ligado ? 'Agente ligado' : 'Agente desligado'}</button>}
      </Topo>
      {painel && <div className="tetos"><Teto rotulo="Automáticas hoje" n={painel.automaticas} de={painel.tetoVerde} /><Teto rotulo="Envios hoje" n={painel.envios} de={painel.tetoDia} /></div>}
      <Estado {...fila}>
        <div className="mesa">
          <div className="mesa-lista">
            <ol aria-label="Propostas">{lista.map((p) => (
              <li key={p.id}><button type="button" ref={p === atual ? marcada : undefined} aria-current={p === atual || undefined} onClick={() => abrir(p.id)}>
                <b>{p.nome}</b><small>{NOME_TIPO[p.tipo]}</small><span><Mudanca p={p} /></span><small>{falta(p.expiraEm)}</small>
              </button></li>))}</ol>
            {ultima && <div className="ultima" role="status"><span>{ultima.feito}: <b>{ultima.nome}</b></span><Botao pequeno onClick={voltar}>Voltar <Tecla>Z</Tecla></Botao></div>}
          </div>
          <Cartao className="ficha">
            {atual && fila.dados ? <>
              <div className="passo"><Botao pequeno disabled={indice === 0} onClick={() => andar(-1)} aria-label="Anterior">←</Botao><span>{indice + 1} de {lista.length}</span><Botao pequeno disabled={indice === lista.length - 1} onClick={() => andar(1)} aria-label="Próxima">→</Botao></div>
              <Ficha key={atual.id} p={atual} regua={fila.dados.regua} rascunho={rascunho} aoRascunhar={setRascunho} />
              <footer className="decidir">
                {rascunho === null ? <>
                  <Botao tipo="primario" onClick={aprovar}>Aprovar <Tecla>A</Tecla></Botao>
                  {atual.tipo !== 'situacao' && <Botao onClick={editar}>Editar <Tecla>E</Tecla></Botao>}
                  <Botao tipo="perigo" onClick={() => setRejeitando(true)}>Rejeitar <Tecla>R</Tecla></Botao>
                  <span className="dica"><Tecla>↑</Tecla><Tecla>↓</Tecla> trocar</span>
                </> : <>
                  <Botao tipo="primario" onClick={aprovar}>Aprovar assim <Tecla>Enter</Tecla></Botao>
                  <Botao onClick={() => setRascunho(null)}>Cancelar <Tecla>Esc</Tecla></Botao>
                </>}
              </footer>
            </> : <Vazio>Fila vazia</Vazio>}
          </Cartao>
        </div>
      </Estado>
      {rejeitando && atual && (
        <Dialogo titulo="Rejeitar por quê?" aoFechar={() => setRejeitando(false)}>
          <div className="motivos">{MOTIVOS.map((m, i) => <Botao key={m} onClick={() => rejeitar(m)}><Tecla>{String(i + 1)}</Tecla>{m}</Botao>)}</div>
        </Dialogo>
      )}
    </>
  )
}

const Teto = ({ rotulo, n, de }: { rotulo: string; n: number; de: number }) => (
  <div className={n >= de ? 'cheio' : ''}><span>{rotulo}</span><div role="meter" aria-label={rotulo} aria-valuenow={n} aria-valuemin={0} aria-valuemax={de}>{de <= 30 ? Array.from({ length: de }, (_, i) => <i key={i} className={i < n ? 'usado' : ''} />) : <i className="barra" style={{ background: `linear-gradient(90deg, var(--marca) ${(n / de) * 100}%, var(--linha) 0)` }} />}</div><b>{n} de {de}</b></div>
)
