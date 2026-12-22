import type { Item } from './tipos.ts'

export const FATOS = ['preco', 'custo', 'concorrente', 'estoque', 'cobertura', 'vendas30', 'visitas30', 'conversao', 'atributos', 'titulo', 'situacao'] as const
export type Fato = (typeof FATOS)[number]
export type Unidade = 'dinheiro' | 'numero' | 'dias' | 'bp' | 'texto'
export interface Evidencia { fato: Fato; rotulo: string; unidade: Unidade; valor: number | string | null }

/** Dias que o estoque dura no ritmo dos últimos 30; null sem venda. */
export const cobertura = (i: Item) => (i.vendas30 > 0 ? Math.floor((i.estoque * 30) / i.vendas30) : null)
export const conversaoBp = (i: Item) => (i.visitas30 > 0 ? Math.round((i.vendas30 * 10000) / i.visitas30) : null)

const DEFINICAO: Record<Fato, [string, Unidade, (i: Item) => Evidencia['valor']]> = {
  preco: ['Preço', 'dinheiro', (i) => i.anuncio.preco],
  custo: ['Custo', 'dinheiro', (i) => i.custo],
  concorrente: ['Concorrente', 'dinheiro', (i) => i.concorrente],
  estoque: ['Estoque', 'numero', (i) => i.estoque],
  cobertura: ['Estoque dura', 'dias', cobertura],
  vendas30: ['Vendas em 30 dias', 'numero', (i) => i.vendas30],
  visitas30: ['Visitas em 30 dias', 'numero', (i) => i.visitas30],
  conversao: ['Conversão', 'bp', conversaoBp],
  atributos: ['Atributos', 'texto', (i) => i.atributos.join(', ')],
  titulo: ['Título', 'texto', (i) => i.anuncio.titulo],
  situacao: ['Situação', 'texto', (i) => (i.anuncio.situacao === 'ativo' ? 'No ar' : 'Pausado')],
}

/** O planejador só cita o nome do fato; o valor sai daqui, nunca dele. */
export const evidenciar = (item: Item, fatos: Fato[]): Evidencia[] =>
  [...new Set(fatos)].map((fato) => {
    const [rotulo, unidade, valor] = DEFINICAO[fato]
    return { fato, rotulo, unidade, valor: valor(item) }
  })
