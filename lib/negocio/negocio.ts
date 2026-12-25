// O retorno real (fase 3): junta as leads do dashboard de leads aos cliques da Google e aos clientes e serviços da
// Yourbox, e guarda em yb_gads.leads, uma linha por lead, já com a campanha, a palavra-chave, o cliente e o que ele fez.
// O ecrã Retorno lê daí (lib/negocio/leitura.ts).
//
// De onde vem cada coisa (tudo só leitura, menos a yb_gads):
//  - as leads com gclid: a rota do dashboard de leads (GET /api/conversions/leads, GADS_LEADS_TOKEN), com as regras
//    dele, as mesmas do CSV que a Google recebe;
//  - o clique de cada gclid: a nossa colecção cliques (click_view, lib/sync/cliques.ts);
//  - o contacto da lead: messages e conversations (a BD do dashboard de leads, dbLeads), lido aqui e nunca guardado;
//  - os clientes e os serviços: users, servicesHistory e services, da weby.
// A regra que os liga é pura e tem testes: atribuir.ts.
//
// Corre no worker, de 6 em 6 horas: os serviços passam para o histórico de noite, e o retorno não muda à hora.

import { ObjectId, type AnyBulkWriteOperation, type Document } from 'mongodb';
import { comPrazo, dbGads, dbLeads, dbYourbox } from '../db';
import { diaLisboa } from '../tempo';
import { atribuir, HORIZONTE_DIAS, normalizar, numero, type LeadParaAtribuir, type Servico, type Utilizador } from './atribuir';

const DIA_MS = 86_400_000;
/** A janela que se pede ao dashboard de leads: a de conversão da Google (o click_view só tem 90 dias). */
const JANELA_PEDIDO_DIAS = 89;
const LOTE = 1000;
const PRAZO_LONGO_MS = 45_000;

/** Uma lead, como a rota do dashboard de leads a devolve. */
export type LeadDoDashboard = {
  fonte: 'lead' | 'efetiva';
  id: string;
  gclid: string;
  clicouEm: string | null;
  em: string;
  valor: number;
  tipo: string;
  como: 'direct' | 'reconciled' | null;
  estado: string;
};

export type DocLead = {
  /** fonte:id */
  _id: string;
  fonte: 'lead' | 'efetiva';
  id: string;
  gclid: string;
  em: Date;
  /** O dia da lead, no fuso da conta. */
  dia: string;
  clicouEm: Date | null;
  valor: number;
  tipo: string;
  como: string | null;
  estado: string;
  vistaEm: Date;
  // Do clique (null se o gclid não estiver nos cliques: com mais de 90 dias, ou de fora da Pesquisa).
  campanha: string | null;
  grupo: string | null;
  palavra: string | null;
  anuncio: string | null;
  diaClique: string | null;
  // Do negócio.
  cliente: string | null;
  jaCliente: boolean;
  servicos: number;
  receita: number;
  margem: number;
  servicosSemCusto: number;
  primeiroServico: Date | null;
  calculadoEm: Date;
};

export type EstadoNegocio = {
  _id: 'negocio';
  ultimaTentativa?: Date;
  ultimaOk?: Date;
  erro?: string | null;
  recebidas?: number;
  leads?: number;
  comClique?: number;
  clientes?: number;
};

export class ErroNegocio extends Error {}

/** A rota do dashboard de leads, ou null se faltar o segredo (a fase 3 fica parada, o resto não). */
export function configLeads(): { url: string; segredo: string } | null {
  const segredo = process.env.GADS_LEADS_TOKEN;
  if (!segredo || segredo.length < 32) return null;
  return { url: (process.env.LEADS_URL || 'http://yourbox-leads:3006').replace(/\/+$/, ''), segredo };
}

/** Valida a resposta da rota: só passa o que tem a forma esperada. */
export function lerResposta(corpo: unknown): LeadDoDashboard[] {
  const lista = (corpo as { leads?: unknown })?.leads;
  if (!Array.isArray(lista)) throw new ErroNegocio('A resposta do dashboard de leads não traz a lista das leads.');
  return lista.filter(
    (l): l is LeadDoDashboard =>
      !!l &&
      (l.fonte === 'lead' || l.fonte === 'efetiva') &&
      typeof l.id === 'string' && !!l.id &&
      typeof l.gclid === 'string' && !!l.gclid &&
      typeof l.em === 'string' && !isNaN(new Date(l.em).getTime()),
  );
}

