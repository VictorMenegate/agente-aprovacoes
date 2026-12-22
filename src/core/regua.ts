import { z } from 'zod'
import { contem, emPct, emReais } from './texto.ts'
import type { Acao, Avaliacao, Conferencia, Item, Zona } from './tipos.ts'

const bp = z.number().int().min(0).max(10000)
const zona = z.enum(['verde', 'amarela', 'vermelha'])
/** Percentuais em pontos-base: 300 é 3%. */
export const Regua = z.object({
  taxaBp: bp.max(9000),
  margemMinimaBp: bp,
  variacaoVerdeBp: bp,
  variacaoMaximaBp: bp,
  tituloMax: z.number().int().min(20).max(200),
  termosProibidos: z.array(z.string().trim().min(1).max(40)).max(50),
  zonaTitulo: zona,
  zonaPausa: zona,
  zonaReativar: zona,
  /** Vendas em 30 dias a partir das quais pausar sempre passa por uma pessoa. */
  giroProtegido: z.number().int().min(1).max(100000),
  tetoVerde: z.number().int().min(0).max(1000),
  tetoDia: z.number().int().min(0).max(1000),
  validadeHoras: z.number().int().min(1).max(720),
  descansoDias: z.number().int().min(0).max(90),
  carenciaSegundos: z.number().int().min(0).max(600),
}).refine((r) => r.variacaoVerdeBp <= r.variacaoMaximaBp, { path: ['variacaoVerdeBp'], message: 'a variação livre não pode passar da máxima' })
  .refine((r) => r.tetoVerde <= r.tetoDia, { path: ['tetoVerde'], message: 'o teto automático não pode passar do total' })
export type Regua = z.infer<typeof Regua>

const peso: Record<Zona, number> = { verde: 0, amarela: 1, vermelha: 2 }
export const pior = (zonas: Zona[]): Zona => zonas.reduce<Zona>((a, b) => (peso[b] > peso[a] ? b : a), 'verde')

/** Lucro em décimos de milésimo de centavo, para comparar sem arredondar. */
const lucro10k = (preco: number, custo: number, r: Regua) => preco * (10000 - r.taxaBp) - custo * 10000
export const margemBp = (preco: number, custo: number, r: Regua) => Math.round(lucro10k(preco, custo, r) / preco)
export const variacaoBp = (de: number, para: number) => Math.round(((para - de) * 10000) / de)

/** A ação não muda nada no anúncio atual. */
export const inerte = (acao: Acao, item: Item) => item.anuncio[acao.tipo] === acao.para

/**
 * Decide a zona de uma ação. Cada regra dá o seu parecer e vale o pior.
 * `referencia` é o preço de onde a variação conta: ver `precoReferencia` no servidor.
 */
export function avaliar(acao: Acao, item: Item, regua: Regua, referencia = item.anuncio.preco): Avaliacao {
  const c: Conferencia[] = []
  const nota = (regra: string, zona: Zona, texto: string) => c.push({ regra, zona, texto })

  if (item.travado) nota('trava', 'vermelha', 'Produto travado para o agente')
  if (inerte(acao, item)) nota('efeito', 'vermelha', 'Não muda nada no anúncio')

  if (acao.tipo === 'preco') {
    const atual = item.anuncio.preco
    if (acao.para <= 0) return { zona: 'vermelha', conferencias: [...c, { regra: 'margem', zona: 'vermelha', texto: 'Preço precisa ser maior que zero' }] }
    const m = emPct(margemBp(acao.para, item.custo, regua))
    const min = emPct(regua.margemMinimaBp)
    if (lucro10k(acao.para, item.custo, regua) >= regua.margemMinimaBp * acao.para) nota('margem', 'verde', `Margem ${m}, mínimo ${min}`)
    // Subir um preço que já estava abaixo do mínimo melhora a situação: não faz sentido proibir.
    else if (acao.para > atual) nota('margem', 'amarela', `Margem ${m}, ainda abaixo de ${min}`)
    else nota('margem', 'vermelha', `Margem ${m}, abaixo do mínimo de ${min}`)

    const desvio = Math.abs(acao.para - referencia) * 10000
    const v = emPct(variacaoBp(referencia, acao.para), true)
    const base = referencia === atual ? '' : ` desde ${emReais(referencia)}`
    if (desvio <= regua.variacaoVerdeBp * referencia) nota('variacao', 'verde', `Variação ${v}${base}, livre até ${emPct(regua.variacaoVerdeBp)}`)
    else if (desvio <= regua.variacaoMaximaBp * referencia) nota('variacao', 'amarela', `Variação ${v}${base}, livre só até ${emPct(regua.variacaoVerdeBp)}`)
    else nota('variacao', 'vermelha', `Variação ${v}${base}, máximo ${emPct(regua.variacaoMaximaBp)}`)
  } else if (acao.tipo === 'titulo') {
    const n = [...acao.para.trim()].length
    nota('tamanho', n > 0 && n <= regua.tituloMax ? 'verde' : 'vermelha', `${n} de ${regua.tituloMax} caracteres`)
    const achados = regua.termosProibidos.filter((t) => contem(acao.para, t))
    nota('termos', achados.length ? 'vermelha' : 'verde', achados.length ? `Termo proibido: ${achados.join(', ')}` : 'Sem termo proibido')
    nota('tipo', regua.zonaTitulo, porTipo('Título', regua.zonaTitulo))
  } else if (acao.para === 'pausado') {
    nota('tipo', regua.zonaPausa, porTipo('Pausa', regua.zonaPausa))
    nota('estoque', item.estoque > 0 ? 'amarela' : 'verde', item.estoque > 0 ? `Ainda há ${item.estoque} em estoque` : 'Sem estoque')
    const protegido = item.vendas30 >= regua.giroProtegido
    nota('giro', protegido ? 'amarela' : 'verde', `${item.vendas30} vendas em 30 dias, protegido a partir de ${regua.giroProtegido}`)
  } else {
    nota('tipo', regua.zonaReativar, porTipo('Reativação', regua.zonaReativar))
    nota('estoque', item.estoque > 0 ? 'verde' : 'vermelha', item.estoque > 0 ? `${item.estoque} em estoque` : 'Sem estoque para vender')
  }
  return { zona: pior(c.map((x) => x.zona)), conferencias: c }
}

const porTipo = (nome: string, z: Zona) =>
  `${nome}: ${z === 'verde' ? 'o agente executa' : z === 'amarela' ? 'pede aprovação' : 'proibido ao agente'}`

/** Faixas contíguas de zona entre dois preços, calculadas pela própria régua. */
export function faixasDePreco(item: Item, regua: Regua, referencia: number, min: number, max: number, passos = 200) {
  const faixas: { zona: Zona; de: number; ate: number }[] = []
  // O preço atual é um ponto sem efeito no meio da faixa verde; não deve aparecer como proibido.
  const zonaEm = (p: number) => pior(avaliar({ tipo: 'preco', para: p }, item, regua, referencia).conferencias.filter((c) => c.regra !== 'efeito').map((c) => c.zona))
  for (let i = 0; i < passos; i++) {
    const p = Math.max(1, Math.round(min + ((max - min) * (i + 0.5)) / passos))
    const z = zonaEm(p)
    const ultima = faixas.at(-1)
    if (ultima?.zona === z) ultima.ate = (i + 1) / passos
    else faixas.push({ zona: z, de: i / passos, ate: (i + 1) / passos })
  }
  return faixas
}
