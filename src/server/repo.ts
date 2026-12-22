import { inicioDoDia, podeIr, type Estado } from '../core/estados.ts'
import type { Evidencia } from '../core/fatos.ts'
import type { Regua } from '../core/regua.ts'
import type { Acao, Anuncio, Avaliacao, Conferencia, Item, Produto, Tipo, Zona } from '../core/tipos.ts'
import type { Db, Valor } from './db.ts'
import { ErroDeRegra } from './erros.ts'

export const AGENTE = 'agente'

export interface Config { ligado: boolean; versao: number; regua: Regua }
export function lerConfig(db: Db): Config {
  const c = db.get<{ ligado: number; versao: number; regua: string }>('SELECT ligado, versao, regua FROM config')!
  return { ligado: c.ligado === 1, versao: c.versao, regua: JSON.parse(c.regua) as Regua }
}

type LinhaProduto = Omit<Produto, 'atributos' | 'travado'> & { atributos: string; travado: number }
const PRODUTO = 'id, sku, nome, custo, estoque, vendas30, visitas30, concorrente, atributos, travado'
const paraProduto = (l: LinhaProduto): Produto => ({ ...l, atributos: JSON.parse(l.atributos) as string[], travado: l.travado === 1 })
export const lerProdutos = (db: Db) => db.all<LinhaProduto>(`SELECT ${PRODUTO} FROM produto ORDER BY nome`).map(paraProduto)
export function lerProduto(db: Db, id: number) {
  const l = db.get<LinhaProduto>(`SELECT ${PRODUTO} FROM produto WHERE id = ?`, id)
  if (!l) throw new ErroDeRegra('Produto não encontrado', 404)
  return paraProduto(l)
}
export const juntar = (produtos: Produto[], anuncios: Map<string, Anuncio>): Item[] =>
  produtos.flatMap((p) => { const anuncio = anuncios.get(p.sku); return anuncio ? [{ ...p, anuncio }] : [] })

export interface Envio { chave: string; antes: Anuncio | null; tentativas: number; proximoEm: string; posse: number; enviadaEm: string | null; erro: string | null }
export interface Proposta {
  id: number
  produtoId: number
  sku: string
  nome: string
  tipo: Tipo
  de: string | number
  para: string | number
  paraSugerido: string | number
  motivo: string
  evidencias: Evidencia[]
  zona: Zona
  conferencias: Conferencia[]
  origem: 'agente' | 'desfazer'
  desfazId: number | null
  estado: Estado
  criadaEm: string
  expiraEm: string
  decididaEm: string | null
  decididaPor: string | null
  motivoRejeicao: string | null
  executadaEm: string | null
  envio: Envio | null
}
type Linha = Record<string, Valor>
const SELECT = `SELECT p.*, pr.sku, pr.nome, e.chave, e.antes, e.tentativas, e.proximo_em, e.posse, e.enviada_em, e.erro
  FROM proposta p JOIN produto pr ON pr.id = p.produto_id LEFT JOIN envio e ON e.proposta_id = p.id`
const json = (v: Valor | undefined) => JSON.parse(v as string)
const paraProposta = (l: Linha): Proposta => ({
  id: l.id, produtoId: l.produto_id, sku: l.sku, nome: l.nome, tipo: l.tipo,
  de: json(l.de), para: json(l.para), paraSugerido: json(l.para_sugerido), motivo: l.motivo,
  evidencias: json(l.evidencias), zona: l.zona, conferencias: json(l.conferencias), origem: l.origem, desfazId: l.desfaz_id,
  estado: l.estado, criadaEm: l.criada_em, expiraEm: l.expira_em, decididaEm: l.decidida_em, decididaPor: l.decidida_por,
  motivoRejeicao: l.motivo_rejeicao, executadaEm: l.executada_em,
  envio: l.chave === null ? null : {
    chave: l.chave, antes: l.antes === null ? null : json(l.antes), tentativas: l.tentativas,
    proximoEm: l.proximo_em, posse: l.posse, enviadaEm: l.enviada_em, erro: l.erro,
  },
}) as Proposta

