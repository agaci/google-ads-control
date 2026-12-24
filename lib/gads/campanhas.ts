// As campanhas com as métricas de um período, ao vivo (fase 0: a prova de que a ligação lê dados).
// Na fase 1 isto passa a vir da nossa BD, sincronizada pelo worker, para não gastar quota a cada visita.

import { deMicros, pesquisar } from './api';

export const PERIODOS = { LAST_7_DAYS: 'Últimos 7 dias', LAST_30_DAYS: 'Últimos 30 dias', THIS_MONTH: 'Este mês', LAST_MONTH: 'Mês passado' } as const;
export type Periodo = keyof typeof PERIODOS;

export type Campanha = {
  id: string;
  nome: string;
  estado: string;
  tipo: string;
  licitacao: string;
  orcamentoDia: number;
  impressoes: number;
  cliques: number;
  custo: number;
  conversoes: number;
};

type Linha = {
  campaign?: { id?: string; name?: string; status?: string; advertisingChannelType?: string; biddingStrategyType?: string };
  campaignBudget?: { amountMicros?: string };
  metrics?: { impressions?: string; clicks?: string; costMicros?: string; conversions?: number };
};

/**
 * Uma linha por campanha não removida, com os totais do período. Uma campanha sem impressões no período não aparece
 * (a Google não devolve linhas só com zeros quando há filtro de datas).
 */
export async function campanhasDoPeriodo(periodo: Periodo): Promise<Campanha[]> {
  const linhas = await pesquisar<Linha>(
    `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type,
            campaign_budget.amount_micros, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
     FROM campaign
     WHERE campaign.status != 'REMOVED' AND segments.date DURING ${periodo}
     ORDER BY metrics.cost_micros DESC`,
  );
  return linhas.map((l) => ({
    id: String(l.campaign?.id ?? ''),
    nome: l.campaign?.name ?? '',
    estado: l.campaign?.status ?? '',
    tipo: l.campaign?.advertisingChannelType ?? '',
    licitacao: l.campaign?.biddingStrategyType ?? '',
    orcamentoDia: deMicros(l.campaignBudget?.amountMicros),
    impressoes: Number(l.metrics?.impressions ?? 0),
    cliques: Number(l.metrics?.clicks ?? 0),
    custo: deMicros(l.metrics?.costMicros),
    conversoes: Number(l.metrics?.conversions ?? 0),
  }));
}

/** Nomes em português dos valores da Google que aparecem no ecrã. */
export const NOMES: Record<string, string> = {
  ENABLED: 'Activa',
  PAUSED: 'Em pausa',
  REMOVED: 'Removida',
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
};