export async function buscarLeads(desde: Date, ate: Date): Promise<LeadDoDashboard[]> {
  const cfg = configLeads();
  if (!cfg) throw new ErroNegocio('Falta o GADS_LEADS_TOKEN (o segredo da rota do dashboard de leads).');
  const url = cfg.url + '/api/conversions/leads?desde=' + encodeURIComponent(desde.toISOString()) + '&ate=' + encodeURIComponent(ate.toISOString());
  let r: Response;
  try {
    r = await fetch(url, { headers: { Authorization: 'Bearer ' + cfg.segredo }, signal: AbortSignal.timeout(30_000), cache: 'no-store' });
  } catch (e) {
    throw new ErroNegocio('O dashboard de leads não respondeu (' + cfg.url + '): ' + (e instanceof Error ? e.message : String(e)));
  }
  if (r.status === 401) throw new ErroNegocio('O dashboard de leads recusou o segredo: o GADS_LEADS_TOKEN tem de ser igual nos dois .env.');
  if (!r.ok) throw new ErroNegocio('O dashboard de leads respondeu HTTP ' + r.status + '.');
  return lerResposta(await r.json());
}

/** Os _id de uma colecção que pode ter ObjectId ou texto (Meteor). */
function ids(xs: string[]): (ObjectId | string)[] {
  return xs.flatMap((x) => (ObjectId.isValid(x) && x.length === 24 ? [new ObjectId(x), x] : [x]));
}

