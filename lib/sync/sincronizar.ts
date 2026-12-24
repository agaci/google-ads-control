// A sincronização: vai buscar à Google o estado das campanhas, as métricas por dia e as acções de conversão com os
// carregamentos, e guarda tudo na yb_gads. Os ecrãs lêem daí: rápidos, e sem gastar quota a cada visita.
//
// Corre no worker (worker/index.ts), de hora a hora. Cada volta gasta 4 operações (campanhas, dias, acções,
// carregamentos):
//  - "hora": os dias de anteontem a hoje (as métricas chegam com umas 3 h de atraso e mudam durante o dia);
//  - "longa", uma vez por dia: os últimos 30 dias (as conversões importadas contam no dia do clique, por isso os dias
//    de trás também mudam);
//  - "inicial", na primeira vez: 400 dias, para haver com que comparar.
// Dá cerca de 100 operações por dia, longe das 2 880 do Explorer.

import type { AnyBulkWriteOperation, Document, Filter } from 'mongodb';
import { dbGads } from '../db';
import { pesquisar } from '../gads/api';
import { diaLisboa, somarDias } from '../tempo';
import {
  GAQL_ACCOES,
  GAQL_CAMPANHAS,
  GAQL_CARREGAMENTOS,
  gaqlDias,
  paraAccoes,
  paraCampanha,
  paraDia,
  type DocAccao,
  type DocCampanha,
  type DocDia,
} from './consultas';

export type TipoSync = 'hora' | 'longa' | 'inicial';
export const DIAS_POR_TIPO: Record<TipoSync, number> = { hora: 3, longa: 30, inicial: 400 };
/** De quanto em quanto tempo se refaz a leitura longa. */
const LONGA_CADA_MS = 20 * 3600_000;

export type Parte = { nome: string; ok: boolean; linhas: number; ms: number; erro?: string };
export type Sincronizacao = { inicio: Date; fim: Date; tipo: TipoSync; ok: boolean; operacoes: number; partes: Parte[] };
export type EstadoSync = {
  _id: 'sync';
  ultimaTentativa?: Date;
  ultimaOk?: Date;
  ultimaLonga?: Date;
  ultimoErro?: string | null;
};

const TTL_REGISTO_S = 90 * 24 * 3600;

let indicesFeitos = false;
/** Os índices das colecções da app. Idempotente. */
export async function garantirIndices(): Promise<void> {
  if (indicesFeitos) return;
  const db = await dbGads();
  await Promise.all([
    db.collection('diasCampanha').createIndex({ data: 1 }),
    db.collection('sincronizacoes').createIndex({ inicio: -1 }),
    db.collection('sincronizacoes').createIndex({ fim: 1 }, { expireAfterSeconds: TTL_REGISTO_S, name: 'ttl_fim' }),
    db.collection('alertas').createIndex({ chave: 1 }, { unique: true, partialFilterExpression: { aberto: true }, name: 'um_aberto_por_chave' }),
    db.collection('alertas').createIndex({ abertoEm: -1 }),
    db.collection('trincos').createIndex({ expira: 1 }, { expireAfterSeconds: 0 }),
  ]);
  indicesFeitos = true;
}

/**
 * Corre fn só se mais ninguém tiver o trinco (outro worker, ou o botão do ecrã). O trinco expira sozinho, para um
 * processo que morra a meio não o deixar preso. Devolve null se estava ocupado.
 */
export async function comTrinco<T>(nome: string, duracaoMs: number, fn: () => Promise<T>): Promise<T | null> {
  const col = (await dbGads()).collection<{ _id: string; expira: Date; dono: string }>('trincos');
  const dono = process.pid + ':' + Math.random().toString(36).slice(2);
  const agora = new Date();
  try {
    await col.updateOne(
      { _id: nome, expira: { $lt: agora } },
      { $set: { expira: new Date(agora.getTime() + duracaoMs), dono } },
      { upsert: true },
    );
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return null; // ainda não expirou: está com outro
    throw e;
  }
  try {
    return await fn();
  } finally {
    await col.deleteOne({ _id: nome, dono }).catch(() => {});
  }
}

export async function estadoSync(): Promise<EstadoSync | null> {
  return (await dbGads()).collection<EstadoSync>('estado').findOne({ _id: 'sync' }, { maxTimeMS: 10_000 });
}

