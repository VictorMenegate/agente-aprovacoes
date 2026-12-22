import { useState } from 'react'
import { Regua, avaliar } from '../../core/regua.ts'
import type { Acao, Zona } from '../../core/tipos.ts'
import { Mudanca, SeloZona, useAcao, useVivo, type NaFila } from '../comum.tsx'
import { useDados } from '../kit/api.ts'
import { Botao, Campo, Cartao, Estado, Tabela, Topo, avisar, tentar } from '../kit/ui.tsx'
import { CAMPO } from './eventos.ts'

type Rascunho = Record<keyof Regua, string>
const paraTexto = (r: Regua): Rascunho =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v.join('\n') : k.endsWith('Bp') ? String((v as number) / 100).replace('.', ',') : String(v)])) as Rascunho
function deTexto(t: Rascunho) {
  return Regua.safeParse(Object.fromEntries(Object.entries(t).map(([k, v]) => {
    if (k === 'termosProibidos') return [k, v.split('\n').map((x) => x.trim()).filter(Boolean)]
    if (k.startsWith('zona')) return [k, v]
    const n = v.trim() ? Number(v.trim().replace(',', '.')) : NaN
    return [k, k.endsWith('Bp') ? Math.round(n * 100) : n]
  })))
}

export function ReguaTela() {
  const d = useDados<{ regua: Regua; versao: number }>('/api/regua')
  return <><Estado {...d}>{d.dados && <Editor key={d.dados.versao} {...d.dados} aoSalvar={d.recarregar} />}</Estado>{!d.dados && <Topo titulo="Régua" />}</>
}

function Editor({ regua, versao, aoSalvar }: { regua: Regua; versao: number; aoSalvar: () => Promise<void> }) {
  const acao = useAcao()
  const fila = useVivo<{ propostas: NaFila[] }>('/api/fila', 5000)
  const [t, setT] = useState(() => paraTexto(regua))
  const lida = deTexto(t)
  const nova = lida.success ? lida.data : null
  const mudou = JSON.stringify(nova) !== JSON.stringify(regua)
  const erro = lida.success ? null : lida.error.issues[0]!
  const salvar = () => nova && tentar(async () => { await acao('/api/regua', { versao, regua: nova }, 'PUT'); avisar('Régua salva'); await aoSalvar() })

  const num = (k: keyof Regua, rotulo: string, unidade: string) => (
    <Campo rotulo={rotulo}>{(id) => <span className="com-unidade"><input id={id} inputMode="decimal" value={t[k]} aria-invalid={erro?.path[0] === k} onChange={(e) => setT({ ...t, [k]: e.target.value })} /><i>{unidade}</i></span>}</Campo>
  )
  const zona = (k: 'zonaTitulo' | 'zonaPausa' | 'zonaReativar', rotulo: string) => (
    <div className="escolha-zona"><span>{rotulo}</span><div role="radiogroup" aria-label={rotulo}>{(['verde', 'amarela', 'vermelha'] as Zona[]).map((z) => (
      <button key={z} type="button" role="radio" aria-checked={t[k] === z} className={`z-${z}`} onClick={() => setT({ ...t, [k]: z })}>{{ verde: 'Sozinho', amarela: 'Pergunta', vermelha: 'Nunca' }[z]}</button>))}</div></div>
  )
  const linhas = (fila.dados?.propostas ?? []).map((p) => ({ p, depois: nova && avaliar({ tipo: p.tipo, para: p.para } as Acao, p.item, nova, p.referencia).zona }))
  return (
    <>
      <Topo titulo="Régua" sub={`Versão ${versao}`}>
        {erro && <span className="tom-ruim">{CAMPO[String(erro.path[0])]}: {erro.message.startsWith('o ') || erro.message.startsWith('a ') ? erro.message : 'valor inválido'}</span>}
        <Botao disabled={!mudou && !erro} onClick={() => setT(paraTexto(regua))}>Descartar</Botao><Botao tipo="primario" disabled={!nova || !mudou} onClick={salvar}>Salvar</Botao>
      </Topo>
      <Cartao titulo="Preço">
        {nova && <Escala r={nova} />}
        <div className="campos">{num('variacaoVerdeBp', 'Livre até', '%')}{num('variacaoMaximaBp', 'Máximo', '%')}{num('margemMinimaBp', 'Margem mínima', '%')}{num('taxaBp', 'Taxa do canal', '%')}</div>
      </Cartao>
      <div className="grade g2">
        <Cartao titulo="Título e situação">
          {zona('zonaTitulo', 'Trocar título')}{zona('zonaPausa', 'Pausar')}{zona('zonaReativar', 'Reativar')}
          <div className="campos espaco">{num('tituloMax', 'Título até', 'letras')}{num('giroProtegido', 'Giro protegido', 'vendas')}</div>
          <Campo rotulo="Termos proibidos, um por linha">{(id) => <textarea id={id} rows={4} value={t.termosProibidos} onChange={(e) => setT({ ...t, termosProibidos: e.target.value })} />}</Campo>
        </Cartao>
        <div className="grade">
          <Cartao titulo="Limites"><div className="campos">{num('tetoVerde', 'Automáticas por dia', 'máx.')}{num('tetoDia', 'Envios por dia', 'máx.')}{num('validadeHoras', 'Proposta vale', 'horas')}{num('descansoDias', 'Não repetir por', 'dias')}{num('carenciaSegundos', 'Espera para enviar', 's')}</div></Cartao>
          <Cartao titulo="A fila com esta régua"><Tabela linhas={linhas} chave={(l) => l.p.id} vazio="Fila vazia" colunas={[
            { titulo: 'Proposta', ver: ({ p }) => <div className="col-proposta">{p.nome}<small><Mudanca p={p} /></small></div> },
            { titulo: 'Salva', ver: ({ p }) => <SeloZona zona={avaliar({ tipo: p.tipo, para: p.para } as Acao, p.item, regua, p.referencia).zona} /> },
            { titulo: 'Rascunho', ver: ({ depois }) => (depois ? <SeloZona zona={depois} /> : null) },
          ]} /></Cartao>
        </div>
      </div>
    </>
  )
}

function Escala({ r }: { r: Regua }) {
  const lim = Math.max(r.variacaoMaximaBp * 1.4, 100)
  const em = (bp: number) => 50 + (bp / lim) * 50
  const [v, m] = [r.variacaoVerdeBp, r.variacaoMaximaBp]
  const faixa = (zona: Zona, de: number, ate: number, rotulo?: string) => <i className={`z-${zona}`} style={{ left: `${em(de)}%`, width: `${em(ate) - em(de)}%` }}>{rotulo && em(ate) - em(de) > 11 && <span>{rotulo}</span>}</i>
  const marcas = [...new Set([-m, -v, v, m])].filter((x, i, l) => i === 0 || em(x) - em(l[i - 1]!) > 6)
  return (
    <div className="regueta" aria-hidden="true">
      <div className="regueta-faixas">{faixa('vermelha', -lim, -m, 'Nunca')}{faixa('amarela', -m, -v, 'Pergunta')}{faixa('verde', -v, v, 'Sozinho')}{faixa('amarela', v, m, 'Pergunta')}{faixa('vermelha', m, lim, 'Nunca')}</div>
      <div className="regueta-eixo">{marcas.map((x) => <span key={x} style={{ left: `${em(x)}%` }}>{x > 0 ? '+' : x < 0 ? '−' : ''}{String(Math.abs(x) / 100).replace('.', ',')}%</span>)}</div>
    </div>
  )
}
