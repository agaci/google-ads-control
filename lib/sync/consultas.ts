// As consultas GAQL da sincronização e a passagem das linhas da Google para os documentos da yb_gads. Puro: sem BD
// nem rede (testes em tests/unit/sync.test.ts). Cada consulta gasta UMA operação da quota, seja qual for o tamanho.

import { deMicros } from '../gads/api';
import { deLisboa } from '../tempo';

// ---------- Campanhas (o estado de agora) ----------

export const GAQL_CAMPANHAS = `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type,
  campaign.bidding_strategy_type, campaign.primary_status, campaign.primary_status_reasons, campaign.campaign_budget,
  campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign.geo_target_type_setting.positive_geo_target_type
  FROM campaign`;

export type DocCampanha = {
  _id: string;
  nome: string;
  estado: string;
  tipo: string;
  licitacao: string;
  orcamentoDia: number;
  /** O orçamento (resource name) e se é partilhado com outras campanhas (mudá-lo muda-as a todas). */
  orcamento: string;
  orcamentoPartilhado: boolean;
  /** A quem mostra, nas zonas: PRESENCE (quem lá está) ou PRESENCE_OR_INTEREST (também quem se interessa por elas). */
  presenca: string;
  /** O estado que o Google Ads mostra (ELIGIBLE, LIMITED, NOT_ELIGIBLE…) e porquê. */
  estadoPrimario: string;
  motivos: string[];
  actualizado: Date;
};

type LinhaCampanha = {
  campaign?: {
    id?: string;
    name?: string;
    status?: string;
    advertisingChannelType?: string;
    biddingStrategyType?: string;
    primaryStatus?: string;
    primaryStatusReasons?: string[];
    campaignBudget?: string;
    geoTargetTypeSetting?: { positiveGeoTargetType?: string };
  };
  campaignBudget?: { amountMicros?: string; explicitlyShared?: boolean };
};

export function paraCampanha(l: LinhaCampanha, agora: Date): DocCampanha {
  const c = l.campaign ?? {};
  return {
    _id: String(c.id ?? ''),
    nome: c.name ?? '',
    estado: c.status ?? '',
    tipo: c.advertisingChannelType ?? '',
    licitacao: c.biddingStrategyType ?? '',
    orcamentoDia: deMicros(l.campaignBudget?.amountMicros),
    orcamento: c.campaignBudget ?? '',
    orcamentoPartilhado: l.campaignBudget?.explicitlyShared === true,
    presenca: c.geoTargetTypeSetting?.positiveGeoTargetType ?? '',
    estadoPrimario: c.primaryStatus ?? '',
    motivos: c.primaryStatusReasons ?? [],
    actualizado: agora,
  };
}

// ---------- Métricas por campanha e por dia ----------

export function gaqlDias(de: string, ate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) throw new Error('Datas inválidas: ' + de + ' a ' + ate);
  return `SELECT campaign.id, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions,
    metrics.conversions_value, metrics.conversions_by_conversion_date, metrics.all_conversions
    FROM campaign WHERE segments.date BETWEEN '${de}' AND '${ate}'`;
}

export type DocDia = {
  /** `<campanha>:<AAAA-MM-DD>` */
  _id: string;
  campanha: string;
  data: string;
  impressoes: number;
  cliques: number;
  custo: number;
  /** As conversões no dia do CLIQUE (a coluna "Conversões" do Google Ads; o que a licitação usa). */
  conversoes: number;
  /** As mesmas, no dia em que a conversão aconteceu (a lead). */
  conversoesPorData: number;
  valorConversoes: number;
  /** Também as acções que não contam para "Conversões". */
  todasConversoes: number;
  actualizado: Date;
};

type LinhaDia = {
  campaign?: { id?: string };
  segments?: { date?: string };
  metrics?: {
    impressions?: string;
    clicks?: string;
    costMicros?: string;
    conversions?: number;
    conversionsValue?: number;
    conversionsByConversionDate?: number;
    allConversions?: number;
  };
};

export function paraDia(l: LinhaDia, agora: Date): DocDia {
  const campanha = String(l.campaign?.id ?? '');
  const data = l.segments?.date ?? '';
  const m = l.metrics ?? {};
  return {
    _id: campanha + ':' + data,
    campanha,
    data,
    impressoes: Number(m.impressions ?? 0),
    cliques: Number(m.clicks ?? 0),
    custo: deMicros(m.costMicros),
    conversoes: Number(m.conversions ?? 0),
    conversoesPorData: Number(m.conversionsByConversionDate ?? 0),
    valorConversoes: Number(m.conversionsValue ?? 0),
    todasConversoes: Number(m.allConversions ?? 0),
    actualizado: agora,
  };
}

// ---------- Acções de conversão e os carregamentos ----------

