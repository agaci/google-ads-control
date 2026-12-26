// As alterações, de ponta a ponta (fase 2):
//  1. prever: a guarda (só conta de teste, ou a real ligada de propósito); lê da Google o estado de agora; faz o plano
//     (antes, depois, avisos, travões); manda à Google com validateOnly (valida e não aplica); guarda a pré-visualização
//     na colecção escritas, válida 10 minutos.
//  2. aplicar: a mesma pessoa, dentro dos 10 minutos; volta a ler o estado e, se mudou desde a pré-visualização, pára;
//     manda à Google a sério; actualiza a nossa BD com o que ficou; regista a resposta.
// Cada passo gasta 2 operações (a leitura e o envio). Tudo fica na colecção escritas (quem, quando, o quê, antes,
// depois, a resposta da Google), também o que a Google recusou.

import { ObjectId } from 'mongodb';
import type { Admin } from '../auth/utilizadores';
import { comPrazo, dbGads } from '../db';
import { clienteId } from '../gads/conta';
import { ErroGoogleAds, mutar, pesquisar } from '../gads/api';
import { ajudaPara } from '../gads/diagnostico';
import { GAQL_CAMPANHAS, paraCampanha, type DocCampanha } from '../sync/consultas';
import { GAQL_ANUNCIOS, GAQL_GRUPOS, GAQL_PALAVRAS, paraAnuncio, paraGrupo, paraPalavra } from '../sync/estrutura';
import { GAQL_CRITERIOS, paraCriterio, type DocCriterio, type DocGeo } from '../sync/criterios';
import { lerConfig } from '../avisos/servidor';
import { alertasAbertos } from '../vigia/vigiar';
import { chaveDoVivo, gaqlDoVivo, lerVivo, planear, type LinhaPlano, type Pedido, type Plano } from './accoes';
import { ErroEscrita, exigirEscrita } from './guarda';
import { marcarProposta, propostaPorTratar, type Origem } from '../piloto/relatorios';

const VALIDADE_MS = 10 * 60_000;

export type DocEscrita = {
  _id: ObjectId;
  /** previsto → a aplicar → feito | falhou | recusado (a conta mudou entretanto). */
  estado: 'previsto' | 'a aplicar' | 'feito' | 'falhou' | 'recusado';
  conta: string;
  teste: boolean;
  pedido: Pedido;
  titulo: string;
  linhas: LinhaPlano[];
  avisos: string[];
  confirmarTambem: string | null;
  servico: Plano['servico'];
  operacoes: unknown[];
  vivo: string;
  quem: Admin;
  previstoEm: Date;
  expira: Date;
  feitoEm?: Date;
  resposta?: unknown;
  erro?: string;
  /** A proposta do piloto de onde veio (aprovada por uma pessoa no ecrã Piloto). */
  origem?: Origem;
};

export type Previsao = { id: string; titulo: string; linhas: LinhaPlano[]; avisos: string[]; confirmarTambem: string | null; teste: boolean };

const col = async () => (await dbGads()).collection<DocEscrita>('escritas');

function mensagemDaGoogle(e: unknown): string {
  const rid = e instanceof ErroGoogleAds && e.requestId ? ' (request-id ' + e.requestId + ')' : '';
  const ajuda = ajudaPara(e);
  return (e instanceof Error ? e.message : String(e)) + rid + (ajuda ? ' ' + ajuda : '');
}

async function lerAgora(p: Pedido) {
  return lerVivo(p, await pesquisar(gaqlDoVivo(p), 20_000));
}

async function contexto(p: Pedido) {
  const db = await dbGads();
  const [config, alertas, campanha, grupo, geo] = await Promise.all([
    lerConfig(),
    alertasAbertos(),
    'campanha' in p && p.campanha ? db.collection<DocCampanha>('campanhas').findOne({ _id: p.campanha }, comPrazo()) : null,
    'grupo' in p && p.grupo ? db.collection<{ _id: string; nome: string }>('grupos').findOne({ _id: p.grupo }, comPrazo()) : null,
    p.accao === 'zonas' ? db.collection<DocGeo>('geo').find({}, comPrazo({ projection: { nome: 1, tipo: 1 } })).toArray() : null,
  ]);
  return {
    travoes: config.travoes,
    nomeCampanha: campanha?.nome,
    nomeGrupo: grupo?.nome,
    ...(geo ? { nomesGeo: new Map(geo.map((g) => [g._id, { nome: g.nome, tipo: g.tipo }])) } : {}),
    alertasCriticos: alertas.filter((a) => a.nivel === 'critico' && !a.chave.startsWith('sync')).map((a) => a.titulo),
  };
}

