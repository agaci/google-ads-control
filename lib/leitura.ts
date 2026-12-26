// As leituras das páginas da conta (campanhas, palavras-chave, termos de pesquisa, horas e histórico), da yb_gads. Não
// gastam quota: é o que a sincronização guardou (lib/sync).

import type { Document } from 'mongodb';
import { comPrazo, dbGads } from './db';
import type { Intervalo } from './gads/campanhas';
import type { DocCampanha } from './sync/consultas';
import type { DocAlteracao, DocAnuncio, DocGrupo, DocPalavra, Numeros } from './sync/estrutura';
import { nomeZona, type DocCriterio, type DocGeo, type Intervalo as IntervaloHorario } from './sync/criterios';

const SOMAS = {
  impressoes: { $sum: '$impressoes' },
  cliques: { $sum: '$cliques' },
  custo: { $sum: '$custo' },
  conversoes: { $sum: '$conversoes' },
};
const OPCOES = { maxTimeMS: 15_000, allowDiskUse: true };
const noIntervalo = (i: Intervalo) => ({ data: { $gte: i.de, $lte: i.ate } });

export type Nomes = { campanhas: Map<string, DocCampanha>; grupos: Map<string, DocGrupo> };

export async function nomes(): Promise<Nomes> {
  const db = await dbGads();
  const [cs, gs] = await Promise.all([
    db.collection<DocCampanha>('campanhas').find({}, comPrazo()).toArray(),
    db.collection<DocGrupo>('grupos').find({}, comPrazo()).toArray(),
  ]);
  return { campanhas: new Map(cs.map((c) => [c._id, c])), grupos: new Map(gs.map((g) => [g._id, g])) };
}

/** As campanhas por ordem: as activas primeiro, depois as que gastaram mais nos últimos dados. */
export function listaCampanhas(n: Nomes): DocCampanha[] {
  return [...n.campanhas.values()].filter((c) => c.estado !== 'REMOVED').sort((a, b) => (a.estado === b.estado ? a.nome.localeCompare(b.nome, 'pt') : a.estado === 'ENABLED' ? -1 : 1));
}

// ---------- Grupos de anúncios (somados das palavras-chave) ----------

export type LinhaGrupo = Numeros & { grupo: string; campanha: string };

export async function gruposDoPeriodo(i: Intervalo): Promise<LinhaGrupo[]> {
  return (await dbGads())
    .collection('diasPalavra')
    .aggregate<LinhaGrupo>(
      [
        { $match: noIntervalo(i) },
        { $group: { _id: '$grupo', campanha: { $first: '$campanha' }, ...SOMAS } },
        { $project: { _id: 0, grupo: '$_id', campanha: 1, impressoes: 1, cliques: 1, custo: 1, conversoes: 1 } },
      ],
      OPCOES,
    )
    .toArray();
}

// ---------- Palavras-chave ----------

export type LinhaPalavra = Numeros & { palavra: DocPalavra | null; id: string; grupo: string; campanha: string };
export type FiltroPalavras = { campanha?: string; semConversoes?: boolean };

export async function palavrasDoPeriodo(i: Intervalo, f: FiltroPalavras = {}): Promise<LinhaPalavra[]> {
  const db = await dbGads();
  const match: Document = { ...noIntervalo(i), ...(f.campanha ? { campanha: f.campanha } : {}) };
  const [somas, docs] = await Promise.all([
    db
      .collection('diasPalavra')
      .aggregate<Numeros & { _id: string; grupo: string; campanha: string }>(
        [{ $match: match }, { $group: { _id: '$palavra', grupo: { $first: '$grupo' }, campanha: { $first: '$campanha' }, ...SOMAS } }],
        OPCOES,
      )
      .toArray(),
    db.collection<DocPalavra>('palavras').find(f.campanha ? { campanha: f.campanha, negativa: false } : { negativa: false }, comPrazo()).toArray(),
  ]);
  const porId = new Map(docs.map((d) => [d._id, d]));
  return somas
    .filter((s) => !f.semConversoes || (s.conversoes === 0 && s.custo > 0))
    .map((s) => ({ id: s._id, grupo: s.grupo, campanha: s.campanha, palavra: porId.get(s._id) ?? null, impressoes: s.impressoes, cliques: s.cliques, custo: s.custo, conversoes: s.conversoes }))
    .sort((a, b) => b.custo - a.custo || b.impressoes - a.impressoes);
}

