import { z } from 'zod'
import { FATOS, cobertura, conversaoBp, type Fato } from './fatos.ts'
import { inerte } from './regua.ts'
import { contem } from './texto.ts'
import type { Acao, Item } from './tipos.ts'

const Acao_ = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('preco'), para: z.number().int().positive().max(100_000_000) }),
  z.object({ tipo: z.literal('titulo'), para: z.string().trim().min(1).max(500) }),
  z.object({ tipo: z.literal('situacao'), para: z.enum(['ativo', 'pausado']) }),
])
export { Acao_ as AcaoValida }
const Sugestao_ = z.object({
  produtoId: z.number().int(),
  acao: Acao_,
  motivo: z.string().trim().min(1).max(200),
  fatos: z.array(z.enum(FATOS)).min(1),
})
export interface Sugestao { produtoId: number; acao: Acao; motivo: string; fatos: Fato[] }

/**
 * Quem sugere. Pode ser um conjunto de regras ou um modelo de linguagem: por isso a
 * saída é `unknown` e passa por `lerSugestoes`. O planejador não conhece zona nem executa nada.
 */
export interface Planejador { nome: string; planejar(itens: Item[]): Promise<unknown> }

/** Separa o que dá para usar. Malformada, de produto inexistente, repetida ou sem efeito é descartada. */
export function lerSugestoes(bruto: unknown, itens: Item[]) {
  const porId = new Map(itens.map((i) => [i.id, i]))
  const vistas = new Set<string>()
  const validas: Sugestao[] = []
  const lista = Array.isArray(bruto) ? bruto : []
  for (const b of lista) {
    const r = Sugestao_.safeParse(b)
    const item = r.success ? porId.get(r.data.produtoId) : undefined
    if (!r.success || !item || inerte(r.data.acao, item)) continue
    const chave = `${item.id}:${r.data.acao.tipo}`
    if (vistas.has(chave)) continue
    vistas.add(chave)
    validas.push(r.data)
  }
  return { validas, descartadas: Array.isArray(bruto) ? lista.length - validas.length : 1 }
}

const dezena = (v: number) => Math.round(v / 10) * 10

function preco(i: Item): Sugestao | null {
  const p = i.anuncio.preco
  const dias = cobertura(i)
  const conv = conversaoBp(i)
  const s = (para: number, motivo: string, fatos: Fato[]): Sugestao => ({ produtoId: i.id, acao: { tipo: 'preco', para }, motivo, fatos })
  if (i.concorrente !== null && p * 100 > i.concorrente * 102 && i.visitas30 >= 200 && conv !== null && conv < 200)
    return s(i.concorrente, 'Muita visita, pouca venda e concorrente mais barato', ['concorrente', 'visitas30', 'vendas30', 'conversao'])
  if (i.estoque > 0 && i.vendas30 >= 15 && dias !== null && dias <= 10 && (i.concorrente === null || p < i.concorrente))
    return s(Math.min(dezena(p * 1.05), i.concorrente ?? Infinity), 'Estoque acaba antes da reposição', ['estoque', 'cobertura', 'vendas30', 'concorrente'])
  if (i.estoque >= 30 && (dias === null || dias >= 150))
    return s(dezena(p * 0.9), 'Estoque parado', ['estoque', 'cobertura', 'vendas30', 'visitas30'])
  return null
}

const semGrito = (t: string) => {
  const limpo = t.replace(/\s+/g, ' ').trim()
  if (limpo !== limpo.toUpperCase() || limpo === limpo.toLowerCase()) return limpo
  const minusculo = limpo.toLowerCase()
  return minusculo.charAt(0).toUpperCase() + minusculo.slice(1)
}
function titulo(i: Item): Sugestao | null {
  const base = semGrito(i.anuncio.titulo)
  const faltam = i.atributos.filter((a) => !contem(base, a))
  const para = [base, ...faltam].join(', ')
  if (para === i.anuncio.titulo) return null
  const motivo = faltam.length ? `Título não diz: ${faltam.join(', ')}` : 'Título fora do padrão de escrita'
  return { produtoId: i.id, acao: { tipo: 'titulo', para }, motivo, fatos: ['atributos', 'visitas30', 'conversao'] }
}

export function planejarPorRegras(itens: Item[]): Sugestao[] {
  return itens.flatMap((i) => {
    if (i.anuncio.situacao === 'pausado')
      return i.estoque >= 10
        ? [{ produtoId: i.id, acao: { tipo: 'situacao', para: 'ativo' }, motivo: 'Pausado com estoque de volta', fatos: ['estoque', 'vendas30', 'visitas30'] } satisfies Sugestao]
        : []
    if (i.estoque <= 0)
      return [{ produtoId: i.id, acao: { tipo: 'situacao', para: 'pausado' }, motivo: 'Anúncio no ar sem estoque', fatos: ['estoque', 'vendas30', 'visitas30'] } satisfies Sugestao]
    return [preco(i), titulo(i)].filter((s) => s !== null)
  })
}
export const planejadorDeRegras: Planejador = { nome: 'regras', planejar: async (itens) => planejarPorRegras(itens) }
