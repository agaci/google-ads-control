// Os dados que o piloto dá à IA, todos da yb_gads (o que a sincronização e o retorno guardaram): não gastam quota da
// Google nem lêem a weby. Saem duas coisas: o texto para a IA (compacto: ids, números arredondados) e a situação
// para as regras (regras.ts), tirados dos mesmos dados.

import type { Document } from 'mongodb';
import { comPrazo, dbGads } from '../db';
import { diaLisboa, somarDias } from '../tempo';
import { listaCampanhas, nomes, palavrasDoPeriodo, palavrasExistentes, termosDoPeriodo, zonasEHorarios, anunciosDoPeriodo, horasDoPeriodo } from '../leitura';
import { retornoDoPeriodo, type LinhaRetorno } from '../negocio/leitura';
import { alertasAbertos } from '../vigia/vigiar';
import { lerConfig } from '../avisos/servidor';
import { resumoHorario, type DocGeo } from '../sync/criterios';
import type { DocEscrita } from '../escrita/executar';
import { textoObjectivo, type ConfigPiloto } from './config';
import { projeccaoMes, quedaDeLeads, type Situacao } from './regras';
import type { DocRelatorio } from './relatorios';

const OPCOES = { maxTimeMS: 15_000, allowDiskUse: true };
const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** As métricas em linha curta, para poupar texto: [impressões, cliques, custo €, conversões]. */
const m = (x: { impressoes: number; cliques: number; custo: number; conversoes: number } | undefined) =>
  x ? [x.impressoes, x.cliques, r2(x.custo), r1(x.conversoes)] : [0, 0, 0, 0];

/** O retorno em linha curta: [leads, clientes, novos, serviços, margem €]. */
const ret = (x: LinhaRetorno | undefined) => (x ? [x.leads, x.clientes, x.novos, x.servicos, Math.round(x.margem)] : [0, 0, 0, 0, 0]);

async function somaPorCampanha(de: string, ate: string) {
  const linhas = await (await dbGads())
    .collection('diasCampanha')
    .aggregate<{ _id: string; impressoes: number; cliques: number; custo: number; conversoes: number }>(
      [
        { $match: { data: { $gte: de, $lte: ate } } },
        { $group: { _id: '$campanha', impressoes: { $sum: '$impressoes' }, cliques: { $sum: '$cliques' }, custo: { $sum: '$custo' }, conversoes: { $sum: '$conversoes' } } },
      ],
      OPCOES,
    )
    .toArray();
  return new Map(linhas.map((l) => [l._id, l]));
}

async function porDia(colecao: 'diasCampanha' | 'leads', de: string, ate: string): Promise<Map<string, { custo: number; conversoes: number; leads: number }>> {
  const campo = colecao === 'leads' ? '$dia' : '$data';
  const match: Document = colecao === 'leads' ? { dia: { $gte: de, $lte: ate } } : { data: { $gte: de, $lte: ate } };
  const grupo: Document =
    colecao === 'leads' ? { _id: campo, leads: { $sum: 1 } } : { _id: campo, custo: { $sum: '$custo' }, conversoes: { $sum: '$conversoes' } };
  const linhas = await (await dbGads()).collection(colecao).aggregate<{ _id: string; custo?: number; conversoes?: number; leads?: number }>([{ $match: match }, { $group: grupo }], OPCOES).toArray();
  return new Map(linhas.map((l) => [l._id, { custo: l.custo ?? 0, conversoes: l.conversoes ?? 0, leads: l.leads ?? 0 }]));
}

export type Dados = {
  /** O que vai para a IA (JSON). */
  paraIA: Record<string, unknown>;
  situacao: Situacao;
  numeros: { gastoMes: number; projeccao: number; tecto: number; leads7: number; leadsAntes7: number; conversoesAEntrar: boolean };
};