/** As palavras activas que não tiveram nenhuma impressão no período (para limpar). */
export async function palavrasSemImpressoes(i: Intervalo, campanha?: string): Promise<DocPalavra[]> {
  const db = await dbGads();
  const comImpressoes = await db.collection('diasPalavra').distinct('palavra', { ...noIntervalo(i), impressoes: { $gt: 0 }, ...(campanha ? { campanha } : {}) }, { maxTimeMS: 15_000 });
  const visto = new Set(comImpressoes as string[]);
  const n = await nomes();
  return (await db.collection<DocPalavra>('palavras').find({ estado: 'ENABLED', negativa: false, ...(campanha ? { campanha } : {}) }, comPrazo()).toArray()).filter(
    (p) => !visto.has(p._id) && n.campanhas.get(p.campanha)?.estado === 'ENABLED' && n.grupos.get(p.grupo)?.estado === 'ENABLED',
  );
}

/** Todas as palavras-chave que existem (não negativas, não removidas): para as que não aparecem nas métricas do período. */
export async function palavrasExistentes(campanha?: string): Promise<DocPalavra[]> {
  return (await dbGads())
    .collection<DocPalavra>('palavras')
    .find({ negativa: false, estado: { $ne: 'REMOVED' }, ...(campanha ? { campanha } : {}) }, comPrazo())
    .toArray();
}

// ---------- Zonas e horários das campanhas (fase 4) ----------

export type ZonasEHorario = { horario: IntervaloHorario[]; incluir: { id: string; nome: string }[]; excluir: { id: string; nome: string }[] };

/** O horário e as zonas de agora de cada campanha, com o nome de cada zona. */
export async function zonasEHorarios(): Promise<Map<string, ZonasEHorario>> {
  const db = await dbGads();
  const [criterios, geo] = await Promise.all([
    db.collection<DocCriterio>('criteriosCampanha').find({}, comPrazo()).toArray(),
    db.collection<DocGeo>('geo').find({}, comPrazo({ projection: { nome: 1, tipo: 1 } })).toArray(),
  ]);
  const nomes = new Map(geo.map((g) => [g._id, { nome: g.nome, tipo: g.tipo }]));
  const m = new Map<string, ZonasEHorario>();
  for (const c of criterios) {
    const e = m.get(c.campanha) ?? { horario: [], incluir: [], excluir: [] };
    if (c.tipo === 'horario' && c.dia && c.de != null && c.ate != null) e.horario.push({ dia: c.dia, de: c.de, ate: c.ate });
    if (c.tipo === 'zona' && c.geo) (c.negativa ? e.excluir : e.incluir).push({ id: c.geo, nome: nomeZona(c.geo, nomes) });
    m.set(c.campanha, e);
  }
  for (const e of m.values()) for (const l of [e.incluir, e.excluir]) l.sort((a, b) => a.nome.localeCompare(b.nome, 'pt'));
  return m;
}

// ---------- Anúncios ----------

export type LinhaAnuncio = Numeros & { anuncio: DocAnuncio };

/** Os anúncios que não estão removidos, com as métricas do período (a zeros se não tiveram nenhuma). */
export async function anunciosDoPeriodo(i: Intervalo, campanha?: string): Promise<LinhaAnuncio[]> {
  const db = await dbGads();
  const filtro = campanha ? { campanha } : {};
  const [somas, docs] = await Promise.all([
    db
      .collection('diasAnuncio')
      .aggregate<Numeros & { _id: string }>([{ $match: { ...noIntervalo(i), ...filtro } }, { $group: { _id: '$anuncio', ...SOMAS } }], OPCOES)
      .toArray(),
    db.collection<DocAnuncio>('anuncios').find(filtro, comPrazo()).toArray(),
  ]);
  const porId = new Map(somas.map((x) => [x._id, x]));
  return docs
    .map((a) => {
      const m = porId.get(a._id);
      return { anuncio: a, impressoes: m?.impressoes ?? 0, cliques: m?.cliques ?? 0, custo: m?.custo ?? 0, conversoes: m?.conversoes ?? 0 };
    })
    .sort((x, y) => y.custo - x.custo || y.impressoes - x.impressoes);
}

