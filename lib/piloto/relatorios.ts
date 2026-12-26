// O registo do piloto na yb_gads: as Definições dele (definicoes, _id 'piloto'), o estado das voltas (estado,
// _id 'piloto') e os relatórios (relatorios: um por volta, com cada proposta, o porquê e o que lhe aconteceu).
// Sem a escrita (executar.ts usa isto para marcar as propostas aprovadas, e piloto.ts usa os dois).

import { ObjectId } from 'mongodb';
import type { Admin } from '../auth/utilizadores';
import { comPrazo, dbGads } from '../db';
import type { LinhaPlano, Pedido } from '../escrita/accoes';
import { configPilotoCompleta, type ConfigPiloto, type ModoPiloto } from './config';
import type { Avaliacao } from './regras';

/** O que aconteceu a cada proposta. */
export type EstadoProposta = 'sombra' | 'por aprovar' | 'aplicada' | 'recusada' | 'falhou' | 'rejeitada';

export type PropostaRelatorio = Avaliacao & {
  titulo: string;
  estado: EstadoProposta;
  /** A alteração na colecção escritas, quando se aplicou (pelo piloto ou por uma pessoa). */
  escrita?: string;
  linhas?: LinhaPlano[];
  erro?: string;
  tratadoPor?: string;
  tratadoEm?: Date;
};

export type DocRelatorio = {
  _id: ObjectId;
  em: Date;
  /** O dia em Lisboa. */
  dia: string;
  modo: ModoPiloto;
  objectivo: string;
  conta: string;
  teste: boolean;
  /** Pedido por uma pessoa (Correr agora) ou da volta de cada dia. */
  pedidoPor: string | null;
  resumo: string;
  situacao: string;
  vigiar: string[];
  propostas: PropostaRelatorio[];
  numeros: { gastoMes: number; projeccao: number; tecto: number; leads7: number; leadsAntes7: number; conversoesAEntrar: boolean };
  ia: { modelo: string; entrada: number; saida: number; custoUsd: number; ms: number };
  email?: string;
};

export type EstadoPiloto = { _id: 'piloto'; ultimaTentativa?: Date; ultimaOk?: Date; erro?: string | null; diaFeito?: string };

type DocDefinicoesPiloto = Partial<ConfigPiloto> & { _id: 'piloto'; alteradoEm?: Date; alteradoPor?: string; pedidoEm?: Date | null; pedidoPor?: string | null };

const db = dbGads;

export async function garantirIndicesPiloto(): Promise<void> {
  await (await db()).collection('relatorios').createIndex({ em: -1 });
}

// ── As Definições ──

export async function lerConfigPiloto(): Promise<ConfigPiloto & { alteradoEm?: Date; alteradoPor?: string; pedidoEm?: Date | null; pedidoPor?: string | null }> {
  const d = await (await db()).collection<DocDefinicoesPiloto>('definicoes').findOne({ _id: 'piloto' }, comPrazo());
  return { ...configPilotoCompleta(d), alteradoEm: d?.alteradoEm, alteradoPor: d?.alteradoPor, pedidoEm: d?.pedidoEm ?? null, pedidoPor: d?.pedidoPor ?? null };
}

export async function gravarConfigPiloto(c: ConfigPiloto, quem: Admin): Promise<void> {
  await (await db()).collection<DocDefinicoesPiloto>('definicoes').updateOne(
    { _id: 'piloto' },
    { $set: { ...c, alteradoEm: new Date(), alteradoPor: quem.nome || quem.email } },
    { upsert: true },
  );
}

/** O botão Parar: o modo passa a desligado, já. */
export async function pararPiloto(quem: Admin): Promise<void> {
  await (await db()).collection<DocDefinicoesPiloto>('definicoes').updateOne(
    { _id: 'piloto' },
    { $set: { modo: 'desligado', alteradoEm: new Date(), alteradoPor: (quem.nome || quem.email) + ' (Parar)', pedidoEm: null } },
    { upsert: true },
  );
}

