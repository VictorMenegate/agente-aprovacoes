import { z } from 'zod'
import type { Anuncio } from '../core/tipos.ts'
import type { Canal } from './canal.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { lerProduto } from './repo.ts'
import { registrar } from './trilha.ts'

const Edicao = z.object({
  por: z.string().trim().min(1).max(60),
  custo: z.number().int().min(0).max(100_000_000).optional(),
  estoque: z.number().int().min(0).max(1_000_000).optional(),
  concorrente: z.number().int().positive().max(100_000_000).nullable().optional(),
  travado: z.boolean().optional(),
  preco: z.number().int().positive().max(100_000_000).optional(),
  titulo: z.string().trim().min(1).max(200).optional(),
  situacao: z.enum(['ativo', 'pausado']).optional(),
})

/** Edição feita por uma pessoa: não passa pela régua, mas fica na trilha e muda o que o agente enxerga. */
export async function editarProduto(db: Db, canal: Canal, id: number, bruto: unknown, agora: () => Date) {
  const { por, preco, titulo, situacao, ...interno } = Edicao.parse(bruto)
  const p = lerProduto(db, id)
  const atual = await canal.ler(p.sku)
  const desejado = { preco, titulo, situacao }
  const anuncio = Object.fromEntries(Object.entries(desejado).filter(([k, v]) => v !== undefined && v !== atual[k as keyof Anuncio])) as Partial<Anuncio>
  if (Object.keys(anuncio).length) {
    const chave = `manual-${crypto.randomUUID()}`
    try { await canal.aplicar(chave, p.sku, anuncio) } catch (e) {
      if (!(await canal.recibo(chave))) throw new ErroDeRegra(`${(e as Error).message}. Nada foi alterado.`, 409)
    }
  }
  db.tx(() => {
    const novo = { ...p, ...Object.fromEntries(Object.entries(interno).filter(([, v]) => v !== undefined)) } as typeof p
    db.run('UPDATE produto SET custo = ?, estoque = ?, concorrente = ?, travado = ?, preco_manual_em = CASE WHEN ? THEN ? ELSE preco_manual_em END WHERE id = ?',
      novo.custo, novo.estoque, novo.concorrente, Number(novo.travado), Number(anuncio.preco !== undefined), agora().toISOString(), id)
    const mudou: Record<string, unknown> = {}
    for (const k of ['custo', 'estoque', 'concorrente', 'travado'] as const) if (novo[k] !== p[k]) mudou[k] = { de: p[k], para: novo[k] }
    for (const [k, v] of Object.entries(anuncio)) mudou[k] = { de: atual[k as keyof Anuncio], para: v }
    if (Object.keys(mudou).length) registrar(db, agora(), por, 'editou-produto', null, { sku: p.sku, ...mudou })
  })
  return { ...lerProduto(db, id), anuncio: await canal.ler(p.sku) }
}