// ---------- Termos de pesquisa ----------

export type LinhaTermo = Numeros & { termo: string; estados: string[]; palavras: string[]; grupos: string[]; campanhas: string[] };
export type FiltroTermos = { campanha?: string; candidatos?: boolean; texto?: string };

/** Um termo pode ter vindo de vários grupos e palavras-chave: soma-se tudo, e guardam-se as palavras que o activaram. */
export async function termosDoPeriodo(i: Intervalo, f: FiltroTermos = {}, limite = 500): Promise<{ linhas: LinhaTermo[]; total: number }> {
  const match: Document = { ...noIntervalo(i), ...(f.campanha ? { campanha: f.campanha } : {}) };
  if (f.texto) match.termo = { $regex: f.texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const depois: Document[] = f.candidatos ? [{ $match: { conversoes: 0, cliques: { $gte: 2 }, estados: { $nin: ['EXCLUDED', 'ADDED_EXCLUDED'] } } }] : [];
  const [r] = await (await dbGads())
    .collection('diasTermo')
    .aggregate<{ linhas: LinhaTermo[]; total: { n: number }[] }>(
      [
        { $match: match },
        {
          $group: {
            _id: '$termo',
            ...SOMAS,
            estados: { $addToSet: '$estadoTermo' },
            palavras: { $addToSet: { $concat: ['$palavraTexto', '|', '$palavraCorrespondencia'] } },
            grupos: { $addToSet: '$grupo' },
            campanhas: { $addToSet: '$campanha' },
          },
        },
        { $project: { _id: 0, termo: '$_id', impressoes: 1, cliques: 1, custo: 1, conversoes: 1, estados: 1, palavras: 1, grupos: 1, campanhas: 1 } },
        ...depois,
        { $sort: { custo: -1, cliques: -1, impressoes: -1 } },
        { $facet: { linhas: [{ $limit: limite }], total: [{ $count: 'n' }] } },
      ],
      OPCOES,
    )
    .toArray();
  return { linhas: r?.linhas ?? [], total: r?.total[0]?.n ?? 0 };
}

// ---------- Hora × dia da semana ----------

export type Celula = Numeros & { diaSemana: number; hora: number };

export async function horasDoPeriodo(i: Intervalo, campanha?: string): Promise<Celula[]> {
  return (await dbGads())
    .collection('horasCampanha')
    .aggregate<Celula>(
      [
        { $match: { ...noIntervalo(i), ...(campanha ? { campanha } : {}) } },
        { $group: { _id: { d: '$diaSemana', h: '$hora' }, ...SOMAS } },
        { $project: { _id: 0, diaSemana: '$_id.d', hora: '$_id.h', impressoes: 1, cliques: 1, custo: 1, conversoes: 1 } },
      ],
      OPCOES,
    )
    .toArray();
}

/** Quantos dias de cada dia da semana há no intervalo (para as médias por dia). */
export function diasDaSemanaNoIntervalo(i: Intervalo): number[] {
  const n = [0, 0, 0, 0, 0, 0, 0];
  for (let t = Date.parse(i.de + 'T12:00:00Z'); t <= Date.parse(i.ate + 'T12:00:00Z'); t += 86_400_000) n[new Date(t).getUTCDay()]++;
  return n;
}

// ---------- Histórico de alterações ----------

export type FiltroAlteracoes = { dias: number; tipo?: string; campanha?: string };

export async function alteracoesRecentes(f: FiltroAlteracoes, limite = 300): Promise<DocAlteracao[]> {
  const q: Document = { em: { $gte: new Date(Date.now() - f.dias * 86_400_000) } };
  if (f.tipo) q.tipoRecurso = f.tipo;
  if (f.campanha) q.campanha = f.campanha;
  return (await dbGads()).collection<DocAlteracao>('alteracoes').find(q, comPrazo({ sort: { em: -1 }, limit: limite })).toArray();
}

export async function tiposDeAlteracao(): Promise<string[]> {
  return ((await (await dbGads()).collection('alteracoes').distinct('tipoRecurso', {}, { maxTimeMS: 10_000 })) as string[]).sort();
}