/** O botão Correr agora: o worker vê o pedido na volta seguinte (no máximo um minuto). */
export async function pedirVolta(quem: Admin): Promise<void> {
  await (await db()).collection<DocDefinicoesPiloto>('definicoes').updateOne(
    { _id: 'piloto' },
    { $set: { pedidoEm: new Date(), pedidoPor: quem.nome || quem.email } },
    { upsert: true },
  );
}

export async function limparPedido(): Promise<void> {
  await (await db()).collection<DocDefinicoesPiloto>('definicoes').updateOne({ _id: 'piloto' }, { $set: { pedidoEm: null, pedidoPor: null } });
}

// ── O estado e os relatórios ──

export async function estadoPiloto(): Promise<EstadoPiloto | null> {
  return (await db()).collection<EstadoPiloto>('estado').findOne({ _id: 'piloto' }, comPrazo());
}

export async function gravarEstadoPiloto(e: Omit<EstadoPiloto, '_id'>): Promise<void> {
  await (await db()).collection<EstadoPiloto>('estado').updateOne({ _id: 'piloto' }, { $set: e }, { upsert: true });
}

const colRel = async () => (await db()).collection<DocRelatorio>('relatorios');

export async function guardarRelatorio(r: DocRelatorio): Promise<void> {
  await (await colRel()).insertOne(r);
}

export async function relatoriosRecentes(n = 30): Promise<DocRelatorio[]> {
  return (await colRel()).find({}, comPrazo({ sort: { em: -1 }, limit: n })).toArray();
}

/** O primeiro relatório em sombra ou aprovação: o modo sozinho só abre DIAS_ANTES_DE_SOZINHO dias depois dele. */
export async function primeiroRelatorioEnsaiado(): Promise<Date | null> {
  const r = await (await colRel()).findOne({ modo: { $in: ['sombra', 'aprovacao'] } }, comPrazo({ sort: { em: 1 }, projection: { em: 1 } }));
  return r?.em ?? null;
}

export type Origem = { relatorio: string; indice: number };

export function lerOrigem(v: unknown): Origem | null {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.relatorio !== 'string' || !ObjectId.isValid(o.relatorio) || !Number.isInteger(o.indice) || (o.indice as number) < 0 || (o.indice as number) > 100) return null;
  return { relatorio: o.relatorio, indice: o.indice as number };
}

/** Se o pedido aprovado é o da proposta. Num anúncio, a pessoa pode ter editado os textos: basta ser o mesmo grupo. */
export function mesmoPedido(proposta: Pedido | null, p: Pedido): boolean {
  if (!proposta) return false;
  if (proposta.accao === 'anuncio' && p.accao === 'anuncio') return proposta.grupo === p.grupo && proposta.campanha === p.campanha;
  return JSON.stringify(proposta) === JSON.stringify(p);
}

/** A proposta de onde vem uma alteração aprovada por uma pessoa, se ainda estiver por tratar e for o mesmo pedido. */
export async function propostaPorTratar(o: Origem, p: Pedido): Promise<PropostaRelatorio | null> {
  const r = await (await colRel()).findOne({ _id: new ObjectId(o.relatorio) }, comPrazo({ projection: { propostas: 1 } }));
  const x = r?.propostas[o.indice];
  if (!x || !['por aprovar', 'sombra'].includes(x.estado) || !mesmoPedido(x.pedido, p)) return null;
  return x;
}

/** Marca o que aconteceu a uma proposta (aplicada por uma pessoa, rejeitada…). Só muda as que estão por tratar. */
export async function marcarProposta(o: Origem, estado: EstadoProposta, quem: string, extra: Partial<PropostaRelatorio> = {}): Promise<boolean> {
  const k = 'propostas.' + o.indice;
  const r = await (await colRel()).updateOne(
    { _id: new ObjectId(o.relatorio), [k + '.estado']: { $in: ['por aprovar', 'sombra'] } },
    { $set: { [k + '.estado']: estado, [k + '.tratadoPor']: quem, [k + '.tratadoEm']: new Date(), ...Object.fromEntries(Object.entries(extra).map(([c, v]) => [k + '.' + c, v])) } },
  );
  return r.modifiedCount === 1;
}
