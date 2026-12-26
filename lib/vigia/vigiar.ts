// A vigia: lê o que a sincronização guardou (e o registo do CSV do dashboard de leads), corre as regras
// (regras.ts) e abre ou fecha os alertas na colecção alertas. Não gasta quota da Google.
//
// Um alerta fica aberto enquanto a condição se mantiver (um por chave: índice único parcial) e fecha-se sozinho
// quando ela passa. Os novos ficam com avisadoEm a null até o envio (lib/avisos/avisar.ts) os mandar por email e push
// aos administradores escolhidos nas Definições; os limites das regras também vêm de lá.

import type { ObjectId } from 'mongodb';
import { comPrazo, dbGads, dbLeads } from '../db';
import type { DocAccao, DocCampanha } from '../sync/consultas';
import type { DocAnuncio, DocGrupo } from '../sync/estrutura';
import { estadoSync } from '../sync/sincronizar';
import { lerConfig } from '../avisos/servidor';
import { diaLisboa, somarDias } from '../tempo';
import { avaliar, type Condicao, type DiaConta, type EntradaVigia, type Nivel, type PedidoCsv } from './regras';

export type DocAlerta = {
  _id?: ObjectId;
  chave: string;
  nivel: Nivel;
  titulo: string;
  texto: string;
  aberto: boolean;
  abertoEm: Date;
  vistoEm: Date;
  fechadoEm: Date | null;
  avisadoEm: Date | null;
};

/** Os totais da conta por dia, somados das campanhas. */
export async function diasDaConta(desde: string): Promise<(DiaConta & { impressoes: number; custo: number; conversoesPorData: number })[]> {
  return (await dbGads())
    .collection('diasCampanha')
    .aggregate<DiaConta & { impressoes: number; custo: number; conversoesPorData: number }>(
      [
        { $match: { data: { $gte: desde } } },
        {
          $group: {
            _id: '$data',
            impressoes: { $sum: '$impressoes' },
            cliques: { $sum: '$cliques' },
            custo: { $sum: '$custo' },
            conversoes: { $sum: '$conversoes' },
            conversoesPorData: { $sum: '$conversoesPorData' },
          },
        },
        { $project: { _id: 0, data: '$_id', impressoes: 1, cliques: 1, custo: 1, conversoes: 1, conversoesPorData: 1 } },
        { $sort: { data: 1 } },
      ],
      { maxTimeMS: 10_000 },
    )
    .toArray();
}

export async function accoesGuardadas(): Promise<DocAccao[]> {
  return (await dbGads()).collection<DocAccao>('accoesConversao').find({}, comPrazo({ sort: { incluida: -1, nome: 1 } })).toArray();
}

/**
 * Os pedidos da Programação da Google ao CSV, do registo do dashboard de leads (só leitura; colecção dele). null se
 * não houver registo nenhum (em desenvolvimento, a cópia local não o tem).
 */
export async function pedidosDaProgramacao(desde: Date): Promise<(PedidoCsv & { userAgent: string | null })[] | null> {
  const col = (await dbLeads()).collection('conversionExportLog');
  const algum = await col.findOne({}, comPrazo({ projection: { _id: 1 } }));
  if (!algum) return null;
  const docs = await col
    .find(
      { at: { $gte: desde }, mark: 'uploaded', auth: 'token', dry: { $ne: true } },
      comPrazo({ projection: { _id: 0, at: 1, status: 1, rows: 1, userAgent: 1 }, sort: { at: -1 }, limit: 60 }),
    )
    .toArray();
  return docs.map((d) => ({ at: d.at as Date, status: Number(d.status), rows: d.rows == null ? null : Number(d.rows), userAgent: (d.userAgent as string) ?? null }));
}

/** Aplica as condições de agora: abre as novas, refresca as que continuam, fecha as que passaram. */
export async function aplicarCondicoes(conds: Condicao[], agora: Date): Promise<{ novos: DocAlerta[]; fechados: DocAlerta[] }> {
  const col = (await dbGads()).collection<DocAlerta>('alertas');
  const abertos = await col.find({ aberto: true }, comPrazo()).toArray();
  const porChave = new Map(abertos.map((a) => [a.chave, a]));
  const novos: DocAlerta[] = [];
  for (const c of conds) {
    if (porChave.has(c.chave)) {
      await col.updateOne({ _id: porChave.get(c.chave)!._id, aberto: true }, { $set: { nivel: c.nivel, titulo: c.titulo, texto: c.texto, vistoEm: agora } });
      porChave.delete(c.chave);
    } else {
      const doc: DocAlerta = { ...c, aberto: true, abertoEm: agora, vistoEm: agora, fechadoEm: null, avisadoEm: null };
      try {
        await col.insertOne(doc);
        novos.push(doc);
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e; // outra vigia abriu-o ao mesmo tempo
      }
    }
  }
  const fechados = [...porChave.values()];
  if (fechados.length) {
    await col.updateMany({ _id: { $in: fechados.map((a) => a._id!) }, aberto: true }, { $set: { aberto: false, fechadoEm: agora } });
  }
  return { novos, fechados };
}

