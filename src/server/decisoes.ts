import { ABERTOS } from '../core/estados.ts'
import { AcaoValida } from '../core/planejador.ts'
import { avaliar, inerte } from '../core/regua.ts'
import type { Item } from '../core/tipos.ts'
import type { Canal } from './canal.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { concluir } from './executor.ts'
import { acaoDe, aprovar, gravarAvaliacao, lerConfig, lerProduto, lerProposta, mover, precoReferencia, type Proposta } from './repo.ts'
import { listaSql } from './rodada.ts'
import { registrar } from './trilha.ts'

const conflito = (m: string) => new ErroDeRegra(m, 409)
const exigir = (p: Proposta, estado: Proposta['estado'], m = 'Essa proposta já foi decidida') => { if (p.estado !== estado) throw conflito(m) }

/** Aprova como está ou com outro valor. Editar não contorna a régua. */
export async function aprovarProposta(db: Db, canal: Canal, id: number, por: string, editado: unknown, agora: Date) {
  const anuncio = await canal.ler(lerProposta(db, id).sku)
  db.tx(() => {
    const p = lerProposta(db, id)
    exigir(p, 'proposta')
    if (p.expiraEm <= agora.toISOString()) throw conflito('Essa proposta venceu')
    if (anuncio[p.tipo] !== p.de) throw conflito('O anúncio mudou depois da proposta. Varra de novo.')
    const acao = editado === undefined ? acaoDe(p) : AcaoValida.parse({ tipo: p.tipo, para: editado })
    const item: Item = { ...lerProduto(db, p.produtoId), anuncio }
    if (inerte(acao, item)) throw new ErroDeRegra('O valor é igual ao atual')
    const { regua } = lerConfig(db)
    const a = avaliar(acao, item, regua, precoReferencia(db, p.produtoId, anuncio.preco, agora))
    if (a.zona === 'vermelha') throw new ErroDeRegra(a.conferencias.filter((c) => c.zona === 'vermelha').map((c) => c.texto).join('; '))
    mover(db, id, 'proposta', 'aprovada')
    db.run('UPDATE proposta SET para = ? WHERE id = ?', JSON.stringify(acao.para), id)
    gravarAvaliacao(db, id, a)
    aprovar(db, id, por, agora, regua.carenciaSegundos)
    registrar(db, agora, por, acao.para === p.paraSugerido ? 'aprovou' : 'editou', id, acao.para === p.paraSugerido ? { para: acao.para } : { sugerido: p.paraSugerido, para: acao.para })
  })
}

export function rejeitar(db: Db, id: number, por: string, motivo: string, agora: Date) {
  db.tx(() => {
    exigir(lerProposta(db, id), 'proposta')
    mover(db, id, 'proposta', 'rejeitada')
    db.run('UPDATE proposta SET decidida_em = ?, decidida_por = ?, motivo_rejeicao = ? WHERE id = ?', agora.toISOString(), por, motivo, id)
    registrar(db, agora, por, 'rejeitou', id, { motivo })
  })
}

/** Volta atrás numa decisão que ainda não saiu daqui. Depois do primeiro envio o caminho é desfazer. */
export function voltar(db: Db, id: number, por: string, agora: Date) {
  db.tx(() => {
    const p = lerProposta(db, id)
    const semEnvio = p.origem === 'agente' && !p.envio?.enviadaEm
    if (!semEnvio || (p.estado !== 'aprovada' && p.estado !== 'rejeitada')) throw conflito('Já foi enviada. Desfaça em Execuções.')
    if (p.estado === 'rejeitada' && db.get(`SELECT 1 FROM proposta WHERE produto_id = ? AND tipo = ? AND estado IN (${listaSql(ABERTOS)})`, p.produtoId, p.tipo))
      throw conflito('Já há outra proposta para este produto')
    mover(db, id, p.estado, 'proposta')
    db.run('DELETE FROM envio WHERE proposta_id = ?', id)
    db.run('UPDATE proposta SET para = para_sugerido, decidida_em = NULL, decidida_por = NULL, motivo_rejeicao = NULL WHERE id = ?', id)
    registrar(db, agora, por, 'voltou', id)
  })
}