/** Passo 1: a pré-visualização. Lança ErroEscrita com o motivo, se a guarda, um travão ou a Google recusarem. */
export async function prever(p: Pedido, quem: Admin, origem?: Origem | null): Promise<Previsao> {
  const guarda = await exigirEscrita();
  // Uma proposta do piloto só fica ligada se ainda estiver por tratar e for o mesmo pedido.
  const deProposta = origem && (await propostaPorTratar(origem, p)) ? origem : undefined;
  const vivo = await lerAgora(p);
  const plano = planear(p, vivo, await contexto(p));
  if (plano.bloqueios.length) throw new ErroEscrita(plano.bloqueios.join(' '));
  try {
    await mutar(plano.servico, plano.operacoes, true);
  } catch (e) {
    throw new ErroEscrita('A Google não aceita esta alteração: ' + mensagemDaGoogle(e));
  }
  const agora = new Date();
  const doc: DocEscrita = {
    _id: new ObjectId(),
    estado: 'previsto',
    conta: guarda.conta,
    teste: guarda.teste,
    pedido: p,
    titulo: plano.titulo,
    linhas: plano.linhas,
    avisos: plano.avisos,
    confirmarTambem: plano.confirmarTambem,
    servico: plano.servico,
    operacoes: plano.operacoes,
    vivo: chaveDoVivo(vivo),
    quem,
    previstoEm: agora,
    expira: new Date(agora.getTime() + VALIDADE_MS),
    ...(deProposta ? { origem: deProposta } : {}),
  };
  await (await col()).insertOne(doc);
  return { id: doc._id.toHexString(), titulo: doc.titulo, linhas: doc.linhas, avisos: doc.avisos, confirmarTambem: doc.confirmarTambem, teste: doc.teste };
}

/** Passo 2: aplicar uma pré-visualização. Devolve o título do que ficou feito. */
export async function aplicar(id: string, quem: Admin, confirmouTambem: boolean): Promise<{ titulo: string }> {
  if (!ObjectId.isValid(id)) throw new ErroEscrita('Pré-visualização desconhecida.');
  const c = await col();
  const doc = await c.findOne({ _id: new ObjectId(id) }, comPrazo());
  if (!doc || doc.quem.id !== quem.id) throw new ErroEscrita('Pré-visualização desconhecida.');
  if (doc.estado !== 'previsto') throw new ErroEscrita('Esta alteração já foi tratada.');
  if (doc.expira < new Date()) throw new ErroEscrita('A pré-visualização passou dos 10 minutos. Volte a pré-visualizar.');
  if (doc.confirmarTambem && !confirmouTambem) throw new ErroEscrita('Falta a segunda confirmação: ' + doc.confirmarTambem);
  const guarda = await exigirEscrita();
  if (guarda.conta !== doc.conta || guarda.conta !== clienteId()) throw new ErroEscrita('A conta mudou desde a pré-visualização.');

  // Só uma pessoa aplica: a primeira a mudar o estado.
  const tomada = await c.updateOne({ _id: doc._id, estado: 'previsto' }, { $set: { estado: 'a aplicar' } });
  if (!tomada.modifiedCount) throw new ErroEscrita('Esta alteração já foi tratada.');

  const vivo = await lerAgora(doc.pedido).catch(() => null);
  if (!vivo || chaveDoVivo(vivo) !== doc.vivo) {
    await c.updateOne({ _id: doc._id }, { $set: { estado: 'recusado', erro: 'a conta mudou desde a pré-visualização', feitoEm: new Date() } });
    throw new ErroEscrita('A conta mudou desde a pré-visualização (alguém alterou entretanto). Volte a pré-visualizar.');
  }
  try {
    const resposta = await mutar(doc.servico, doc.operacoes, false);
    await c.updateOne({ _id: doc._id }, { $set: { estado: 'feito', feitoEm: new Date(), resposta } });
  } catch (e) {
    const erro = mensagemDaGoogle(e);
    await c.updateOne({ _id: doc._id }, { $set: { estado: 'falhou', feitoEm: new Date(), erro } });
    throw new ErroEscrita('A Google recusou: ' + erro);
  }
  await refrescarLocal(doc.pedido).catch((e) => console.error('[escrita] BD local por actualizar:', e instanceof Error ? e.message : e));
  if (doc.origem) {
    await marcarProposta(doc.origem, 'aplicada', quem.nome || quem.email, { escrita: id, linhas: doc.linhas }).catch((e) =>
      console.error('[escrita] proposta do piloto por marcar:', e instanceof Error ? e.message : e),
    );
  }
  return { titulo: doc.titulo };
}

