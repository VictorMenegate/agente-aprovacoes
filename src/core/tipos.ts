export type Zona = 'verde' | 'amarela' | 'vermelha'
export type Situacao = 'ativo' | 'pausado'
export type Tipo = 'preco' | 'titulo' | 'situacao'
export type Acao =
  | { tipo: 'preco'; para: number }
  | { tipo: 'titulo'; para: string }
  | { tipo: 'situacao'; para: Situacao }

/** O que está publicado no canal. Dinheiro em centavos. */
export interface Anuncio { titulo: string; preco: number; situacao: Situacao }
export interface Produto {
  id: number
  sku: string
  nome: string
  custo: number
  estoque: number
  vendas30: number
  visitas30: number
  concorrente: number | null
  /** O que o título precisa dizer. */
  atributos: string[]
  /** Produto em que o agente não mexe. */
  travado: boolean
}
export interface Item extends Produto { anuncio: Anuncio }

export interface Conferencia { regra: string; zona: Zona; texto: string }
export interface Avaliacao { zona: Zona; conferencias: Conferencia[] }
