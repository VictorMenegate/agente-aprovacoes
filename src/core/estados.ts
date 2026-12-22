export const ESTADOS = ['proposta', 'barrada', 'aprovada', 'enviando', 'executada', 'falhou', 'rejeitada', 'expirada', 'desfeita'] as const
export type Estado = (typeof ESTADOS)[number]

const CAMINHOS: Record<Estado, readonly Estado[]> = {
  proposta: ['aprovada', 'rejeitada', 'expirada'],
  // Zona vermelha: fica registrada, e daqui não sai.
  barrada: [],
  aprovada: ['enviando', 'proposta'],
  // Volta a aprovada para tentar de novo; volta a proposta se a aprovação automática deixou de valer.
  enviando: ['executada', 'falhou', 'aprovada', 'proposta'],
  // Executada: a resposta tinha se perdido e o canal confirma que aplicou.
  falhou: ['aprovada', 'rejeitada', 'executada'],
  executada: ['desfeita'],
  rejeitada: ['proposta'],
  expirada: [],
  desfeita: [],
}
export const podeIr = (de: Estado, para: Estado) => CAMINHOS[de].includes(para)

/** Enquanto está num destes, o produto não recebe outra proposta do mesmo tipo. */
export const ABERTOS: readonly Estado[] = ['proposta', 'aprovada', 'enviando', 'falhou']

export const MAX_TENTATIVAS = 3
/** Posse de quem reivindicou e sumiu (processo caiu) vale isto. */
export const POSSE_MS = 60_000
/** Espera antes da próxima tentativa; null quando acabaram. */
export const esperaMs = (tentativas: number) => (tentativas >= MAX_TENTATIVAS ? null : 5_000 * 4 ** (tentativas - 1))

// Brasília, sem horário de verão. O teto do dia vira à meia-noite da loja, não à do UTC.
const FUSO_MS = -3 * 3_600_000
const DIA_MS = 86_400_000
export const inicioDoDia = (agora: Date) => new Date(Math.floor((agora.getTime() + FUSO_MS) / DIA_MS) * DIA_MS - FUSO_MS)
