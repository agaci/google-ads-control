// O envio das conversões "Cliente Yourbox" (fase 5, docs/fase5-valor.md), no worker, depois de cada volta do retorno:
//   1. escolhe o que mandar (escolher.ts): os clientes novos com margem, e os ajustes de valor;
//   2. pré-visualiza na Google (validateOnly), SEMPRE;
//   3. só com CONVERSOES_ENVIO=ligado manda a sério. Sem isso fica na pré-visualização (o modo de ensaio);
//   4. regista cada pedido (pedidosConversoes) e cada conversão (conversoesEnviadas);
//   5. 30 minutos ou mais depois, pergunta à Google o que aceitou e o que recusou. As recusadas ficam marcadas e não
//      se repetem; a vigia avisa.
//
// Colecções (yb_gads): conversoesEnviadas (_id = transactionId), pedidosConversoes (_id = requestId), e estado
// (_id 'conversoes').

import { comPrazo, dbGads } from '../db';
import { accaoClientes, estadoDoPedido, ingerir, MAX_EVENTOS, type EstadoDoPedido } from './datamanager';
import { escolher, type Enviada, type Evento, type LeadParaEnvio } from './escolher';

export type DocPedidoConversoes = {
  _id: string;
  em: Date;
  eventos: { transactionId: string; valor: number; tipo: Evento['tipo'] }[];
  /** enviado → o estado da Google (SUCCESS, PARTIAL_SUCCESS, FAILED, PROCESSING). */
  estado: string;
  verificadoEm?: Date;
  erros?: { motivo: string; n: number }[];
  aceites?: number;
};

export type EstadoConversoes = {
  _id: 'conversoes';
  ultimaTentativa?: Date;
  ultimaOk?: Date;
  erro?: string | null;
  /** O que a última volta fez. */
  ultima?: { novas: number; ajustes: number; modo: 'ensaio' | 'envio'; valor: number };
};

export type ResultadoEnvio = { estado: 'desligado' | 'nada' | 'ensaio' | 'enviado'; novas: number; ajustes: number; valor: number; pedidos: string[] };

/** Manda a sério só com CONVERSOES_ENVIO=ligado (no .env do worker). Sem isso, só a pré-visualização. */
export const envioLigado = () => process.env.CONVERSOES_ENVIO === 'ligado';

const db = dbGads;

export async function garantirIndicesConversoes(): Promise<void> {
  await (await db()).collection('pedidosConversoes').createIndex({ em: -1 });
}

export async function estadoConversoes(): Promise<EstadoConversoes | null> {
  return (await db()).collection<EstadoConversoes>('estado').findOne({ _id: 'conversoes' }, comPrazo());
}

async function gravarEstado(e: Omit<EstadoConversoes, '_id'>) {
  await (await db()).collection<EstadoConversoes>('estado').updateOne({ _id: 'conversoes' }, { $set: e }, { upsert: true });
}