export const lerPropostas = (db: Db, onde: string, ...p: Valor[]) => db.all<Linha>(`${SELECT} ${onde}`, ...p).map(paraProposta)
export function lerProposta(db: Db, id: number) {
  const [p] = lerPropostas(db, 'WHERE p.id = ?', id)
  if (!p) throw new ErroDeRegra('Proposta não encontrada', 404)
  return p
}
export const acaoDe = (p: Proposta, para = p.para) => ({ tipo: p.tipo, para }) as Acao

/** Troca de estado por comparação: só um dos concorrentes vê `true`. Com `posse`, só quem reivindicou por último. */
export function mover(db: Db, id: number, de: Estado, para: Estado, posse?: number) {
  if (!podeIr(de, para)) throw new Error(`Caminho inválido: ${de} para ${para}`)
  return posse === undefined
    ? db.run('UPDATE proposta SET estado = ? WHERE id = ? AND estado = ?', para, id, de).mudou === 1
    : db.run('UPDATE proposta SET estado = ? WHERE id = ? AND estado = ? AND EXISTS (SELECT 1 FROM envio WHERE proposta_id = proposta.id AND posse = ?)', para, id, de, posse).mudou === 1
}

/** Leva a proposta para a caixa de saída. Cada aprovação ganha uma chave nova; tentativas da mesma aprovação dividem a chave. */
export function aprovar(db: Db, id: number, por: string, agora: Date, carenciaSegundos: number) {
  db.run('UPDATE proposta SET decidida_em = ?, decidida_por = ?, aprovacoes = aprovacoes + 1 WHERE id = ?', agora.toISOString(), por, id)
  db.run('DELETE FROM envio WHERE proposta_id = ?', id)
  db.run(`INSERT INTO envio (proposta_id, chave, proximo_em) SELECT id, 'proposta-' || id || '-' || aprovacoes, ? FROM proposta WHERE id = ?`,
    new Date(agora.getTime() + carenciaSegundos * 1000).toISOString(), id)
}
export const gravarAvaliacao = (db: Db, id: number, a: Avaliacao) =>
  db.run('UPDATE proposta SET zona = ?, conferencias = ? WHERE id = ?', a.zona, JSON.stringify(a.conferencias), id)

/**
 * Preço de onde a variação conta: o que valia antes da primeira mudança automática que ninguém viu.
 * Sem isso, três reduções de 3% seguidas passariam sozinhas. Zera a cada decisão humana e em 7 dias.
 */
export function precoReferencia(db: Db, produtoId: number, atual: number, agora: Date) {
  const semana = new Date(agora.getTime() - 7 * 86_400_000).toISOString()
  const marco = db.get<{ em: string | null }>(`SELECT MAX(em) AS em FROM (
      SELECT preco_manual_em AS em FROM produto WHERE id = ?
      UNION ALL SELECT executada_em FROM proposta WHERE produto_id = ? AND tipo = 'preco' AND estado = 'executada' AND origem = 'agente' AND decidida_por <> ?)`,
    produtoId, produtoId, AGENTE)?.em ?? ''
  const antes = db.get<{ antes: string }>(`SELECT e.antes FROM proposta p JOIN envio e ON e.proposta_id = p.id
      WHERE p.produto_id = ? AND p.tipo = 'preco' AND p.estado = 'executada' AND p.origem = 'agente' AND p.decidida_por = ? AND p.executada_em > ?
      ORDER BY p.executada_em, p.id LIMIT 1`, produtoId, AGENTE, marco > semana ? marco : semana)?.antes
  return antes ? (JSON.parse(antes) as Anuncio).preco : atual
}

/** Aprovações automáticas de hoje. */
export const automaticasHoje = (db: Db, agora: Date) =>
  db.get<{ n: number }>("SELECT COUNT(*) AS n FROM proposta WHERE decidida_por = ? AND origem = 'agente' AND decidida_em >= ?", AGENTE, inicioDoDia(agora).toISOString())!.n
/** Envios de hoje, contando os que estão saindo agora. Desfazer não gasta teto. */
export const enviosHoje = (db: Db, agora: Date) =>
  db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM proposta p JOIN envio e ON e.proposta_id = p.id
    WHERE p.origem = 'agente' AND (e.enviada_em >= ? OR (p.estado = 'enviando' AND e.enviada_em IS NULL))`, inicioDoDia(agora).toISOString())!.n
