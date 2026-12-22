import { createContext, useContext, useEffect } from 'react'
import type { Estado } from '../core/estados.ts'
import type { Unidade } from '../core/fatos.ts'
import type { Item, Tipo, Zona } from '../core/tipos.ts'
import type { Proposta } from '../server/repo.ts'
import { api, useDados } from './kit/api.ts'
import { dinheiro, numero, pct } from './kit/formato.ts'
import { Selo, type Tom } from './kit/ui.tsx'

export interface Painel {
  ligado: boolean; canal: 'normal' | 'recusa' | 'perde'; naFila: number; falhas: number; saindo: number
  automaticas: number; tetoVerde: number; envios: number; tetoDia: number; ultimaRodada: string | null
}
export type NaFila = Proposta & { item: Item; referencia: number }

export const OPERADORES = ['Rita Campos', 'Davi Moraes', 'Lia Prado']
export const Contexto = createContext<{ painel?: Painel; por: string; recarregar: () => Promise<void> }>({ por: OPERADORES[0]!, recarregar: async () => {} })
export const useApp = () => useContext(Contexto)

/** Recarrega sozinho enquanto a página está à vista. */
export function useVivo<T>(url: string, ms = 2000) {
  const d = useDados<T>(url)
  const { recarregar } = d
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void recarregar() }, ms)
    return () => clearInterval(t)
  }, [recarregar, ms])
  return d
}
/** Envia com o nome de quem está usando. */
export function useAcao() {
  const { por, recarregar } = useApp()
  return async <T,>(url: string, extra: object = {}, metodo = 'POST') => {
    const r = await api<T>(url, metodo, { por, ...extra })
    void recarregar()
    return r
  }
}

export const NOME_TIPO: Record<Tipo, string> = { preco: 'Preço', titulo: 'Título', situacao: 'Situação' }
export const NOME_ZONA: Record<Zona, string> = { verde: 'Verde', amarela: 'Amarela', vermelha: 'Vermelha' }
const TOM_ZONA: Record<Zona, Tom> = { verde: 'bom', amarela: 'aviso', vermelha: 'ruim' }
export const SeloZona = ({ zona }: { zona: Zona }) => <Selo tom={TOM_ZONA[zona]}>{NOME_ZONA[zona]}</Selo>
export const ESTADO: Record<Estado, [string, Tom]> = {
  proposta: ['Na fila', 'aviso'], barrada: ['Barrada', 'ruim'], aprovada: ['Aprovada', 'destaque'], enviando: ['Enviando', 'destaque'],
  executada: ['Executada', 'bom'], falhou: ['Falhou', 'ruim'], rejeitada: ['Rejeitada', 'neutro'], expirada: ['Expirada', 'neutro'], desfeita: ['Desfeita', 'neutro'],
}
export const SeloEstado = ({ estado }: { estado: Estado }) => <Selo tom={ESTADO[estado][1]}>{ESTADO[estado][0]}</Selo>

export const mostrar = (tipo: string, v: unknown) =>
  tipo === 'preco' || tipo === 'custo' || tipo === 'concorrente' ? (v === null ? 'sem' : dinheiro(v as number))
    : v === 'ativo' ? 'No ar' : v === 'pausado' ? 'Pausado' : v === true ? 'sim' : v === false ? 'não' : String(v)
export const valorDeFato = (unidade: Unidade, v: string | number | null) =>
  v === null ? 'sem dado' : unidade === 'dinheiro' ? dinheiro(v as number) : unidade === 'bp' ? pct((v as number) / 10000)
    : unidade === 'dias' ? `${numero(v as number)} dias` : typeof v === 'number' ? numero(v) : v
export const Mudanca = ({ p }: { p: Pick<Proposta, 'tipo' | 'de' | 'para'> }) =>
  p.tipo === 'titulo' ? <span className="mudanca">{String(p.para)}</span>
    : <span className="mudanca"><s>{mostrar(p.tipo, p.de)}</s> {mostrar(p.tipo, p.para)}</span>

export function falta(iso: string) {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60_000)
  return min < 1 ? 'agora' : min < 60 ? `${min} min` : `${Math.round(min / 60)} h`
}
