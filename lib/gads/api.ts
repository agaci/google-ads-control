// Pedidos à Google Ads API por REST, com fetch e sem biblioteca.
//
// Ler: googleAds:searchStream com uma consulta GAQL (conta como UMA operação na quota diária, seja qual for o tamanho
// da resposta). Escrever (fase 2): <recurso>:mutate, sempre primeiro com validateOnly.
//
// A versão muda uma vez por ano: cada versão principal dura cerca de 12 meses
// (https://developers.google.com/google-ads/api/docs/sunset-dates). A v26 acaba em novembro de 2027.
//
// Quota (nível Explorer): 2 880 operações por 24 h, em janela deslizante. O ecrã deve ler da nossa BD (sincronizada
// pelo worker) e só ir ao Google ao vivo depois de uma escrita ou quando se pede.

import { clienteId, tokenDeAcesso } from './conta';
import { contarOperacoes } from './quota';

export const VERSAO_API = 'v26';
const BASE = 'https://googleads.googleapis.com/' + VERSAO_API;
const PRAZO_MS = 30_000;

/** Um erro da Google Ads API, com o que é preciso para o perceber (e para o pedido de ajuda à Google: o requestId). */
export class ErroGoogleAds extends Error {
  constructor(
    message: string,
    readonly estadoHttp: number,
    readonly codigos: string[],
    readonly requestId: string | null,
  ) {
    super(message);
  }
}

type FalhaGoogle = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { '@type'?: string; errors?: { errorCode?: Record<string, string>; message?: string }[]; reason?: string }[];
  };
};

/** Junta os códigos e as mensagens que a Google manda no corpo de um erro (exportado para os testes). */
export function lerFalha(corpo: unknown, estadoHttp: number, requestId: string | null): ErroGoogleAds {
  const f = (Array.isArray(corpo) ? corpo[0] : corpo) as FalhaGoogle | undefined;
  const e = f?.error;
  const codigos: string[] = [];
  const mensagens: string[] = [];
  for (const d of e?.details ?? []) {
    for (const x of d.errors ?? []) {
      for (const [tipo, valor] of Object.entries(x.errorCode ?? {})) codigos.push(tipo + '.' + valor);
      if (x.message) mensagens.push(x.message);
    }
    if (d.reason) codigos.push(d.reason);
  }
  if (e?.status) codigos.push(e.status);
  const texto = mensagens.length ? mensagens.join(' | ') : e?.message || 'HTTP ' + estadoHttp;
  return new ErroGoogleAds(texto, estadoHttp, codigos, requestId);
}

async function pedir(caminho: string, corpo: unknown, prazoMs: number, operacoes = 1): Promise<unknown> {
  const token = await tokenDeAcesso();
  void contarOperacoes(operacoes);
  const r = await fetch(BASE + caminho, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(prazoMs),
  });
  const requestId = r.headers.get('request-id');
  const json = await r.json().catch(() => null);
  if (!r.ok) throw lerFalha(json, r.status, requestId);
  return json;
}

function idObrigatorio(): string {
  const id = clienteId();
  if (!id) throw new Error('Falta GADS_CLIENTE_ID (os 10 algarismos da conta Google Ads).');
  return id;
}

/**
 * Corre uma consulta GAQL e devolve todas as linhas. Os nomes dos campos vêm em camelCase
 * (campaign.bidding_strategy_type → campaign.biddingStrategyType) e os int64 (custos em micros, ids) vêm em texto.
 */
export async function pesquisar<T = Record<string, unknown>>(gaql: string, prazoMs = PRAZO_MS): Promise<T[]> {
  const lotes = (await pedir('/customers/' + idObrigatorio() + '/googleAds:searchStream', { query: gaql }, prazoMs)) as { results?: T[] }[] | null;
  return (lotes ?? []).flatMap((l) => l.results ?? []);
}

/** Os serviços de escrita que a app usa (fase 2). Cada um é `/customers/{id}/<servico>:mutate`. */
export type ServicoEscrita = 'campaigns' | 'campaignBudgets' | 'adGroups' | 'adGroupCriteria' | 'adGroupAds' | 'campaignCriteria';

export type RespostaMutate = { results?: { resourceName?: string }[]; partialFailureError?: unknown };

/**
 * Uma escrita na conta (fase 2). Com validar = true, a Google valida tudo e não aplica nada (validateOnly): é a
 * pré-visualização. Cada operação conta uma na quota. NUNCA chamar daqui sem passar pela guarda (lib/escrita/guarda.ts):
 * é ela que confirma que a conta é de teste, ou que a escrita na conta real foi ligada de propósito.
 */
export async function mutar(servico: ServicoEscrita, operacoes: unknown[], validar: boolean, prazoMs = PRAZO_MS): Promise<RespostaMutate> {
  if (!operacoes.length) throw new Error('Nenhuma operação para enviar.');
  return (await pedir(
    '/customers/' + idObrigatorio() + '/' + servico + ':mutate',
    { operations: operacoes, validateOnly: validar, partialFailure: false },
    prazoMs,
    operacoes.length,
  )) as RespostaMutate;
}

/** O nome de recurso de um id: `customers/<conta>/<colecção>/<id>`. */
export function recurso(colecao: string, id: string): string {
  return 'customers/' + idObrigatorio() + '/' + colecao + '/' + id;
}

/** Micros da Google (int64 em texto) para euros. */
export function deMicros(v: string | number | undefined | null): number {
  return v == null ? 0 : Number(v) / 1_000_000;
}