/** Uma volta. validar: só a pré-visualização, mesmo com o envio ligado. limite: no máximo N conversões (o primeiro envio). */
export async function enviarClientes(o: { agora?: Date; validar?: boolean; limite?: number } = {}): Promise<ResultadoEnvio> {
  const agora = o.agora ?? new Date();
  if (!accaoClientes()) return { estado: 'desligado', novas: 0, ajustes: 0, valor: 0, pedidos: [] };
  const g = await db();
  await gravarEstado({ ultimaTentativa: agora });
  try {
    const [leads, enviadas] = await Promise.all([
      g
        .collection<LeadParaEnvio>('leads')
        .find(
          { cliente: { $ne: null }, jaCliente: { $ne: true }, servicos: { $gt: 0 }, gclid: { $gt: '' } },
          comPrazo({ projection: { gclid: 1, clicouEm: 1, em: 1, cliente: 1, jaCliente: 1, servicos: 1, margem: 1, primeiroServico: 1 } }),
        )
        .toArray(),
      g.collection<Enviada>('conversoesEnviadas').find({}, comPrazo()).toArray(),
    ]);
    let eventos = escolher(leads, new Map(enviadas.map((x) => [x._id, x])), agora);
    if (o.limite != null) eventos = eventos.slice(0, Math.max(0, o.limite));
    const novas = eventos.filter((e) => e.tipo === 'nova').length;
    const ajustes = eventos.length - novas;
    const valor = Math.round(eventos.reduce((a, e) => a + e.valor, 0) * 100) / 100;
    if (!eventos.length) {
      await gravarEstado({ ultimaTentativa: agora, ultimaOk: new Date(), erro: null, ultima: { novas: 0, ajustes: 0, modo: envioLigado() ? 'envio' : 'ensaio', valor: 0 } });
      return { estado: 'nada', novas: 0, ajustes: 0, valor: 0, pedidos: [] };
    }

    const lotes: Evento[][] = [];
    for (let i = 0; i < eventos.length; i += MAX_EVENTOS) lotes.push(eventos.slice(i, i + MAX_EVENTOS));
    // A pré-visualização: se a Google recusar um lote, não se manda nada.
    for (const l of lotes) await ingerir(l, true);
    if (o.validar || !envioLigado()) {
      await gravarEstado({ ultimaTentativa: agora, ultimaOk: new Date(), erro: null, ultima: { novas, ajustes, modo: 'ensaio', valor } });
      return { estado: 'ensaio', novas, ajustes, valor, pedidos: [] };
    }

    const pedidos: string[] = [];
    for (const l of lotes) {
      const r = await ingerir(l, false);
      const id = r.requestId ?? 'sem-id-' + agora.getTime() + '-' + pedidos.length;
      pedidos.push(id);
      await g.collection<DocPedidoConversoes>('pedidosConversoes').insertOne({
        _id: id,
        em: new Date(),
        eventos: l.map((e) => ({ transactionId: e.transactionId, valor: e.valor, tipo: e.tipo })),
        estado: 'enviado',
      });
      for (const e of l) {
        await g.collection<Enviada>('conversoesEnviadas').updateOne(
          { _id: e.transactionId },
          { $set: { gclid: e.gclid, valor: e.valor, quando: e.quando, enviadaEm: new Date() }, $inc: { vezes: 1 } },
          { upsert: true },
        );
      }
    }
    await gravarEstado({ ultimaTentativa: agora, ultimaOk: new Date(), erro: null, ultima: { novas, ajustes, modo: 'envio', valor } });
    return { estado: 'enviado', novas, ajustes, valor, pedidos };
  } catch (e) {
    await gravarEstado({ ultimaTentativa: agora, erro: e instanceof Error ? e.message : String(e) }).catch(() => {});
    throw e;
  }
}

/** O resumo do estado de um pedido (puro, para os testes): o estado, os aceites e as recusas por motivo, com os índices. */
export function lerEstado(r: EstadoDoPedido): { estado: string; aceites: number; erros: { motivo: string; n: number; indices: number[] }[] } {
  const d = r.requestStatusPerDestination?.[0];
  return {
    estado: d?.requestStatus ?? 'REQUEST_STATUS_UNKNOWN',
    aceites: Number(d?.eventsIngestionStatus?.recordCount ?? 0),
    erros: (d?.errorInfo?.errorCounts ?? []).map((x) => ({ motivo: x.reason ?? '?', n: Number(x.recordCount ?? 0), indices: x.recordIndices ?? [] })),
  };
}

/** Pergunta à Google pelos pedidos dos últimos 3 dias que ainda não têm resposta final (30 minutos depois de enviados). */
export async function verificarPedidos(agora = new Date()): Promise<{ verificados: number; recusadas: number }> {
  const g = await db();
  const col = g.collection<DocPedidoConversoes>('pedidosConversoes');
  const pendentes = await col
    .find({ estado: { $in: ['enviado', 'PROCESSING', 'REQUEST_STATUS_UNKNOWN'] }, em: { $lt: new Date(agora.getTime() - 30 * 60_000), $gt: new Date(agora.getTime() - 3 * 86_400_000) } }, comPrazo({ limit: 20 }))
    .toArray();
  let recusadas = 0;
  for (const p of pendentes) {
    if (p._id.startsWith('sem-id-')) continue;
    const e = lerEstado(await estadoDoPedido(p._id));
    await col.updateOne({ _id: p._id }, { $set: { estado: e.estado, verificadoEm: agora, aceites: e.aceites, erros: e.erros.map(({ motivo, n }) => ({ motivo, n })) } });
    for (const x of e.erros) {
      for (const i of x.indices) {
        const ev = p.eventos[i];
        if (!ev) continue;
        recusadas++;
        await g.collection<Enviada>('conversoesEnviadas').updateOne({ _id: ev.transactionId }, { $set: { recusada: x.motivo } });
      }
    }
  }
  return { verificados: pendentes.length, recusadas };
}

export async function pedidosRecentes(n = 20): Promise<DocPedidoConversoes[]> {
  return (await db()).collection<DocPedidoConversoes>('pedidosConversoes').find({}, comPrazo({ sort: { em: -1 }, limit: n })).toArray();
}
