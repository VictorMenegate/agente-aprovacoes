import { describe, expect, test } from 'vitest'
import { Regua, avaliar, faixasDePreco, margemBp, pior, variacaoBp } from '../src/core/regua.ts'
import type { Acao, Item } from '../src/core/tipos.ts'
import { REGUA_INICIAL } from '../src/server/semente.ts'

const regua: Regua = { ...REGUA_INICIAL, taxaBp: 1000, margemMinimaBp: 2000, variacaoVerdeBp: 300, variacaoMaximaBp: 1000 }
const item = (m: Partial<Item> = {}): Item => ({
  id: 1, sku: 'X', nome: 'X', custo: 5000, estoque: 10, vendas30: 5, visitas30: 100, concorrente: null, atributos: [], travado: false,
  anuncio: { titulo: 'Café', preco: 10000, situacao: 'ativo' }, ...m,
})
const preco = (para: number): Acao => ({ tipo: 'preco', para })
const zonaDe = (a: Acao, i = item(), r = regua, ref?: number) => avaliar(a, i, r, ref).zona

describe('preço', () => {
  test.each([
    [10300, 'verde'], [10301, 'amarela'], [9700, 'verde'], [9699, 'amarela'],
    [11000, 'amarela'], [11001, 'vermelha'], [9000, 'amarela'], [8999, 'vermelha'],
  ] as const)('limites exatos: %i é %s', (p, z) => expect(zonaDe(preco(p))).toBe(z))

  test('margem mínima compara sem arredondar', () => {
    // 10% de taxa e 20% de margem: o piso é custo / 0,7.
    const i = item({ custo: 7000 })
    const r = { ...regua, variacaoMaximaBp: 10000 }
    expect(zonaDe(preco(9999), i, r)).toBe('vermelha')
    expect(zonaDe(preco(10000), { ...i, anuncio: { ...i.anuncio, preco: 10100 } }, r)).toBe('verde')
    expect(margemBp(9999, 7000, r)).toBe(1999)
    // Arredondada dá 20%, mas falta uma fração: continua barrada.
    expect(margemBp(1000000, 700010, r)).toBe(2000)
    expect(zonaDe(preco(1000000), item({ custo: 700010, anuncio: { titulo: 'x', preco: 1000100, situacao: 'ativo' } }), r)).toBe('vermelha')
  })
  test('subir preço que já está abaixo do mínimo pede aprovação em vez de ser proibido', () => {
    const i = item({ custo: 8000 })
    expect(zonaDe(preco(10200), i)).toBe('amarela')
    expect(zonaDe(preco(9900), i)).toBe('vermelha')
  })
  test('a variação conta da referência, não do preço atual', () => {
    const i = item({ anuncio: { titulo: 'Café', preco: 9750, situacao: 'ativo' } })
    expect(zonaDe(preco(9500), i)).toBe('verde')
    expect(zonaDe(preco(9500), i, regua, 10000)).toBe('amarela')
    expect(avaliar(preco(9500), i, regua, 10000).conferencias.find((c) => c.regra === 'variacao')!.texto).toContain('desde R$ 100,00')
  })
  test('zero e negativo não dividem por zero', () => {
    expect(zonaDe(preco(0))).toBe('vermelha')
    expect(zonaDe(preco(-5))).toBe('vermelha')
  })
  test('faixas cobrem o eixo sem buraco e concordam com a régua', () => {
    const f = faixasDePreco(item(), regua, 10000, 8000, 12000)
    expect(f.map((x) => x.zona)).toEqual(['vermelha', 'amarela', 'verde', 'amarela', 'vermelha'])
    expect(f[0]!.de).toBe(0)
    expect(f.at(-1)!.ate).toBe(1)
    f.slice(1).forEach((x, i) => expect(x.de).toBe(f[i]!.ate))
  })
  test('variação em pontos-base', () => { expect(variacaoBp(10000, 9100)).toBe(-900) })
})

describe('título', () => {
  const t = (para: string): Acao => ({ tipo: 'titulo', para })
  test('zona vem da configuração', () => {
    expect(zonaDe(t('Café bom'))).toBe('amarela')
    expect(zonaDe(t('Café bom'), item(), { ...regua, zonaTitulo: 'verde' })).toBe('verde')
    expect(zonaDe(t('Café bom'), item(), { ...regua, zonaTitulo: 'vermelha' })).toBe('vermelha')
  })
  test('tamanho no limite', () => {
    expect(zonaDe(t('a'.repeat(60)))).toBe('amarela')
    expect(zonaDe(t('a'.repeat(61)))).toBe('vermelha')
  })
  test('termo proibido ignora acento e caixa, mas só casa palavra inteira', () => {
    expect(zonaDe(t('Café em PROMOCAO!'))).toBe('vermelha')
    expect(zonaDe(t('Café frete-gratis'))).toBe('vermelha')
    expect(zonaDe(t('Café promocaozinha'))).toBe('amarela')
  })
})

describe('situação', () => {
  const pausa: Acao = { tipo: 'situacao', para: 'pausado' }
  const volta: Acao = { tipo: 'situacao', para: 'ativo' }
  test('sem estoque e giro baixo pausa sozinho', () => expect(zonaDe(pausa, item({ estoque: 0 }))).toBe('verde'))
  test('com estoque, uma pessoa decide', () => expect(zonaDe(pausa, item({ estoque: 1 }))).toBe('amarela'))
  test('giro protegido, uma pessoa decide', () => {
    expect(zonaDe(pausa, item({ estoque: 0, vendas30: 39 }))).toBe('verde')
    expect(zonaDe(pausa, item({ estoque: 0, vendas30: 40 }))).toBe('amarela')
  })
  test('não reativa sem estoque', () => {
    const p = { titulo: 'x', preco: 100, situacao: 'pausado' } as const
    expect(zonaDe(volta, item({ anuncio: p, estoque: 0 }))).toBe('vermelha')
    expect(zonaDe(volta, item({ anuncio: p, estoque: 1 }))).toBe('amarela')
  })
})

test('trava e ação sem efeito são sempre vermelhas', () => {
  expect(zonaDe(preco(10100), item({ travado: true }))).toBe('vermelha')
  expect(zonaDe(preco(10000))).toBe('vermelha')
})
test('pior zona', () => {
  expect(pior([])).toBe('verde')
  expect(pior(['verde', 'vermelha', 'amarela'])).toBe('vermelha')
})
test('régua incoerente é recusada', () => {
  expect(Regua.safeParse({ ...regua, variacaoVerdeBp: 1100 }).success).toBe(false)
  expect(Regua.safeParse({ ...regua, tetoVerde: 21 }).success).toBe(false)
  expect(Regua.safeParse(regua).success).toBe(true)
})
