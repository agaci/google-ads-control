// As leituras do ecrã Retorno: as leads do período (yb_gads.leads, que o worker preenche em negocio.ts) somadas por
// campanha e por palavra-chave, ao lado do custo e dos cliques do mesmo período (diasCampanha, diasPalavra). Não gasta
// quota nem lê a weby.

import type { Document } from 'mongodb';
import { dbGads } from '../db';
import type { Intervalo } from '../gads/campanhas';

const OPCOES = { maxTimeMS: 15_000, allowDiskUse: true };

export type Retorno = {
  /** Leads com gclid no período (pelo dia da lead). */
  leads: number;
  /** Delas, as que se ligaram a um clique (com campanha). */
  comClique: number;
  /** Clientes com pelo menos um serviço depois da lead. */
  clientes: number;
  /** Desses, os que não eram clientes antes da lead. */
  novos: number;
  servicos: number;
  receita: number;
  margem: number;
  /** A receita e os serviços dos clientes novos. */
  receitaNovos: number;
  margemNovos: number;
  servicosSemCusto: number;
};

export type LinhaRetorno = Retorno & { id: string; custo: number; cliques: number };

const SOMAS = {
  leads: { $sum: 1 },
  comClique: { $sum: { $cond: [{ $ne: ['$campanha', null] }, 1, 0] } },
  clientesSet: { $addToSet: { $cond: [{ $gt: ['$servicos', 0] }, '$cliente', '$$REMOVE'] } },
  novosSet: { $addToSet: { $cond: [{ $and: [{ $gt: ['$servicos', 0] }, { $ne: ['$jaCliente', true] }] }, '$cliente', '$$REMOVE'] } },
  servicos: { $sum: '$servicos' },
  receita: { $sum: '$receita' },
  margem: { $sum: '$margem' },
  receitaNovos: { $sum: { $cond: [{ $ne: ['$jaCliente', true] }, '$receita', 0] } },
  margemNovos: { $sum: { $cond: [{ $ne: ['$jaCliente', true] }, '$margem', 0] } },
  servicosSemCusto: { $sum: '$servicosSemCusto' },
};
const PROJECTO = {
  _id: 0, id: '$_id', leads: 1, comClique: 1, clientes: { $size: '$clientesSet' }, novos: { $size: '$novosSet' },
  servicos: 1, receita: 1, margem: 1, receitaNovos: 1, margemNovos: 1, servicosSemCusto: 1,
};

const vazio = (): Retorno => ({ leads: 0, comClique: 0, clientes: 0, novos: 0, servicos: 0, receita: 0, margem: 0, receitaNovos: 0, margemNovos: 0, servicosSemCusto: 0 });

async function porChave(i: Intervalo, chave: '$campanha' | '$palavra' | null, campanha?: string): Promise<(Retorno & { id: string | null })[]> {
  const match: Document = { dia: { $gte: i.de, $lte: i.ate }, ...(campanha ? { campanha } : {}) };
  return (await dbGads())
    .collection('leads')
    .aggregate<Retorno & { id: string | null }>([{ $match: match }, { $group: { _id: chave, ...SOMAS } }, { $project: PROJECTO }], OPCOES)
    .toArray();
}

async function custos(colecao: 'diasCampanha' | 'diasPalavra', chave: '$campanha' | '$palavra', i: Intervalo, campanha?: string) {
  const match: Document = { data: { $gte: i.de, $lte: i.ate }, ...(campanha ? { campanha } : {}) };
  const linhas = await (await dbGads())
    .collection(colecao)
    .aggregate<{ _id: string; custo: number; cliques: number }>([{ $match: match }, { $group: { _id: chave, custo: { $sum: '$custo' }, cliques: { $sum: '$cliques' } } }], OPCOES)
    .toArray();
  return new Map(linhas.map((l) => [l._id, l]));
}

/** Junta o retorno ao custo; as linhas com custo e sem leads também entram (gastaram e não trouxeram nada). */
function juntar(ret: (Retorno & { id: string | null })[], custo: Map<string, { custo: number; cliques: number }>): LinhaRetorno[] {
  const out = new Map<string, LinhaRetorno>();
  for (const r of ret) if (r.id) out.set(r.id, { ...r, id: r.id, custo: 0, cliques: 0 });
  for (const [id, c] of custo) {
    const l = out.get(id) ?? { ...vazio(), id, custo: 0, cliques: 0 };
    l.custo = c.custo;
    l.cliques = c.cliques;
    out.set(id, l);
  }
  return [...out.values()].sort((a, b) => b.custo - a.custo || b.leads - a.leads);
}

export async function retornoDoPeriodo(i: Intervalo, campanha?: string) {
  const [total, campanhas, palavras, custoC, custoP] = await Promise.all([
    porChave(i, null, campanha),
    porChave(i, '$campanha', campanha),
    porChave(i, '$palavra', campanha),
    custos('diasCampanha', '$campanha', i, campanha),
    custos('diasPalavra', '$palavra', i, campanha),
  ]);
  const t = total[0] ?? { ...vazio(), id: null };
  const custo = [...custoC.values()].reduce((a, c) => a + c.custo, 0);
  const cliques = [...custoC.values()].reduce((a, c) => a + c.cliques, 0);
  return {
    total: { ...t, id: 'total', custo, cliques } as LinhaRetorno,
    porCampanha: juntar(campanhas, custoC),
    // As leads sem palavra (sem clique, ou cliques sem palavra-chave) ficam só no total.
    porPalavra: juntar(palavras, custoP),
  };
}

/** Quantas leads há na colecção (para dizer se a fase 3 já correu). */
export async function haLeads(): Promise<boolean> {
  return !!(await (await dbGads()).collection('leads').findOne({}, { projection: { _id: 1 }, maxTimeMS: 10_000 }));
}

/** As palavras-chave pelo _id (o texto e a correspondência para a tabela). */
export async function palavrasPorId(ids: string[]): Promise<Map<string, { texto: string; correspondencia: string; grupo: string; campanha: string }>> {
  if (!ids.length) return new Map();
  const docs = await (await dbGads())
    .collection<{ _id: string; texto: string; correspondencia: string; grupo: string; campanha: string }>('palavras')
    .find({ _id: { $in: ids } }, { projection: { texto: 1, correspondencia: 1, grupo: 1, campanha: 1 }, maxTimeMS: 10_000 })
    .toArray();
  return new Map(docs.map((d) => [d._id, d]));
}
