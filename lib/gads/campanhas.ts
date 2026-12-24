// As campanhas com as métricas de um período, lidas da nossa BD (o que a sincronização guardou em diasCampanha e
// campanhas). Não gasta quota da Google.

import { comPrazo, dbGads } from '../db';
import type { DocCampanha } from '../sync/consultas';
import { diaLisboa, somarDias } from '../tempo';

/** Os períodos, com o mesmo sentido que no Google Ads: "últimos N dias" acaba ontem. */
export const PERIODOS = { LAST_7_DAYS: 'Últimos 7 dias', LAST_30_DAYS: 'Últimos 30 dias', THIS_MONTH: 'Este mês', LAST_MONTH: 'Mês passado' } as const;
export type Periodo = keyof typeof PERIODOS;
export type Intervalo = { de: string; ate: string };

export function intervalo(periodo: Periodo, hoje: string): Intervalo {
  const inicioMes = hoje.slice(0, 8) + '01';
  switch (periodo) {
    case 'LAST_7_DAYS':
      return { de: somarDias(hoje, -7), ate: somarDias(hoje, -1) };
    case 'LAST_30_DAYS':
      return { de: somarDias(hoje, -30), ate: somarDias(hoje, -1) };
    case 'THIS_MONTH':
      return { de: inicioMes, ate: hoje };
    case 'LAST_MONTH': {
      const ate = somarDias(inicioMes, -1);
      return { de: ate.slice(0, 8) + '01', ate };
    }
  }
}

/** O período de antes, com o mesmo número de dias (para comparar). O mês passado compara com o mês anterior. */
export function intervaloAnterior(i: Intervalo, periodo: Periodo): Intervalo {
  if (periodo === 'LAST_MONTH' || periodo === 'THIS_MONTH') {
    const ate = somarDias(i.de, -1);
    const de = ate.slice(0, 8) + '01';
    // Este mês (a meio) compara com os mesmos dias do mês anterior.
    if (periodo === 'THIS_MONTH') {
      const n = Math.round((Date.parse(i.ate) - Date.parse(i.de)) / 86_400_000);
      const fim = somarDias(de, n);
      return { de, ate: fim < ate ? fim : ate };
    }
    return { de, ate };
  }
  const n = Math.round((Date.parse(i.ate) - Date.parse(i.de)) / 86_400_000) + 1;
  return { de: somarDias(i.de, -n), ate: somarDias(i.de, -1) };
}

export type Totais = { impressoes: number; cliques: number; custo: number; conversoes: number };

export type Campanha = Totais & {
  id: string;
  nome: string;
  estado: string;
  tipo: string;
  licitacao: string;
  orcamentoDia: number;
  estadoPrimario: string;
  motivos: string[];
};

const SOMAS = {
  impressoes: { $sum: '$impressoes' },
  cliques: { $sum: '$cliques' },
  custo: { $sum: '$custo' },
  conversoes: { $sum: '$conversoes' },
};

/** Uma linha por campanha com métricas no período, da que gastou mais para a que gastou menos. */
export async function campanhasDoPeriodo(i: Intervalo): Promise<Campanha[]> {
  const db = await dbGads();
  const [somas, docs] = await Promise.all([
    db
      .collection('diasCampanha')
      .aggregate<Totais & { _id: string }>([{ $match: { data: { $gte: i.de, $lte: i.ate } } }, { $group: { _id: '$campanha', ...SOMAS } }], {
        maxTimeMS: 10_000,
      })
      .toArray(),
    db.collection<DocCampanha>('campanhas').find({}, comPrazo()).toArray(),
  ]);
  const porId = new Map(docs.map((d) => [d._id, d]));
  return somas
    .filter((s) => s.impressoes > 0 || s.custo > 0)
    .map((s) => {
      const c = porId.get(s._id);
      return {
        id: s._id,
        nome: c?.nome ?? 'Campanha ' + s._id,
        estado: c?.estado ?? '',
        tipo: c?.tipo ?? '',
        licitacao: c?.licitacao ?? '',
        orcamentoDia: c?.orcamentoDia ?? 0,
        estadoPrimario: c?.estadoPrimario ?? '',
        motivos: c?.motivos ?? [],
        impressoes: s.impressoes,
        cliques: s.cliques,
        custo: s.custo,
        conversoes: s.conversoes,
      };
    })
    .sort((a, b) => b.custo - a.custo);
}

export async function totaisDoPeriodo(i: Intervalo): Promise<Totais> {
  const [t] = await (await dbGads())
    .collection('diasCampanha')
    .aggregate<Totais>([{ $match: { data: { $gte: i.de, $lte: i.ate } } }, { $group: { _id: null, ...SOMAS } }, { $project: { _id: 0 } }], { maxTimeMS: 10_000 })
    .toArray();
  return t ?? { impressoes: 0, cliques: 0, custo: 0, conversoes: 0 };
}

export const hojeNaConta = () => diaLisboa(new Date());

/** Nomes em português dos valores da Google que aparecem no ecrã. */
export const NOMES: Record<string, string> = {
  ENABLED: 'Activa',
  PAUSED: 'Em pausa',
  REMOVED: 'Removida',
  HIDDEN: 'Escondida',
  SEARCH: 'Pesquisa',
  PERFORMANCE_MAX: 'Performance Max',
  DISPLAY: 'Display',
  VIDEO: 'Vídeo',
  DEMAND_GEN: 'Demand Gen',
  MAXIMIZE_CONVERSIONS: 'Maximizar conversões',
  MAXIMIZE_CONVERSION_VALUE: 'Maximizar valor de conversões',
  TARGET_CPA: 'CPA alvo',
  TARGET_ROAS: 'ROAS alvo',
  TARGET_SPEND: 'Maximizar cliques',
  MANUAL_CPC: 'CPC manual',
  TARGET_IMPRESSION_SHARE: 'Parcela de impressões alvo',
  // Estado principal (o que o Google Ads mostra na coluna Estado)
  ELIGIBLE: 'Elegível',
  LIMITED: 'Limitada',
  NOT_ELIGIBLE: 'Não elegível',
  LEARNING: 'Em aprendizagem',
  MISCONFIGURED: 'Mal configurada',
  PENDING: 'Pendente',
  ENDED: 'Terminada',
  // Acções de conversão e carregamentos
  UPLOAD_CLICKS: 'Importação de cliques',
  UPLOAD_CALLS: 'Importação de chamadas',
  WEBPAGE: 'Página web',
  GOOGLE_ANALYTICS_4_CUSTOM: 'GA4 (evento)',
  GOOGLE_ANALYTICS_4_PURCHASE: 'GA4 (compra)',
  GOOGLE_ADS_WEB_CLIENT: 'Site do Google Ads (Programação)',
  GOOGLE_ADS_API: 'Google Ads API',
  ADS_DATA_CONNECTOR: 'Ligação de dados',
  EXCELLENT: 'Excelente',
  GOOD: 'Bom',
  NEEDS_ATTENTION: 'Precisa de atenção',
  NO_RECENT_UPLOAD: 'Sem carregamentos recentes',
};