export async function recolherDados(config: ConfigPiloto, agora = new Date()): Promise<Dados> {
  const db = await dbGads();
  const hoje = diaLisboa(agora);
  const ontem = somarDias(hoje, -1);
  const p7 = { de: somarDias(hoje, -7), ate: ontem };
  const p30 = { de: somarDias(hoje, -30), ate: ontem };
  // O retorno precisa de tempo (uma lead leva dias a dar cliente e serviços): 90 dias.
  const p90 = { de: somarDias(hoje, -90), ate: ontem };
  const inicioMes = hoje.slice(0, 8) + '01';
  const [ano, mes] = hoje.split('-').map(Number);
  const diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const diasRestantes = diasNoMes - Number(hoje.slice(8, 10)) + 1;

  const [n, zh, m7, m30, mMes, ret90, pal30, existentes, termos, anuncios, horas, alertas, dias, leadsDias, escritas, relatorios, geo, avisos] = await Promise.all([
    nomes(),
    zonasEHorarios(),
    somaPorCampanha(p7.de, p7.ate),
    somaPorCampanha(p30.de, p30.ate),
    somaPorCampanha(inicioMes, hoje),
    retornoDoPeriodo(p90),
    palavrasDoPeriodo(p30),
    palavrasExistentes(),
    termosDoPeriodo(p30, {}, 120),
    anunciosDoPeriodo(p30),
    horasDoPeriodo(p30),
    alertasAbertos(),
    porDia('diasCampanha', somarDias(hoje, -14), ontem),
    porDia('leads', somarDias(hoje, -14), ontem),
    db.collection<DocEscrita>('escritas').find({ estado: 'feito', feitoEm: { $gte: new Date(agora.getTime() - 21 * 86_400_000) } }, comPrazo({ sort: { feitoEm: -1 }, limit: 40 })).toArray(),
    db.collection<DocRelatorio>('relatorios').find({}, comPrazo({ sort: { em: -1 }, limit: 5 })).toArray(),
    db.collection<DocGeo>('geo').find({ tipo: { $in: ['Region', 'Municipality'] } }, comPrazo({ projection: { nome: 1, tipo: 1 } })).toArray(),
    lerConfig(),
  ]);

  const campanhas = listaCampanhas(n);
  const retC = new Map(ret90.porCampanha.map((l) => [l.id, l]));
  const retP = new Map(ret90.porPalavra.map((l) => [l.id, l]));
  const m30p = new Map(pal30.map((l) => [l.id, l]));
  const criticos = alertas.filter((a) => a.nivel === 'critico' && !a.chave.startsWith('sync'));

  // As palavras: as activas e as que gastaram nos 30 dias (as pausadas sem gasto ficam de fora, para poupar texto).
  const palavras = existentes.filter((p) => p.estado === 'ENABLED' || (m30p.get(p._id)?.custo ?? 0) > 0);
  const gastoMes = [...mMes.values()].reduce((a, x) => a + x.custo, 0);

  const somaLeads = (de: number, ate: number) => {
    let t = 0;
    for (let i = de; i <= ate; i++) t += leadsDias.get(somarDias(hoje, -i))?.leads ?? 0;
    return t;
  };
  const leads7 = somaLeads(1, 7);
  const leadsAntes7 = somaLeads(8, 14);

  const situacao: Situacao = {
    campanhas: new Map(campanhas.map((c) => [c._id, { nome: c.nome, estado: c.estado, orcamentoDia: c.orcamentoDia, orcamento: c.orcamento }])),
    grupos: new Map([...n.grupos.values()].filter((g) => g.estado !== 'REMOVED').map((g) => [g._id, { campanha: g.campanha, estado: g.estado, nome: g.nome }])),
    palavras: new Map(existentes.map((p) => [p._id, { campanha: p.campanha, grupo: p.grupo, estado: p.estado, cpcEfectivo: p.cpcEfectivo, texto: p.texto, correspondencia: p.correspondencia }])),
    anuncios: new Set(anuncios.filter((a) => a.anuncio.estado !== 'REMOVED').map((a) => a.anuncio._id)),
    gastoMes: r2(gastoMes),
    diasRestantes,
    conversoesAEntrar: criticos.length === 0,
    quedaLeads: quedaDeLeads(leads7, leadsAntes7),
    aplicadasHoje: escritas.filter((e) => e.quem.id === 'piloto' && e.feitoEm && diaLisboa(e.feitoEm) === hoje).length,
  };
  const projeccao = projeccaoMes(situacao);

  const paraIA = {
    hoje,
    legenda: {
      metricas: '[impressões, cliques, custo €, conversões na Google]',
      retorno: '[leads, clientes com serviços, clientes novos, serviços, margem €] dos últimos 90 dias, pelo dia da lead (dados reais da plataforma)',
      ids: 'campanha e grupo: número; palavra-chave e anúncio: "<grupo>~<id>"',
    },
    objectivo: textoObjectivo(config),
    notasDoHelder: config.notas || null,
    limites: {
      tectoMensal: config.tectoMensal,
      gastoDoMes: r2(gastoMes),
      diasQueFaltamNoMes: diasRestantes,
      projeccaoDoMesComOsOrcamentosDeAgora: projeccao,
      orcamentoMaximoPorCampanha: avisos.travoes.orcamentoMax,
      cpcMaximo: avisos.travoes.cpcMax,
      maiorMudancaPorDiaPct: config.maxMudancaPct,
    },
    conversoes: {
      aEntrar: situacao.conversoesAEntrar,
      alertasCriticos: criticos.map((a) => a.titulo + ': ' + a.texto),
      outrosAlertas: alertas.filter((a) => a.nivel !== 'critico').map((a) => a.titulo),
    },
    leadsPorDia14: [...Array(14)].map((_, i) => {
      const d = somarDias(hoje, -14 + i);
      return [d, leadsDias.get(d)?.leads ?? 0, r2(dias.get(d)?.custo ?? 0), r1(dias.get(d)?.conversoes ?? 0)];
    }),
    legendaLeadsPorDia: '[dia, leads, custo €, conversões na Google]',
    quedaDeLeads: situacao.quedaLeads,
    retornoTotal90: { ...ret90.total, custo: r2(ret90.total.custo) },
    campanhas: campanhas.map((c) => {
      const z = zh.get(c._id);
      return {
        id: c._id,
        nome: c.nome,
        estado: c.estado,
        estadoGoogle: c.estadoPrimario + (c.motivos.length ? ' (' + c.motivos.join(', ') + ')' : ''),
        tipo: c.tipo,
        licitacao: c.licitacao,
        orcamentoDia: c.orcamentoDia,
        orcamentoPartilhado: c.orcamentoPartilhado,
        aQuemMostra: c.presenca,
        horario: resumoHorario(z?.horario ?? []),
        zonas: (z?.incluir ?? []).map((x) => x.id + ' ' + x.nome),
        zonasExcluidas: (z?.excluir ?? []).map((x) => x.id + ' ' + x.nome),
        metricas7: m(m7.get(c._id)),
        metricas30: m(m30.get(c._id)),
        custo90: r2(retC.get(c._id)?.custo ?? 0),
        retorno90: ret(retC.get(c._id)),
      };
    }),
    grupos: [...situacao.grupos].map(([id, g]) => ({ id, nome: g.nome, campanha: g.campanha, estado: g.estado })),
    palavras: palavras
      .map((p) => ({
        id: p._id,
        texto: p.texto,
        correspondencia: p.correspondencia,
        estado: p.estado,
        campanha: p.campanha,
        qualidade: p.qualidade,
        cpc: p.cpc,
        cpcEfectivo: r2(p.cpcEfectivo),
        metricas30: m(m30p.get(p._id)),
        retorno90: ret(retP.get(p._id)),
      }))
      .sort((a, b) => (b.metricas30[2] as number) - (a.metricas30[2] as number)),
    termosDePesquisa30: termos.linhas.map((t) => ({
      termo: t.termo,
      metricas: m(t),
      estado: t.estados.join(','),
      palavras: t.palavras.slice(0, 3),
      campanhas: t.campanhas,
      grupos: t.grupos.slice(0, 3),
    })),
    legendaTermos: 'estado: ADDED já é palavra-chave, EXCLUDED já é negativa, NONE nenhum; palavras: "texto|correspondência" que o activou',
    anuncios: anuncios
      .filter((a) => a.anuncio.estado !== 'REMOVED' && n.campanhas.get(a.anuncio.campanha)?.estado !== 'REMOVED')
      .map((a) => ({
        id: a.anuncio._id,
        campanha: a.anuncio.campanha,
        grupo: a.anuncio.grupo,
        estado: a.anuncio.estado,
        aprovacao: a.anuncio.aprovacao,
        forca: a.anuncio.forca,
        metricas30: m(a),
        url: a.anuncio.urls[0] ?? null,
        caminho: a.anuncio.caminho || null,
        titulos: a.anuncio.titulos.map((t) => t.texto + (t.desempenho ? ' [' + t.desempenho + ']' : '')),
        descricoes: a.anuncio.descricoes.map((t) => t.texto + (t.desempenho ? ' [' + t.desempenho + ']' : '')),
      })),
    legendaAnuncios: 'cada título e descrição leva o desempenho da Google entre parênteses: BEST, GOOD, LOW, LEARNING, PENDING, UNRATED',
    porDiaDaSemana30: [0, 1, 2, 3, 4, 5, 6].map((d) => {
      const cs = horas.filter((h) => h.diaSemana === d);
      return [['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][d], ...m({ impressoes: cs.reduce((a, x) => a + x.impressoes, 0), cliques: cs.reduce((a, x) => a + x.cliques, 0), custo: cs.reduce((a, x) => a + x.custo, 0), conversoes: cs.reduce((a, x) => a + x.conversoes, 0) })];
    }),
    porHora30: [...Array(24)].map((_, h) => {
      const cs = horas.filter((x) => x.hora === h);
      return [h, ...m({ impressoes: cs.reduce((a, x) => a + x.impressoes, 0), cliques: cs.reduce((a, x) => a + x.cliques, 0), custo: cs.reduce((a, x) => a + x.custo, 0), conversoes: cs.reduce((a, x) => a + x.conversoes, 0) })];
    }),
    zonasDePortugal: geo.map((g) => g._id + ' ' + g.nome + ' (' + (g.tipo === 'Region' ? 'distrito' : 'concelho') + ')'),
    alteracoesFeitas21dias: escritas.map((e) => ({ quando: diaLisboa(e.feitoEm ?? e.previstoEm), quem: e.quem.id === 'piloto' ? 'piloto' : e.quem.nome || 'pessoa', o: e.titulo })),
    relatoriosAnteriores: relatorios.map((r) => ({
      dia: r.dia,
      modo: r.modo,
      resumo: r.resumo,
      propostas: r.propostas.map((p) => p.titulo + ' → ' + p.estado + (p.motivo ? ' (' + p.motivo + ')' : '')),
    })),
  };
  return {
    paraIA,
    situacao,
    numeros: { gastoMes: r2(gastoMes), projeccao, tecto: config.tectoMensal, leads7, leadsAntes7, conversoesAEntrar: situacao.conversoesAEntrar },
  };
}
