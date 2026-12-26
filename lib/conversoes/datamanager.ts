// A Data Manager API (datamanager.googleapis.com), por REST e sem biblioteca: o caminho da Google para as conversões
// offline desde 15/06/2026 (a Google Ads API recusa as integrações novas; docs/fase5-valor.md). A mesma conta de
// serviço, com o âmbito auth/datamanager e o acesso que já tem na conta Google Ads; sem nível de acesso nem quota da
// Google Ads API.
//
//   ingerir(eventos, validar)  POST v1/events:ingest  com validar, a Google valida e não grava nada
//   estadoDoPedido(id)         GET  v1/requestStatus:retrieve  o que foi aceite e recusado (30 min a 24 h depois)
//
// O pedido é tudo ou nada: um evento com um campo obrigatório errado faz falhar o pedido todo, sem gravar nada.

import { ESCOPO_DATA_MANAGER, clienteId, tokenDeAcesso } from '../gads/conta';
import type { Evento } from './escolher';

const BASE = 'https://datamanager.googleapis.com/v1';
const PRAZO_MS = 30_000;
/** O máximo da Google por pedido. */
export const MAX_EVENTOS = 2000;

export class ErroDataManager extends Error {
  constructor(
    message: string,
    readonly estadoHttp: number,
  ) {
    super(message);
  }
}

/** O id da acção "Cliente Yourbox" (CONVERSOES_CLIENTE_ACCAO); sem ele, não se envia nada. */
export const accaoClientes = () => (/^\d{5,20}$/.test(process.env.CONVERSOES_CLIENTE_ACCAO ?? '') ? process.env.CONVERSOES_CLIENTE_ACCAO! : null);

/** O corpo do pedido (exportado para os testes). */
export function corpoDoPedido(eventos: Evento[], conta: string, accao: string, validar: boolean) {
  return {
    destinations: [{ operatingAccount: { accountType: 'GOOGLE_ADS', accountId: conta }, productDestinationId: accao }],
    events: eventos.map((e) => ({
      adIdentifiers: { gclid: e.gclid },
      eventTimestamp: e.quando,
      transactionId: e.transactionId,
      conversionValue: e.valor,
      currency: 'EUR',
      eventSource: 'WEB',
    })),
    validateOnly: validar,
  };
}

async function pedir<T>(metodo: 'GET' | 'POST', caminho: string, corpo?: unknown): Promise<T> {
  const token = await tokenDeAcesso(ESCOPO_DATA_MANAGER);
  const r = await fetch(BASE + caminho, {
    method: metodo,
    headers: { Authorization: 'Bearer ' + token, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    signal: AbortSignal.timeout(PRAZO_MS),
  });
  const texto = await r.text();
  let j: unknown = null;
  try {
    j = texto ? JSON.parse(texto) : {};
  } catch {
    j = null;
  }
  if (!r.ok) {
    const e = (j as { error?: { message?: string; status?: string; details?: unknown[] } } | null)?.error;
    const detalhes = e?.details ? ' ' + JSON.stringify(e.details).slice(0, 800) : '';
    throw new ErroDataManager('Data Manager API ' + r.status + (e?.status ? ' ' + e.status : '') + ': ' + (e?.message ?? texto.slice(0, 300)) + detalhes, r.status);
  }
  return (j ?? {}) as T;
}

export type RespostaIngestao = { requestId?: string; fieldWarnings?: unknown[] };

export async function ingerir(eventos: Evento[], validar: boolean): Promise<RespostaIngestao> {
  const conta = clienteId();
  const accao = accaoClientes();
  if (!conta) throw new ErroDataManager('Falta o GADS_CLIENTE_ID.', 0);
  if (!accao) throw new ErroDataManager('Falta o CONVERSOES_CLIENTE_ACCAO (o id da acção "Cliente Yourbox").', 0);
  if (!eventos.length || eventos.length > MAX_EVENTOS) throw new ErroDataManager('Um pedido leva de 1 a ' + MAX_EVENTOS + ' eventos.', 0);
  return pedir<RespostaIngestao>('POST', '/events:ingest', corpoDoPedido(eventos, conta, accao, validar));
}

export type EstadoDoPedido = {
  requestStatusPerDestination?: {
    requestStatus?: 'REQUEST_STATUS_UNKNOWN' | 'SUCCESS' | 'PROCESSING' | 'FAILED' | 'PARTIAL_SUCCESS';
    errorInfo?: { errorCounts?: { recordCount?: string; reason?: string; recordIndices?: number[] }[] };
    warningInfo?: { warningCounts?: { recordCount?: string; reason?: string; recordIndices?: number[] }[] };
    eventsIngestionStatus?: { recordCount?: string };
  }[];
};

export async function estadoDoPedido(requestId: string): Promise<EstadoDoPedido> {
  return pedir<EstadoDoPedido>('GET', '/requestStatus:retrieve?requestId=' + encodeURIComponent(requestId));
}