export type ResultadoVigia = { condicoes: Condicao[]; novos: DocAlerta[]; fechados: DocAlerta[]; csv: 'lido' | 'sem registos' | string };

/** As campanhas activas limitadas pelo orçamento e os anúncios activos reprovados (em grupos e campanhas activos). */
async function contaParaVigia(): Promise<Pick<EntradaVigia, 'limitadas' | 'reprovados'>> {
  const db = await dbGads();
  const [cs, gs, as] = await Promise.all([
    db.collection<DocCampanha>('campanhas').find({ estado: 'ENABLED' }, comPrazo()).toArray(),
    db.collection<DocGrupo>('grupos').find({ estado: 'ENABLED' }, comPrazo()).toArray(),
    db.collection<DocAnuncio>('anuncios').find({ estado: 'ENABLED', aprovacao: 'DISAPPROVED' }, comPrazo()).toArray(),
  ]);
  const campanhas = new Map(cs.map((c) => [c._id, c]));
  const grupos = new Map(gs.map((g) => [g._id, g]));
  return {
    limitadas: cs.filter((c) => c.motivos.includes('BUDGET_CONSTRAINED')).map((c) => ({ id: c._id, nome: c.nome })),
    reprovados: as
      .filter((a) => campanhas.has(a.campanha) && grupos.has(a.grupo))
      .map((a) => ({ id: a._id, campanha: campanhas.get(a.campanha)!.nome, grupo: grupos.get(a.grupo)!.nome, titulo: a.titulos[0]?.texto ?? 'Anúncio ' + a.anuncio, politicas: a.politicas })),
  };
}

/** Fase 5: o erro da última volta do envio dos clientes e as recusas da Google dos últimos 3 dias (null se não corre). */
async function envioDosClientes(agora: Date): Promise<EntradaVigia['envioClientes']> {
  const db = await dbGads();
  const [e, pedidos] = await Promise.all([
    db.collection<{ _id: string; erro?: string | null }>('estado').findOne({ _id: 'conversoes' }, comPrazo()),
    db
      .collection<{ _id: string; em: Date; erros?: { motivo: string; n: number }[] }>('pedidosConversoes')
      .find({ em: { $gte: new Date(agora.getTime() - 3 * 86_400_000) }, 'erros.0': { $exists: true } }, comPrazo())
      .toArray(),
  ]);
  if (!e) return null;
  const recusas = new Map<string, number>();
  for (const p of pedidos) for (const x of p.erros ?? []) recusas.set(x.motivo, (recusas.get(x.motivo) ?? 0) + x.n);
  return { erro: e.erro ?? null, recusas: [...recusas].map(([motivo, n]) => ({ motivo, n })) };
}

/** Uma volta da vigia. */
export async function vigiar(agora = new Date()): Promise<ResultadoVigia> {
  const desde = somarDias(diaLisboa(agora), -40);
  const [dias, accoes, estado, config] = await Promise.all([diasDaConta(desde), accoesGuardadas(), estadoSync(), lerConfig()]);
  // O registo do CSV é de outra app: se não se conseguir ler, a vigia continua sem essa regra (e diz porquê).
  let pedidosCsv: PedidoCsv[] | null = null;
  let csv: ResultadoVigia['csv'] = 'sem registos';
  try {
    pedidosCsv = await pedidosDaProgramacao(new Date(agora.getTime() - 14 * 24 * 3600_000));
    if (pedidosCsv) csv = 'lido';
  } catch (e) {
    csv = 'erro: ' + (e instanceof Error ? e.message : String(e));
  }
  const [{ limitadas, reprovados }, envioClientes] = await Promise.all([contaParaVigia(), envioDosClientes(agora)]);
  const condicoes = avaliar({ agora, dias, accoes, pedidosCsv, ultimaSyncOk: estado?.ultimaOk ?? null, limitadas, reprovados, envioClientes, config: config.vigia });
  const { novos, fechados } = await aplicarCondicoes(condicoes, agora);
  await (await dbGads()).collection<{ _id: string }>('estado').updateOne(
    { _id: 'vigia' },
    { $set: { ultima: agora, condicoes: condicoes.length, csv } },
    { upsert: true },
  );
  return { condicoes, novos, fechados, csv };
}

export async function alertasAbertos(): Promise<DocAlerta[]> {
  return (await dbGads()).collection<DocAlerta>('alertas').find({ aberto: true }, comPrazo({ sort: { nivel: -1, abertoEm: -1 } })).toArray();
}

export async function alertasRecentes(dias = 14, limite = 20): Promise<DocAlerta[]> {
  return (await dbGads())
    .collection<DocAlerta>('alertas')
    .find({ aberto: false, fechadoEm: { $gte: new Date(Date.now() - dias * 86_400_000) } }, comPrazo({ sort: { fechadoEm: -1 }, limit: limite }))
    .toArray();
}