async function emLotes<T>(xs: T[], fn: (lote: T[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < xs.length; i += LOTE) await fn(xs.slice(i, i + LOTE));
}

/** O contacto de cada lead (fonte:id → telefone, email), lido na BD do dashboard de leads. Nunca se guarda. */
async function contactos(leads: DocLead[]): Promise<Map<string, { telefone: string | null; email: string | null }>> {
  const db = await dbLeads();
  const out = new Map<string, { telefone: string | null; email: string | null }>();
  const porFonte = { lead: leads.filter((l) => l.fonte === 'lead').map((l) => l.id), efetiva: leads.filter((l) => l.fonte === 'efetiva').map((l) => l.id) };
  await emLotes(porFonte.lead, async (lote) => {
    const docs = await db
      .collection('messages')
      .find({ _id: { $in: ids(lote) } } as Document, comPrazo({ projection: { 'leadData.telefone': 1, 'leadData.email': 1 } }))
      .toArray();
    for (const d of docs) out.set('lead:' + String(d._id), { telefone: normalizar.telefone(d.leadData?.telefone), email: normalizar.email(d.leadData?.email) });
  });
  await emLotes(porFonte.efetiva, async (lote) => {
    const docs = await db
      .collection('conversations')
      .find({ _id: { $in: ids(lote) } } as Document, comPrazo({ projection: { 'data.telefone': 1, 'data.email': 1, telemovel: 1 } }))
      .toArray();
    for (const d of docs) {
      out.set('efetiva:' + String(d._id), { telefone: normalizar.telefone(d.data?.telefone) ?? normalizar.telefone(d.telemovel), email: normalizar.email(d.data?.email) });
    }
  });
  return out;
}

/**
 * Os serviços da Yourbox desde uma data (executados ou cancelados; o preço filtra-se em atribuir), e os seus clientes.
 * O timestamp é uma data em todos os serviços desde 2024; só os de 2021 a 2023 o têm em texto (visto na cópia local,
 * 25/12/2026). O horizonte é de um ano, por isso o filtro por data chega.
 */
async function servicosEClientes(desde: Date): Promise<{ servicos: Servico[]; utilizadores: Utilizador[] }> {
  const db = await dbYourbox();
  const filtro = { companyProvider: 'Yourbox', status: { $in: ['executed', 'cancel'] }, timestamp: { $gte: desde }, client: { $type: 'string' } };
  const projeccao = { client: 1, timestamp: 1, price: 1, driverPrice: 1 };
  const [historico, activos] = await Promise.all(
    ['servicesHistory', 'services'].map((c) => db.collection(c).find(filtro, comPrazo({ projection: projeccao, maxTimeMS: PRAZO_LONGO_MS })).toArray()),
  );
  const servicos: Servico[] = [...historico, ...activos].flatMap((s) => {
    const em = s.timestamp instanceof Date ? s.timestamp : new Date(s.timestamp);
    const preco = numero(s.price);
    if (isNaN(em.getTime()) || preco === null) return [];
    return [{ id: String(s._id), cliente: String(s.client), em, preco, custo: numero(s.driverPrice) }];
  });
  const clientes = [...new Set(servicos.map((s) => s.cliente))];
  const utilizadores: Utilizador[] = [];
  await emLotes(clientes, async (lote) => {
    const docs = await db
      .collection('users')
      .find({ _id: { $in: lote } } as Document, comPrazo({ projection: { 'profile.phoneNumber': 1, 'emails.address': 1, 'profile.contactEmail': 1, createdAt: 1 } }))
      .toArray();
    for (const u of docs) {
      const criado = u.createdAt instanceof Date ? u.createdAt : u.createdAt ? new Date(u.createdAt) : null;
      utilizadores.push({
        id: String(u._id),
        telefone: normalizar.telefone(u.profile?.phoneNumber),
        email: normalizar.email(u.emails?.[0]?.address) ?? normalizar.email(u.profile?.contactEmail),
        criadoEm: criado && !isNaN(criado.getTime()) ? criado : null,
      });
    }
  });
  return { servicos, utilizadores };
}

/** Uma volta: pede as leads, junta os cliques e o negócio, e guarda. */
export async function actualizarNegocio(agora = new Date()): Promise<Required<Omit<EstadoNegocio, '_id' | 'erro' | 'ultimaTentativa' | 'ultimaOk'>>> {
  const gads = await dbGads();
  const col = gads.collection<DocLead>('leads');
  const estado = gads.collection<EstadoNegocio>('estado');
  await Promise.all([col.createIndex({ em: -1 }), col.createIndex({ gclid: 1 }), col.createIndex({ campanha: 1, dia: 1 })]);
  try {
    const recebidas = await buscarLeads(new Date(agora.getTime() - JANELA_PEDIDO_DIAS * DIA_MS), agora);

    // 1. As leads que vieram (as mais antigas, fora da janela do pedido, ficam como estavam).
    if (recebidas.length) {
      await col.bulkWrite(
        recebidas.map((l) => {
          const em = new Date(l.em);
          const clicou = l.clicouEm ? new Date(l.clicouEm) : null;
          return {
            updateOne: {
              filter: { _id: l.fonte + ':' + l.id },
              update: {
                $set: { fonte: l.fonte, id: l.id, gclid: l.gclid, em, dia: diaLisboa(em), clicouEm: clicou && !isNaN(clicou.getTime()) ? clicou : null, valor: Number(l.valor) || 0, tipo: l.tipo, como: l.como, estado: l.estado, vistaEm: agora },
              },
              upsert: true,
            },
          } as AnyBulkWriteOperation<DocLead>;
        }),
        { ordered: false },
      );
    }

    // 2. As leads dentro do horizonte, com o clique e o negócio.
    const desde = new Date(agora.getTime() - HORIZONTE_DIAS * DIA_MS);
    const leads = await col.find({ em: { $gte: desde } }, comPrazo({ maxTimeMS: PRAZO_LONGO_MS })).toArray();
    const cliques = new Map<string, Document>();
    await emLotes([...new Set(leads.map((l) => l.gclid))], async (lote) => {
      for (const c of await gads.collection('cliques').find({ _id: { $in: lote } } as Document, comPrazo()).toArray()) cliques.set(String(c._id), c);
    });
    const contacto = await contactos(leads);
    const maisAntiga = leads.reduce((m, l) => (l.em < m ? l.em : m), agora);
    const { servicos, utilizadores } = await servicosEClientes(maisAntiga);
    const paraAtribuir: LeadParaAtribuir[] = leads.map((l) => ({ chave: l._id, em: l.em, ...(contacto.get(l._id) ?? { telefone: null, email: null }) }));
    const resultado = atribuir(paraAtribuir, utilizadores, servicos);

    const ops: AnyBulkWriteOperation<DocLead>[] = leads.map((l) => {
      const c = cliques.get(l.gclid);
      const r = resultado.get(l._id)!;
      return {
        updateOne: {
          filter: { _id: l._id },
          update: {
            $set: {
              campanha: c ? String(c.campanha) : null,
              grupo: c ? String(c.grupo) : null,
              palavra: c?.palavra ? String(c.palavra) : null,
              anuncio: c?.anuncio ? String(c.anuncio) : null,
              diaClique: c ? String(c.data) : null,
              ...r,
              calculadoEm: agora,
            },
          },
        },
      };
    });
    await emLotes(ops, async (lote) => void (await col.bulkWrite(lote, { ordered: false })));

    const resumo = {
      recebidas: recebidas.length,
      leads: leads.length,
      comClique: leads.filter((l) => cliques.has(l.gclid)).length,
      clientes: new Set([...resultado.values()].filter((r) => r.servicos > 0).map((r) => r.cliente)).size,
    };
    await estado.updateOne({ _id: 'negocio' }, { $set: { ultimaTentativa: agora, ultimaOk: new Date(), erro: null, ...resumo } }, { upsert: true });
    return resumo;
  } catch (e) {
    await estado
      .updateOne({ _id: 'negocio' }, { $set: { ultimaTentativa: agora, erro: e instanceof Error ? e.message : String(e) } }, { upsert: true })
      .catch(() => {});
    throw e;
  }
}

export async function estadoNegocio(): Promise<EstadoNegocio | null> {
  return (await dbGads()).collection<EstadoNegocio>('estado').findOne({ _id: 'negocio' }, comPrazo());
}
