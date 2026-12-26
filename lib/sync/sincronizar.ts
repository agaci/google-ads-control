// A sincronização: vai buscar à Google o estado das campanhas, dos grupos, das palavras-chave e dos anúncios, as
// métricas por dia (campanhas, palavras, termos de pesquisa, anúncios, horas), as acções de conversão com os
// carregamentos e o histórico de alterações, e guarda tudo na yb_gads. Os ecrãs lêem daí: rápidos, e sem gastar quota
// a cada visita.
//
// Corre no worker (worker/index.ts), de hora a hora. Cada volta gasta 15 operações, uma por consulta (os cliques, uma
// por dia lido: 2 na volta da hora, 7 na longa, 90 na inicial). O intervalo de dias de cada uma depende da volta
// (JANELAS):
//  - "hora": de anteontem a hoje (as métricas chegam com umas 3 h de atraso e mudam durante o dia);
//  - "longa", uma vez por dia: os últimos 30 dias (as conversões importadas contam no dia do clique, por isso os dias
//    de trás também mudam);
//  - "inicial", na primeira vez de cada parte: 400 dias (90 nos termos e nas horas, que são muitas linhas).
// Dá cerca de 370 operações por dia, das 2 880 do Explorer. As zonas de Portugal (para escolher pelo nome) lêem-se uma vez
// por mês.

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
import {
  GAQL_ANUNCIOS,
  GAQL_GRUPOS,
  GAQL_PALAVRAS,
  gaqlAlteracoes,
  gaqlDiasAnuncio,
  gaqlDiasPalavra,
  gaqlDiasTermo,
  gaqlHoras,
  paraAlteracao,
  paraAnuncio,
  paraDiaAnuncio,
  paraDiaPalavra,
  paraDiaTermo,
  paraGrupo,
  paraHora,
  paraPalavra,
  type DocAlteracao,
  type DocAnuncio,
  type DocDiaAnuncio,
  type DocDiaPalavra,
  type DocDiaTermo,
  type DocGrupo,
  type DocHora,
  type DocPalavra,
} from './estrutura';
import { gaqlCliques, paraClique, type DocClique } from './cliques';
import { GAQL_CRITERIOS, GAQL_GEO, paraCriterio, paraGeo, type DocCriterio, type DocGeo } from './criterios';

/** De quanto em quanto tempo se relê a lista das zonas de Portugal (muda muito pouco). */
const GEO_CADA_MS = 30 * 24 * 3600_000;

export type TipoSync = 'hora' | 'longa' | 'inicial';
export type ParteComDias = 'dias' | 'palavras' | 'termos' | 'horas' | 'anuncios' | 'alteracoes' | 'cliques';
/**
 * Quantos dias (até hoje) lê cada parte em cada tipo de volta. A Google só guarda 30 dias de alterações e 90 de cliques
 * (click_view, um dia por consulta).
 */
export const JANELAS: Record<ParteComDias, Record<TipoSync, number>> = {
  dias: { hora: 3, longa: 30, inicial: 400 },
  palavras: { hora: 3, longa: 30, inicial: 400 },
  termos: { hora: 3, longa: 30, inicial: 90 },
  horas: { hora: 3, longa: 30, inicial: 90 },
  anuncios: { hora: 3, longa: 30, inicial: 400 },
  alteracoes: { hora: 2, longa: 29, inicial: 29 },
  cliques: { hora: 2, longa: 7, inicial: 90 },
};
export const DIAS_POR_TIPO = JANELAS.dias;
/** Os nomes das partes com dias no registo (o ecrã de Ligação à Google). */
const NOME_PARTE: Record<ParteComDias, string> = {
  dias: 'campanhas por dia',
  palavras: 'palavras por dia',
  termos: 'termos por dia',
  horas: 'horas',
  anuncios: 'anúncios por dia',
  alteracoes: 'alterações',
  cliques: 'cliques',
};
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
  /** As partes que já fizeram a leitura inicial (uma parte nova faz a sua na primeira volta, seja qual for). */
  iniciadas?: Partial<Record<ParteComDias, Date>>;
};

const TTL_REGISTO_S = 90 * 24 * 3600;

