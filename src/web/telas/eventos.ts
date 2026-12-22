import type { Entrada } from '../../core/auditoria.ts'
import { mostrar } from '../comum.tsx'

export const EVENTO: Record<string, string> = {
  rodou: 'varreu o catálogo', propos: 'propôs', barrou: 'barrou', aprovou: 'aprovou', editou: 'aprovou com edição', rejeitou: 'rejeitou', voltou: 'devolveu à fila',
  executou: 'executou', adiou: 'vai tentar de novo', retomou: 'retomou', falhou: 'falhou', repetiu: 'mandou repetir', descartou: 'descartou', devolveu: 'pediu aprovação',
  expirou: 'expirou', 'pediu-desfazer': 'pediu para desfazer', desfez: 'desfez', ligou: 'ligou o agente', desligou: 'desligou o agente',
  'mudou-regua': 'mudou a régua', 'mudou-canal': 'mudou o canal simulado', 'editou-produto': 'editou o produto',
}
export const CAMPO: Record<string, string> = {
  preco: 'preço', titulo: 'título', situacao: 'situação', custo: 'custo', estoque: 'estoque', concorrente: 'concorrente', travado: 'travado',
  taxaBp: 'taxa', margemMinimaBp: 'margem mínima', variacaoVerdeBp: 'variação livre', variacaoMaximaBp: 'variação máxima', tituloMax: 'tamanho do título',
  termosProibidos: 'termos proibidos', zonaTitulo: 'zona de título', zonaPausa: 'zona de pausa', zonaReativar: 'zona de reativação', giroProtegido: 'giro protegido',
  tetoVerde: 'teto automático', tetoDia: 'teto de envios', validadeHoras: 'validade', descansoDias: 'descanso', carenciaSegundos: 'carência',
}
const CANAL: Record<string, string> = { normal: 'normal', recusa: 'fora do ar', perde: 'perde resposta' }
const valor = (campo: string, v: unknown) => (campo.endsWith('Bp') ? `${String((v as number) / 100).replace('.', ',')}%` : Array.isArray(v) ? v.join(', ') || 'nenhum' : mostrar(campo, v))

export function detalhe(e: Entrada): string {
  const d = JSON.parse(e.dados) as Record<string, unknown>
  if (e.evento === 'propos' || e.evento === 'barrou') return `${d.sku}: ${mostrar(d.tipo as string, d.de)} → ${mostrar(d.tipo as string, d.para)}`
  if (e.evento === 'rodou') return `${d.lidos} produtos: ${d.naFila} na fila, ${d.automaticas} automáticas, ${d.barradas} barradas`
  if (e.evento === 'mudou-canal') return CANAL[d.modo as string] ?? ''
  if (e.evento === 'executou') return String(d.chave)
  if (e.evento === 'mudou-regua' || e.evento === 'editou-produto') {
    const mudou = Object.entries(d).filter(([k]) => k !== 'sku').map(([k, v]) => { const m = v as { de: unknown; para: unknown }; return `${CAMPO[k] ?? k} ${valor(k, m.de)} → ${valor(k, m.para)}` }).join('; ')
    return d.sku ? `${d.sku}: ${mudou}` : mudou
  }
  return String(d.erro ?? d.motivo ?? '')
}
