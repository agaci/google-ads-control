// A guarda da escrita (fase 2): antes de qualquer alteração, mesmo só a pré-visualização, confirma-se que a conta do
// GADS_CLIENTE_ID é uma conta de TESTE da Google (customer.test_account). Na conta real só se escreve com
// PERMITIR_ESCRITA_REAL=sim no ambiente, e isso só se liga no servidor, depois de combinado com o Helder (CLAUDE.md).
//
// A resposta guarda-se em memória 6 horas (uma conta não deixa de ser de teste), para as páginas saberem se mostram os
// botões sem gastar uma operação a cada visita.

import { pesquisar } from '../gads/api';
import { clienteId, estadoConta } from '../gads/conta';

export type EstadoEscrita = { ligada: boolean; teste: boolean; conta: string; motivo: string };

const VALIDADE_MS = 6 * 3600_000;
const g = globalThis as typeof globalThis & { __gadsEscrita?: { em: number; conta: string; teste: boolean } };

/** Só para os testes: esquece o que se sabe da conta. */
export function esquecerConta(): void {
  g.__gadsEscrita = undefined;
}

/** A decisão, a partir do que se sabe da conta (pura; testes em tests/unit/escrita.test.ts). */
export function decidir(teste: boolean | null, conta: string, permitirReal: string | undefined): EstadoEscrita {
  if (teste === null) return { ligada: false, teste: false, conta, motivo: 'Não foi possível confirmar se a conta é de teste.' };
  if (teste) return { ligada: true, teste: true, conta, motivo: 'Conta de teste da Google: as alterações não tocam na conta real.' };
  if (permitirReal === 'sim') return { ligada: true, teste: false, conta, motivo: 'Escrita na conta REAL ligada no servidor (PERMITIR_ESCRITA_REAL=sim).' };
  return {
    ligada: false,
    teste: false,
    conta,
    motivo: 'Esta é a conta real e a escrita nela não está ligada. Experimenta-se primeiro numa conta de teste (docs/fase2-alteracoes.md).',
  };
}

/** Se esta app pode escrever na conta. Com forcar, volta a perguntar à Google (1 operação). */
export async function estadoEscrita(forcar = false): Promise<EstadoEscrita> {
  const conta = clienteId() ?? '';
  if (!conta || !estadoConta().ok) return { ligada: false, teste: false, conta, motivo: 'A ligação à Google não está configurada.' };
  const c = g.__gadsEscrita;
  if (!forcar && c && c.conta === conta && Date.now() - c.em < VALIDADE_MS) return decidir(c.teste, conta, process.env.PERMITIR_ESCRITA_REAL);
  try {
    const [l] = await pesquisar<{ customer?: { testAccount?: boolean } }>('SELECT customer.test_account FROM customer LIMIT 1', 15_000);
    const teste = l?.customer?.testAccount === true;
    g.__gadsEscrita = { em: Date.now(), conta, teste };
    return decidir(teste, conta, process.env.PERMITIR_ESCRITA_REAL);
  } catch (e) {
    console.error('[escrita] não se confirmou a conta:', e instanceof Error ? e.message : e);
    return decidir(null, conta, process.env.PERMITIR_ESCRITA_REAL);
  }
}

/** Lança se não se puder escrever. Chama-se SEMPRE antes de mutar() (pré-visualização incluída). */
export async function exigirEscrita(): Promise<EstadoEscrita> {
  const e = await estadoEscrita();
  if (!e.ligada) throw new ErroEscrita(e.motivo);
  return e;
}

/** Um erro de escrita que se pode mostrar tal qual (o pedido não é aceite, ou a guarda trava). */
export class ErroEscrita extends Error {}
