// A conta das operações gastas na Google Ads API (nível Explorer: 2 880 por 24 h, em janela deslizante).
//
// Cada pedido à API soma um na hora em que foi feito (colecção quota, um documento por hora, apagado ao fim de 3 dias).
// A Google não diz quanto falta: isto é a nossa conta, para o ecrã e para o worker não passar do orçamento. Conta também
// os pedidos que falham, porque a Google também os pode contar.

import { comPrazo, dbGads } from '../db';

export const LIMITE_EXPLORER = 2_880;
const TTL_S = 3 * 24 * 3600;

let indices = false;

/** A hora em UTC, `AAAA-MM-DDTHH`: a chave de cada contador. */
export const horaDoContador = (d: Date) => d.toISOString().slice(0, 13);

/** Soma n operações. Nunca lança: uma conta que falha não pode estragar o pedido à Google. */
export async function contarOperacoes(n = 1, agora = new Date()): Promise<void> {
  try {
    const col = (await dbGads()).collection<{ _id: string; ops: number; expira: Date }>('quota');
    if (!indices) {
      indices = true;
      await col.createIndex({ expira: 1 }, { expireAfterSeconds: 0 }).catch(() => {});
    }
    await col.updateOne(
      { _id: horaDoContador(agora) },
      { $inc: { ops: n }, $setOnInsert: { expira: new Date(agora.getTime() + TTL_S * 1000) } },
      { upsert: true },
    );
  } catch (e) {
    console.error('[quota] não contou:', e instanceof Error ? e.message : e);
  }
}

/** As operações das últimas 24 horas (contando a hora corrente inteira e a de há 24 h). */
export async function operacoes24h(agora = new Date()): Promise<number> {
  const desde = horaDoContador(new Date(agora.getTime() - 24 * 3600_000));
  const docs = await (await dbGads())
    .collection<{ _id: string; ops: number }>('quota')
    .find({ _id: { $gte: desde } }, comPrazo({ projection: { ops: 1 } }))
    .toArray();
  return docs.reduce((s, d) => s + (d.ops ?? 0), 0);
}