let indicesFeitos = false;
/** Os índices das colecções da app. Idempotente. */
export async function garantirIndices(): Promise<void> {
  if (indicesFeitos) return;
  const db = await dbGads();
  await Promise.all([
    db.collection('diasCampanha').createIndex({ data: 1 }),
    db.collection('diasPalavra').createIndex({ data: 1 }),
    db.collection('diasTermo').createIndex({ data: 1 }),
    db.collection('horasCampanha').createIndex({ data: 1 }),
    db.collection('diasAnuncio').createIndex({ data: 1 }),
    db.collection('cliques').createIndex({ data: 1 }),
    db.collection('criteriosCampanha').createIndex({ campanha: 1 }),
    db.collection('alteracoes').createIndex({ em: -1 }),
    db.collection('escritas').createIndex({ previstoEm: -1 }),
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
    const estado = await estadoSync();
    const tipo = forcar ?? tipoDevido(estado, inicio);
    const hoje = diaLisboa(inicio);
    const partes: Parte[] = [];
    const iniciadas: ParteComDias[] = [];
    let operacoes = 0;
    /** O primeiro dia a ler para uma parte; a que ainda não fez a leitura inicial, fá-la agora. */
    const desde = (p: ParteComDias) => {
      const inicial = tipo === 'inicial' || !estado?.iniciadas?.[p];
      if (inicial) iniciadas.push(p);
      return somarDias(hoje, -(JANELAS[p][inicial ? 'inicial' : tipo] - 1));
    };
    /** Uma parte com dias: lê o intervalo, guarda e apaga do intervalo as linhas que deixaram de vir. */
    async function porDias<T extends Document & { _id: string; actualizado: Date; data: string }>(
      nome: ParteComDias,
      colecao: string,
      gaql: (de: string, ate: string) => string,
      para: (l: never, agora: Date) => T,
    ): Promise<boolean> {
      const de = desde(nome);
      const ok = await parte(NOME_PARTE[nome], partes, async () => {
        operacoes++;
        const docs = (await pesquisar(gaql(de, hoje), 180_000)).map((l) => para(l as never, inicio)).filter((d) => d._id && d.data);
        await guardar<T>(colecao, docs, inicio, { data: { $gte: de, $lte: hoje } });
        return docs.length;
      });
      if (!ok) iniciadas.splice(iniciadas.indexOf(nome), 1);
      return ok;
    }

    await parte('campanhas', partes, async () => {
      operacoes++;
      const docs = (await pesquisar(GAQL_CAMPANHAS)).map((l) => paraCampanha(l, inicio)).filter((d) => d._id);
      await guardar<DocCampanha>('campanhas', docs, inicio);
      return docs.length;
    });

    // As zonas e os horários de cada campanha (fase 4): o estado de agora, para o ecrã e para as janelas de alteração.
    await parte('zonas e horários', partes, async () => {
      operacoes++;
      const docs = (await pesquisar(GAQL_CRITERIOS, 60_000)).map((l) => paraCriterio(l, inicio)).filter((d): d is DocCriterio => !!d);
      await guardar<DocCriterio>('criteriosCampanha', docs, inicio);
      return docs.length;
    });
    // A lista das zonas de Portugal: só se ainda não houver, ou de mês a mês.
    const geoUltimo = await db.collection<DocGeo>('geo').findOne({}, { sort: { actualizado: -1 }, projection: { actualizado: 1 }, maxTimeMS: 10_000 });
    if (!geoUltimo || inicio.getTime() - geoUltimo.actualizado.getTime() > GEO_CADA_MS) {
      await parte('zonas de Portugal', partes, async () => {
        operacoes++;
        const docs = (await pesquisar(GAQL_GEO, 60_000)).map((l) => paraGeo(l, inicio)).filter((d): d is DocGeo => !!d);
        if (docs.length) await guardar<DocGeo>('geo', docs, inicio);
        return docs.length;
      });
    }

    // Um dia que deixou de ter linha (ex.: o gasto foi corrigido para zero) sai; os dias fora do intervalo ficam.
    const diasOk = await porDias<DocDia>('dias', 'diasCampanha', gaqlDias, paraDia);

    await parte('grupos', partes, async () => {
      operacoes++;
      const docs = (await pesquisar(GAQL_GRUPOS)).map((l) => paraGrupo(l, inicio)).filter((d) => d._id);
      await guardar<DocGrupo>('grupos', docs, inicio);
      return docs.length;
    });

    await parte('palavras-chave', partes, async () => {
      operacoes++;
      const docs = (await pesquisar(GAQL_PALAVRAS, 120_000)).map((l) => paraPalavra(l, inicio)).filter((d) => d.grupo);
      await guardar<DocPalavra>('palavras', docs, inicio);
      return docs.length;
    });

    await porDias<DocDiaPalavra>('palavras', 'diasPalavra', gaqlDiasPalavra, paraDiaPalavra);
    await porDias<DocDiaTermo>('termos', 'diasTermo', gaqlDiasTermo, paraDiaTermo);
    await porDias<DocHora>('horas', 'horasCampanha', gaqlHoras, paraHora);

    await parte('anúncios', partes, async () => {
      operacoes++;
      const docs = (await pesquisar(GAQL_ANUNCIOS, 120_000)).map((l) => paraAnuncio(l, inicio)).filter((d) => d.grupo && d.anuncio);
      await guardar<DocAnuncio>('anuncios', docs, inicio);
      return docs.length;
    });
    await porDias<DocDiaAnuncio>('anuncios', 'diasAnuncio', gaqlDiasAnuncio, paraDiaAnuncio);

    // As alterações não se apagam: a Google esquece-as ao fim de 30 dias, a nossa BD guarda-as.
    {
      const de = desde('alteracoes');
      const ok = await parte('alterações', partes, async () => {
        operacoes++;
        const docs = (await pesquisar(gaqlAlteracoes(de, hoje), 120_000)).map((l) => paraAlteracao(l, inicio)).filter((d) => d._id);
        if (docs.length) {
          await (await dbGads())
            .collection<DocAlteracao>('alteracoes')
            .bulkWrite(docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })), { ordered: false });
        }
        return docs.length;
      });
      if (!ok) iniciadas.splice(iniciadas.indexOf('alteracoes'), 1);
    }

    // Os cliques: o click_view só se lê um dia de cada vez. Os dias lidos substituem-se; os de fora ficam.
    {
      const de = desde('cliques');
      const ok = await parte(NOME_PARTE.cliques, partes, async () => {
        const docs: DocClique[] = [];
        for (let dia = de; dia <= hoje; dia = somarDias(dia, 1)) {
          operacoes++;
          for (const l of await pesquisar(gaqlCliques(dia), 120_000)) {
            const d = paraClique(l as never, inicio);
            if (d._id && d.data) docs.push(d);
          }
        }
        await guardar<DocClique>('cliques', docs, inicio, { data: { $gte: de, $lte: hoje } });
        return docs.length;
      });
      if (!ok) iniciadas.splice(iniciadas.indexOf('cliques'), 1);
    }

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
          ...Object.fromEntries(iniciadas.map((p) => ['iniciadas.' + p, fim])),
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
