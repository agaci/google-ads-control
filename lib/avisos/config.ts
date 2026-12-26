// As Definições dos avisos: quem recebe os alertas da vigia, por onde, e os limites das regras. Puro (sem BD): também
// o usa o formulário da página (componente do browser).

import { TRAVOES, type Travoes } from '../escrita/travoes';
import { CONFIG_VIGIA, type ConfigVigia } from '../vigia/regras';

export type ConfigAvisos = {
  /** Mandar os alertas. Desligado, ficam só no ecrã. */
  ligado: boolean;
  /** Os administradores (ids da weby) que recebem por email. */
  emails: string[];
  /** Mandar push aos browsers que o pediram (cada um activa no seu, na página Definições). */
  push: boolean;
  /** Avisar também quando um alerta se resolve. */
  avisarFecho: boolean;
  /** Lembrar os alertas críticos que continuam abertos, de N em N horas (0: nunca). */
  lembrarHoras: number;
  vigia: ConfigVigia;
  /** Os travões das alterações (fase 2): o orçamento máximo por dia e a subida que pede uma segunda confirmação. */
  travoes: Travoes;
};

export const CONFIG_AVISOS: ConfigAvisos = { ligado: true, emails: [], push: true, avisarFecho: true, lembrarHoras: 24, vigia: CONFIG_VIGIA, travoes: TRAVOES };

export const LIMITES_TRAVOES: Record<keyof Travoes, [number, number]> = { orcamentoMax: [5, 5000], subidaPct: [5, 500], cpcMax: [0.5, 100] };

/** Os limites aceites para cada número (o que vier de fora disto fica no limite). */
export const LIMITES_VIGIA: Record<keyof ConfigVigia, [number, number]> = {
  minCliques: [1, 1000],
  horasSemCarregamento: [24, 240],
  horasSemPedidoCsv: [24, 168],
  quedaTaxa: [0.05, 0.95],
  horasSemSync: [2, 48],
};

function numero(v: unknown, [min, max]: [number, number], omissao: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : omissao;
}

/** Uma configuração completa e dentro dos limites, a partir do que estiver gravado (ou vier do formulário). */
export function configCompleta(d: unknown): ConfigAvisos {
  const o = (d ?? {}) as Partial<Record<keyof ConfigAvisos, unknown>>;
  const v = (o.vigia ?? {}) as Partial<Record<keyof ConfigVigia, unknown>>;
  const vigia = Object.fromEntries(
    (Object.keys(LIMITES_VIGIA) as (keyof ConfigVigia)[]).map((k) => [k, numero(v[k], LIMITES_VIGIA[k], CONFIG_VIGIA[k])]),
  ) as ConfigVigia;
  vigia.minCliques = Math.round(vigia.minCliques);
  const t = (o.travoes ?? {}) as Partial<Record<keyof Travoes, unknown>>;
  const travoes: Travoes = {
    orcamentoMax: Math.round(numero(t.orcamentoMax, LIMITES_TRAVOES.orcamentoMax, TRAVOES.orcamentoMax)),
    subidaPct: Math.round(numero(t.subidaPct, LIMITES_TRAVOES.subidaPct, TRAVOES.subidaPct)),
    cpcMax: Math.round(numero(t.cpcMax, LIMITES_TRAVOES.cpcMax, TRAVOES.cpcMax) * 100) / 100,
  };
  return {
    ligado: typeof o.ligado === 'boolean' ? o.ligado : CONFIG_AVISOS.ligado,
    emails: Array.isArray(o.emails) ? [...new Set(o.emails.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 64))].slice(0, 50) : [],
    push: typeof o.push === 'boolean' ? o.push : CONFIG_AVISOS.push,
    avisarFecho: typeof o.avisarFecho === 'boolean' ? o.avisarFecho : CONFIG_AVISOS.avisarFecho,
    lembrarHoras: Math.round(numero(o.lembrarHoras, [0, 168], CONFIG_AVISOS.lembrarHoras)),
    vigia,
    travoes,
  };
}