/** Que leitura fazer agora: a inicial se ainda não houve nenhuma longa, a longa uma vez por dia, senão a da hora. */
export function tipoDevido(estado: EstadoSync | null, agora: Date): TipoSync {
  if (!estado?.ultimaLonga) return 'inicial';
  return agora.getTime() - estado.ultimaLonga.getTime() >= LONGA_CADA_MS ? 'longa' : 'hora';
}

/** Substitui os documentos de uma colecção pelos que vieram, e apaga os que deixaram de vir (dentro do filtro). */
async function guardar<T extends Document & { _id: string; actualizado: Date }>(
  colecao: string,
  docs: T[],
  agora: Date,
  filtroDoQueVeio: Document = {},
): Promise<void> {
  const col = (await dbGads()).collection<T>(colecao);
  if (docs.length) {
    const ops = docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })) as unknown as AnyBulkWriteOperation<T>[];
    await col.bulkWrite(ops, { ordered: false });
  }
  await col.deleteMany({ ...filtroDoQueVeio, actualizado: { $lt: agora } } as unknown as Filter<T>);
}

async function parte(nome: string, partes: Parte[], fn: () => Promise<number>): Promise<boolean> {
  const t = Date.now();
  try {
    const linhas = await fn();
    partes.push({ nome, ok: true, linhas, ms: Date.now() - t });
    return true;
  } catch (e) {
    partes.push({ nome, ok: false, linhas: 0, ms: Date.now() - t, erro: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/**
 * Uma volta da sincronização. Cada parte corre à parte: se uma falhar, as outras guardam na mesma, e o registo diz
 * qual falhou. Devolve null se outra sincronização já estava a correr.
 */
export async function sincronizar(forcar?: TipoSync): Promise<Sincronizacao | null> {
  await garantirIndices();
  return comTrinco('sync', 10 * 60_000, async () => {
    const db = await dbGads();
    const inicio = new Date();
    const tipo = forcar ?? tipoDevido(await estadoSync(), inicio);
    const hoje = diaLisboa(inicio);
    const de = somarDias(hoje, -(DIAS_POR_TIPO[tipo] - 1));
    const partes: Parte[] = [];
    let operacoes = 0;

    await parte('campanhas', partes, async () => {
      operacoes++;
      const docs = (await pesquisar(GAQL_CAMPANHAS)).map((l) => paraCampanha(l, inicio)).filter((d) => d._id);
      await guardar<DocCampanha>('campanhas', docs, inicio);
      return docs.length;
    });

    const diasOk = await parte('dias', partes, async () => {
      operacoes++;
      const docs = (await pesquisar(gaqlDias(de, hoje), 120_000)).map((l) => paraDia(l, inicio)).filter((d) => d.campanha && d.data);
      // Um dia que deixou de ter linha (ex.: o gasto foi corrigido para zero) sai; os dias fora do intervalo ficam.
      await guardar<DocDia>('diasCampanha', docs, inicio, { data: { $gte: de, $lte: hoje } });
      return docs.length;
    });

    await parte('conversões', partes, async () => {
      operacoes += 2;
      const [accoes, resumos] = await Promise.all([pesquisar(GAQL_ACCOES), pesquisar(GAQL_CARREGAMENTOS)]);
      const docs = paraAccoes(accoes, resumos, inicio).filter((d) => d._id);
      await guardar<DocAccao>('accoesConversao', docs, inicio);
      return docs.length;
    });

    const fim = new Date();
    const ok = partes.every((p) => p.ok);
    const registo: Sincronizacao = { inicio, fim, tipo, ok, operacoes, partes };
    await db.collection('sincronizacoes').insertOne({ ...registo });
    const falhas = partes.filter((p) => !p.ok).map((p) => p.nome + ': ' + p.erro);
    await db.collection<EstadoSync>('estado').updateOne(
      { _id: 'sync' },
      {
        $set: {
          ultimaTentativa: fim,
          ultimoErro: falhas.length ? falhas.join(' | ') : null,
          ...(ok ? { ultimaOk: fim } : {}),
          ...(diasOk && tipo !== 'hora' ? { ultimaLonga: fim } : {}),
        },
      },
      { upsert: true },
    );
    return registo;
  });
}

/** As últimas voltas, para o ecrã. */
export async function ultimasSincronizacoes(n = 10): Promise<Sincronizacao[]> {
  return (await dbGads())
    .collection<Sincronizacao>('sincronizacoes')
    .find({}, { sort: { inicio: -1 }, limit: n, maxTimeMS: 10_000, projection: { _id: 0 } })
    .toArray();
}
