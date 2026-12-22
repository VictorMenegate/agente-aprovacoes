import type { Anuncio } from '../core/tipos.ts'
import type { Db } from './db.ts'

/** O canal não confirmou. Pode ter aplicado ou não: quem chama tenta de novo com a mesma chave. */
export class ErroDeCanal extends Error {}

export interface Canal {
  listar(): Promise<Map<string, Anuncio>>
  ler(sku: string): Promise<Anuncio>
  /** Repetir a mesma chave não aplica duas vezes. */
  aplicar(chave: string, sku: string, mudanca: Partial<Anuncio>): Promise<void>
  /** A chave já foi aplicada? */
  recibo(chave: string): Promise<boolean>
}

export const MODOS = ['normal', 'recusa', 'perde'] as const
export type Modo = (typeof MODOS)[number]
export const lerModo = (db: Db) => db.get<{ modo: Modo }>('SELECT modo FROM canal_modo')?.modo ?? 'normal'
export const gravarModo = (db: Db, modo: Modo) => db.run('INSERT INTO canal_modo (id, modo) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET modo = excluded.modo', modo)

/** Canal de mentira, com os dois jeitos de falhar que importam: recusar antes e perder a resposta depois. */
export function canalSimulado(db: Db): Canal {
  return {
    async listar() {
      return new Map(db.all<Anuncio & { sku: string }>('SELECT * FROM canal_anuncio').map(({ sku, ...a }) => [sku, a]))
    },
    async ler(sku) {
      const a = db.get<Anuncio>('SELECT titulo, preco, situacao FROM canal_anuncio WHERE sku = ?', sku)
      if (!a) throw new ErroDeCanal(`Anúncio ${sku} não existe no canal`)
      return a
    },
    async aplicar(chave, sku, m) {
      const modo = lerModo(db)
      if (modo === 'recusa') throw new ErroDeCanal('Canal fora do ar')
      const novo = db.tx(() => {
        if (db.get('SELECT 1 FROM canal_recibo WHERE chave = ?', chave)) return false
        const { mudou } = db.run('UPDATE canal_anuncio SET titulo = COALESCE(?, titulo), preco = COALESCE(?, preco), situacao = COALESCE(?, situacao) WHERE sku = ?',
          m.titulo ?? null, m.preco ?? null, m.situacao ?? null, sku)
        if (!mudou) throw new ErroDeCanal(`Anúncio ${sku} não existe no canal`)
        db.run('INSERT INTO canal_recibo (chave, sku, em) VALUES (?, ?, ?)', chave, sku, new Date().toISOString())
        return true
      })
      if (modo === 'perde' && novo) throw new ErroDeCanal('Canal não respondeu a tempo')
    },
    async recibo(chave) {
      return db.get('SELECT 1 FROM canal_recibo WHERE chave = ?', chave) !== undefined
    },
  }
}