export function repetir(db: Db, id: number, por: string, agora: Date) {
  db.tx(() => {
    exigir(lerProposta(db, id), 'falhou', 'Só dá para repetir o que falhou')
    mover(db, id, 'falhou', 'aprovada')
    db.run('UPDATE envio SET tentativas = 0, proximo_em = ? WHERE proposta_id = ?', agora.toISOString(), id)
    registrar(db, agora, por, 'repetiu', id)
  })
}

/** Encerra uma falha. Antes pergunta ao canal se, apesar do erro, a mudança entrou. */
export async function descartar(db: Db, canal: Canal, id: number, por: string, agora: Date): Promise<{ aplicada: boolean }> {
  const p = lerProposta(db, id)
  exigir(p, 'falhou', 'Só dá para descartar o que falhou')
  if (p.envio!.antes && (await canal.recibo(p.envio!.chave))) return { aplicada: concluir(db, id, 'falhou', agora) }
  db.tx(() => {
    if (!mover(db, id, 'falhou', 'rejeitada')) throw conflito('Essa proposta já mudou')
    db.run("UPDATE proposta SET decidida_em = ?, decidida_por = ?, motivo_rejeicao = 'Descartada após falha' WHERE id = ?", agora.toISOString(), por, id)
    registrar(db, agora, por, 'descartou', id)
  })
  return { aplicada: false }
}

/** Desfazer é uma proposta ao contrário, já aprovada, que sai pela mesma caixa de saída. */
export async function desfazer(db: Db, canal: Canal, id: number, por: string, agora: Date) {
  const { sku } = lerProposta(db, id)
  const anuncio = await canal.ler(sku)
  return db.tx(() => {
    const p = lerProposta(db, id)
    if (p.origem !== 'agente') throw conflito('Isto já é um desfazer')
    exigir(p, 'executada', 'Só dá para desfazer o que foi executado')
    if (anuncio[p.tipo] !== p.para) throw conflito('O anúncio mudou depois desta execução. Desfazer apagaria a mudança mais nova.')
    if (db.get("SELECT 1 FROM proposta WHERE desfaz_id = ? AND estado <> 'rejeitada'", id)) throw conflito('Já está sendo desfeita')
    // Uma sugestão parada na fila não segura o desfazer; um envio em curso, sim.
    for (const o of db.all<{ id: number }>("SELECT id FROM proposta WHERE produto_id = ? AND tipo = ? AND estado = 'proposta'", p.produtoId, p.tipo)) {
      mover(db, o.id, 'proposta', 'expirada')
      registrar(db, agora, por, 'expirou', o.id, { motivo: `desfazer da ${id}` })
    }
    if (db.get(`SELECT 1 FROM proposta WHERE produto_id = ? AND tipo = ? AND estado IN (${listaSql(ABERTOS)})`, p.produtoId, p.tipo)) throw conflito('Há outro envio em curso para este produto')
    const antes = JSON.stringify(p.envio!.antes![p.tipo])
    const em = agora.toISOString()
    const novo = db.run(`INSERT INTO proposta (produto_id, tipo, de, para, para_sugerido, motivo, evidencias, zona, conferencias, origem, desfaz_id, estado, criada_em, expira_em)
      VALUES (?, ?, ?, ?, ?, ?, '[]', 'amarela', '[]', 'desfazer', ?, 'aprovada', ?, ?)`, p.produtoId, p.tipo, JSON.stringify(p.para), antes, antes, `Desfaz a ${id}`, id, em, em).id
    aprovar(db, novo, por, agora, 0)
    registrar(db, agora, por, 'pediu-desfazer', novo, { desfaz: id })
    return { id: novo }
  })
}