export const GAQL_ACCOES = `SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type,
  conversion_action.category, conversion_action.primary_for_goal, conversion_action.include_in_conversions_metric,
  conversion_action.origin
  FROM conversion_action WHERE conversion_action.status != 'REMOVED'`;

const R = 'offline_conversion_upload_conversion_action_summary';
export const GAQL_CARREGAMENTOS = `SELECT ${R}.conversion_action_id, ${R}.conversion_action_name, ${R}.client, ${R}.status,
  ${R}.total_event_count, ${R}.successful_event_count, ${R}.pending_event_count, ${R}.last_upload_date_time,
  ${R}.daily_summaries, ${R}.alerts
  FROM ${R}`;

/** O diagnóstico da Google aos carregamentos de uma acção (Objetivos > Carregamentos > Diagnóstico, no site). */
export type ResumoCarregamentos = {
  /** GOOGLE_ADS_WEB_CLIENT (a Programação do CSV), GOOGLE_ADS_API… */
  cliente: string;
  /** EXCELLENT, GOOD, NEEDS_ATTENTION, NO_RECENT_UPLOAD */
  estado: string;
  total: number;
  sucesso: number;
  pendentes: number;
  /** A hora do último carregamento, em Lisboa, como a Google a dá; e o instante correspondente. */
  ultimo: string | null;
  ultimoEm: Date | null;
  dias: { dia: string; hora: string; sucesso: number; falhados: number; pendentes: number }[];
  alertas: { erro: string; pct: number }[];
};

export type DocAccao = {
  _id: string;
  nome: string;
  estado: string;
  tipo: string;
  categoria: string;
  origem: string;
  /** Principal para o objectivo, e incluída na coluna "Conversões" (a que a licitação usa). */
  primaria: boolean;
  incluida: boolean;
  carregamentos: ResumoCarregamentos[];
  actualizado: Date;
};

type LinhaAccao = {
  conversionAction?: {
    id?: string;
    name?: string;
    status?: string;
    type?: string;
    category?: string;
    origin?: string;
    primaryForGoal?: boolean;
    includeInConversionsMetric?: boolean;
  };
};

type LinhaCarregamentos = {
  offlineConversionUploadConversionActionSummary?: {
    conversionActionId?: string;
    client?: string;
    status?: string;
    totalEventCount?: string;
    successfulEventCount?: string;
    pendingEventCount?: string;
    lastUploadDateTime?: string;
    dailySummaries?: { uploadDate?: string; successfulCount?: string; failedCount?: string; pendingCount?: string }[];
    alerts?: { error?: Record<string, string>; errorPercentage?: number }[];
  };
};

export function paraResumo(l: LinhaCarregamentos): { accao: string; resumo: ResumoCarregamentos } {
  const s = l.offlineConversionUploadConversionActionSummary ?? {};
  const ultimo = s.lastUploadDateTime ?? null;
  return {
    accao: String(s.conversionActionId ?? ''),
    resumo: {
      cliente: s.client ?? '',
      estado: s.status ?? '',
      total: Number(s.totalEventCount ?? 0),
      sucesso: Number(s.successfulEventCount ?? 0),
      pendentes: Number(s.pendingEventCount ?? 0),
      ultimo,
      ultimoEm: ultimo ? deLisboa(ultimo) : null,
      dias: (s.dailySummaries ?? [])
        .filter((d) => d.uploadDate)
        .map((d) => ({
          dia: d.uploadDate!.slice(0, 10),
          hora: d.uploadDate!.slice(11, 16),
          sucesso: Number(d.successfulCount ?? 0),
          falhados: Number(d.failedCount ?? 0),
          pendentes: Number(d.pendingCount ?? 0),
        }))
        .sort((a, b) => a.dia.localeCompare(b.dia)),
      alertas: (s.alerts ?? []).map((a) => ({
        erro: Object.entries(a.error ?? {}).map(([k, v]) => k + '.' + v).join(', ') || 'desconhecido',
        pct: Number(a.errorPercentage ?? 0),
      })),
    },
  };
}

export function paraAccoes(linhas: LinhaAccao[], resumos: LinhaCarregamentos[], agora: Date): DocAccao[] {
  const porAccao = new Map<string, ResumoCarregamentos[]>();
  for (const r of resumos.map(paraResumo)) porAccao.set(r.accao, [...(porAccao.get(r.accao) ?? []), r.resumo]);
  return linhas.map((l) => {
    const a = l.conversionAction ?? {};
    const id = String(a.id ?? '');
    return {
      _id: id,
      nome: a.name ?? '',
      estado: a.status ?? '',
      tipo: a.type ?? '',
      categoria: a.category ?? '',
      origem: a.origin ?? '',
      primaria: a.primaryForGoal === true,
      incluida: a.includeInConversionsMetric === true,
      carregamentos: porAccao.get(id) ?? [],
      actualizado: agora,
    };
  });
}