/** Depois de aplicar, relê da Google o que mudou e guarda-o na nossa BD (o ecrã mostra-o logo, sem esperar a sincronização). */
async function refrescarLocal(p: Pedido): Promise<void> {
  const db = await dbGads();
  const agora = new Date();
  const guardar = async <T extends { _id: string }>(colecao: string, docs: T[]) => {
    for (const d of docs) await db.collection<T>(colecao).replaceOne({ _id: d._id } as never, d, { upsert: true });
  };
  if (p.accao === 'orcamento' || p.accao === 'presenca' || ((p.accao === 'estado' || p.accao === 'remover') && p.tipo === 'campanha')) {
    const id = p.accao === 'orcamento' || p.accao === 'presenca' ? p.campanha : p.id;
    await guardar('campanhas', (await pesquisar(GAQL_CAMPANHAS + ' WHERE campaign.id = ' + id)).map((l) => paraCampanha(l, agora)));
  } else if ((p.accao === 'estado' || p.accao === 'remover') && p.tipo === 'grupo') {
    await guardar('grupos', (await pesquisar(GAQL_GRUPOS + ' WHERE ad_group.id = ' + p.id)).map((l) => paraGrupo(l, agora)));
  } else if (p.accao === 'horario' || p.accao === 'zonas') {
    const docs = (await pesquisar(GAQL_CRITERIOS + ' AND campaign.id = ' + p.campanha)).map((l) => paraCriterio(l, agora)).filter((d): d is DocCriterio => !!d);
    await guardar('criteriosCampanha', docs);
    // Os critérios que saíram já não vêm: saem da BD, como na sincronização.
    await db.collection('criteriosCampanha').deleteMany({ campanha: p.campanha, actualizado: { $lt: agora } });
  } else if (p.accao === 'anuncio') {
    await guardar('anuncios', (await pesquisar(GAQL_ANUNCIOS + ' AND ad_group.id = ' + p.grupo)).map((l) => paraAnuncio(l, agora)));
  } else if (p.accao === 'estado' && p.tipo === 'anuncio') {
    const [g, a] = p.id.split('~');
    await guardar('anuncios', (await pesquisar(GAQL_ANUNCIOS + ' AND ad_group.id = ' + g + ' AND ad_group_ad.ad.id = ' + a)).map((l) => paraAnuncio(l, agora)));
  } else if ((p.accao === 'estado' && p.tipo === 'palavra') || p.accao === 'palavra' || p.accao === 'cpc' || p.accao === 'correspondencia' || p.accao === 'remover') {
    const g = p.accao === 'palavra' ? p.grupo : p.id.split('~')[0];
    await guardar('palavras', (await pesquisar(GAQL_PALAVRAS + ' AND ad_group.id = ' + g)).map((l) => paraPalavra(l, agora)));
    // A Google não devolve as removidas: as do grupo que não vieram saem da BD, como na sincronização.
    await db.collection('palavras').deleteMany({ grupo: g, actualizado: { $lt: agora } });
  }
  // As negativas não têm colecção própria: os termos passam a "Já é negativa" na próxima sincronização.
}

/** As últimas alterações feitas (ou tentadas) por esta app, para o histórico. */
export async function escritasRecentes(n = 50): Promise<DocEscrita[]> {
  return (await col()).find({ estado: { $ne: 'previsto' } }, comPrazo({ sort: { previstoEm: -1 }, limit: n })).toArray();
}
