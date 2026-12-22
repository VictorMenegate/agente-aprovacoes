import { useState } from 'react'
import type { Entrada } from '../../core/auditoria.ts'
import type { Estado as EstadoP } from '../../core/estados.ts'
import type { Proposta } from '../../server/repo.ts'
import { ESTADO, Mudanca, NOME_TIPO, SeloEstado, mostrar, useAcao, useApp, useVivo, type Painel } from '../comum.tsx'
import { dataHora } from '../kit/formato.ts'
import { Abas, Botao, Cartao, Dialogo, Estado, Tabela, Topo, avisar, tentar } from '../kit/ui.tsx'
import { EVENTO, detalhe } from './eventos.ts'

const GRUPOS = { todas: null, saindo: ['aprovada', 'enviando'], executadas: ['executada', 'desfeita'], falhas: ['falhou'], barradas: ['barrada'], encerradas: ['rejeitada', 'expirada'] } satisfies Record<string, EstadoP[] | null>
type Grupo = keyof typeof GRUPOS
const NOMES: Record<Grupo, string> = { todas: 'Todas', saindo: 'Saindo', executadas: 'Executadas', falhas: 'Falhas', barradas: 'Barradas', encerradas: 'Encerradas' }
const MODOS: Record<Painel['canal'], string> = { normal: 'Normal', recusa: 'Fora do ar', perde: 'Perde resposta' }
const quando = (p: Proposta) => p.executadaEm ?? p.decididaEm ?? p.criadaEm

export function Execucoes() {
  const { painel } = useApp()
  const acao = useAcao()
  const lista = useVivo<Proposta[]>('/api/propostas', 1500)
  const [grupo, setGrupo] = useState<Grupo>('todas')
  const [aberta, setAberta] = useState<number | null>(null)
  const no = (g: Grupo) => (lista.dados ?? []).filter((p) => !GRUPOS[g] || (GRUPOS[g] as EstadoP[]).includes(p.estado))
  const mandar = (id: number, verbo: string, ok: string) => tentar(async () => {
    const r = await acao<{ aplicada?: boolean }>(`/api/propostas/${id}/${verbo}`)
    await lista.recarregar()
    avisar(r.aplicada ? 'O canal já tinha aplicado: ficou como executada' : ok)
  })
  const botoes = (p: Proposta) => (
    <span className="linha-flex fim">
      {p.estado === 'executada' && p.origem === 'agente' && <Botao pequeno onClick={() => mandar(p.id, 'desfazer', 'Desfazendo')}>Desfazer</Botao>}
      {p.estado === 'aprovada' && p.origem === 'agente' && !p.envio?.enviadaEm && <Botao pequeno onClick={() => mandar(p.id, 'voltar', 'De volta à fila')}>Segurar</Botao>}
      {p.estado === 'falhou' && <><Botao pequeno onClick={() => mandar(p.id, 'repetir', 'Tentando de novo')}>Repetir</Botao><Botao pequeno tipo="perigo" onClick={() => mandar(p.id, 'descartar', 'Descartada')}>Descartar</Botao></>}
    </span>
  )
  const escolhida = lista.dados?.find((p) => p.id === aberta)
  return (
    <>
      <Topo titulo="Execuções">
        <div className="segmentos" role="radiogroup" aria-label="Canal simulado"><span className="mudo">Canal simulado</span>{(Object.keys(MODOS) as Painel['canal'][]).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={painel?.canal === m} onClick={() => tentar(() => acao('/api/canal', { modo: m }, 'PUT'))}>{MODOS[m]}</button>))}</div>
      </Topo>
      <Abas atual={grupo} aoTrocar={setGrupo} itens={(Object.keys(GRUPOS) as Grupo[]).map((g) => ({ id: g, rotulo: NOMES[g], conta: lista.dados ? no(g).length : undefined }))} />
      <Estado {...lista}><Cartao>
        <Tabela linhas={no(grupo)} chave={(p) => p.id} aoAbrir={(p) => setAberta(p.id)} vazio="Nenhuma nesta aba" colunas={[
          { titulo: 'Produto', ver: (p) => <div className="col-produto">{p.nome}<small>{p.origem === 'desfazer' ? p.motivo : NOME_TIPO[p.tipo]}</small></div> },
          { titulo: 'Mudança', ver: (p) => <div className="col-mudanca"><Mudanca p={p} /></div> },
          { titulo: 'Estado', ver: (p) => <div className="col-estado"><SeloEstado estado={p.estado} /><small>{motivoDoEstado(p)}</small></div> },
          { titulo: 'Quem', ver: (p) => <span className="nao-quebra">{p.decididaPor === 'agente' ? 'Agente' : p.decididaPor ?? ''}</span> },
          { titulo: 'Quando', num: true, ver: (p) => dataHora(quando(p)) },
          { titulo: '', ver: botoes },
        ]} />
      </Cartao></Estado>
      {escolhida && <Detalhe key={`${escolhida.id}-${escolhida.estado}`} p={escolhida} aoFechar={() => setAberta(null)} acoes={botoes(escolhida)} />}
    </>
  )
}

const motivoDoEstado = (p: Proposta) =>
  p.estado === 'barrada' ? p.conferencias.filter((c) => c.zona === 'vermelha').map((c) => c.texto).join('; ')
    : p.estado === 'falhou' ? p.envio?.erro
      : p.estado === 'aprovada' && p.envio?.erro ? `Tentativa ${p.envio.tentativas}: ${p.envio.erro}`
        : p.motivoRejeicao

function Detalhe({ p, aoFechar, acoes }: { p: Proposta; aoFechar: () => void; acoes: React.ReactNode }) {
  const d = useVivo<Proposta & { trilha: Entrada[] }>(`/api/propostas/${p.id}`)
  return (
    <Dialogo largo titulo={`${p.nome} · ${ESTADO[p.estado][0]}`} aoFechar={aoFechar} pe={acoes}>
      <dl className="evidencias">
        <div><dt>Antes</dt><dd>{mostrar(p.tipo, p.envio?.antes?.[p.tipo] ?? p.de)}</dd></div>
        <div><dt>Depois</dt><dd>{mostrar(p.tipo, p.para)}</dd></div>
        {p.para !== p.paraSugerido && <div><dt>Agente sugeriu</dt><dd>{mostrar(p.tipo, p.paraSugerido)}</dd></div>}
        <div><dt>Motivo</dt><dd>{p.motivo}</dd></div>
        {p.envio && <><div><dt>Chave</dt><dd><code>{p.envio.chave}</code></dd></div><div><dt>Tentativas</dt><dd>{p.envio.tentativas}</dd></div></>}
      </dl>
      {p.conferencias.length > 0 && <ul className="conferencias">{p.conferencias.map((c) => <li key={c.regra} className={`c-${c.zona}`}>{c.texto}</li>)}</ul>}
      <Estado {...d}><ol className="passos">{d.dados?.trilha.map((e) => <li key={e.seq}><time>{dataHora(e.em)}</time><b>{e.ator === 'agente' ? 'Agente' : e.ator}</b> {EVENTO[e.evento] ?? e.evento}<small>{detalhe(e)}</small></li>)}</ol></Estado>
    </Dialogo>
  )
}
