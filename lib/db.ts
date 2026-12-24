// Ligação ao MongoDB do servidor do comgo (o mesmo da Yourbox). Um MongoClient por processo.
//
// Duas bases no mesmo servidor:
//  - weby: a da plataforma Yourbox. Esta app SÓ LÊ dela (users para o login; mais tarde leads e serviços). Nunca escreve.
//  - yb_gads: a desta app (sessões, sincronizações, alertas, registo das alterações). Fora da weby, como a yb_monitor:
//    não vai para o espelho do NodeChef nem se mistura com o que o Meteor usa.
//
// Prazos em tudo (regra da yourbox-next): uma BD em baixo dá erro em segundos, nunca fica pendurada.

import { MongoClient, type Db, type Document } from 'mongodb';
import { mongoUrl } from './env';

/** Prazo por omissão de cada query ou agregação no servidor da BD. */
export const MAX_TIME_MS = 10_000;

const OPCOES = {
  appName: 'google-ads-control',
  serverSelectionTimeoutMS: 5_000,
  connectTimeoutMS: 5_000,
  socketTimeoutMS: 30_000,
  maxPoolSize: 10,
  retryWrites: true,
  retryReads: true,
} as const;

// Em desenvolvimento, o Next recarrega os módulos; o cliente fica no globalThis para não abrir uma ligação por alteração.
const g = globalThis as typeof globalThis & { __gadsMongo?: Promise<MongoClient> };

function cliente(): Promise<MongoClient> {
  if (!g.__gadsMongo) {
    g.__gadsMongo = new MongoClient(mongoUrl(), OPCOES).connect().catch((e) => {
      g.__gadsMongo = undefined; // a próxima chamada tenta de novo
      throw e;
    });
  }
  return g.__gadsMongo;
}

/** A BD da Yourbox (a do URL, weby). Só leitura: não usar para escrever. */
export async function dbYourbox(): Promise<Db> {
  return (await cliente()).db();
}

/** A BD desta app. */
export async function dbGads(): Promise<Db> {
  return (await cliente()).db(process.env.MONGO_BD_GADS || 'yb_gads');
}

/**
 * A BD onde o dashboard de leads (leads.comgo.pt) guarda o registo dos pedidos ao CSV das conversões
 * (conversionExportLog). Só leitura. Por omissão, a da Yourbox (o MONGODB_DB dele, weby).
 */
export async function dbLeads(): Promise<Db> {
  const c = await cliente();
  return process.env.MONGO_BD_LEADS ? c.db(process.env.MONGO_BD_LEADS) : c.db();
}

/** Opções de leitura com prazo: `col.find(q, comPrazo({ projection }))`. */
export function comPrazo<const T extends Document>(opcoes?: T): T & { maxTimeMS: number } {
  return { maxTimeMS: MAX_TIME_MS, ...(opcoes as T) };
}

/** Fecha a ligação (testes e scripts). */
export async function fechar(): Promise<void> {
  const c = g.__gadsMongo;
  g.__gadsMongo = undefined;
  if (c) await (await c).close();
}
