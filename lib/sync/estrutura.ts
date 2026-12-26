// As consultas GAQL do resto da conta (grupos de anúncios, palavras-chave, termos de pesquisa, horas e histórico de
// alterações) e a passagem das linhas para os documentos da yb_gads. Puro (testes em tests/unit/sync.test.ts).

import { createHash } from 'node:crypto';
import { deMicros } from '../gads/api';
import { deLisboa, diaDaSemana } from '../tempo';

const DATA = /^\d{4}-\d{2}-\d{2}$/;
function entre(de: string, ate: string): string {
  if (!DATA.test(de) || !DATA.test(ate)) throw new Error('Datas inválidas: ' + de + ' a ' + ate);
  return `segments.date BETWEEN '${de}' AND '${ate}'`;
}

type Metricas = { impressions?: string; clicks?: string; costMicros?: string; conversions?: number };
export type Numeros = { impressoes: number; cliques: number; custo: number; conversoes: number };
const numeros = (m: Metricas | undefined): Numeros => ({
  impressoes: Number(m?.impressions ?? 0),
  cliques: Number(m?.clicks ?? 0),
  custo: deMicros(m?.costMicros),
  conversoes: Number(m?.conversions ?? 0),
});
const METRICAS = 'metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions';

// ---------- Grupos de anúncios ----------

export const GAQL_GRUPOS = `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.type, ad_group.cpc_bid_micros, campaign.id FROM ad_group`;

export type DocGrupo = { _id: string; nome: string; estado: string; tipo: string; cpcMax: number; campanha: string; actualizado: Date };

type LinhaGrupo = { adGroup?: { id?: string; name?: string; status?: string; type?: string; cpcBidMicros?: string }; campaign?: { id?: string } };

export const paraGrupo = (l: LinhaGrupo, agora: Date): DocGrupo => ({
  _id: String(l.adGroup?.id ?? ''),
  nome: l.adGroup?.name ?? '',
  estado: l.adGroup?.status ?? '',
  tipo: l.adGroup?.type ?? '',
  cpcMax: deMicros(l.adGroup?.cpcBidMicros),
  campanha: String(l.campaign?.id ?? ''),
  actualizado: agora,
});

// ---------- Palavras-chave (o estado de agora e as métricas por dia) ----------

export const GAQL_PALAVRAS = `SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type,
  ad_group_criterion.status, ad_group_criterion.negative, ad_group_criterion.system_serving_status, ad_group_criterion.approval_status,
  ad_group_criterion.quality_info.quality_score, ad_group_criterion.cpc_bid_micros, ad_group_criterion.effective_cpc_bid_micros, ad_group.id, campaign.id
  FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD'`;

export type DocPalavra = {
  /** `<grupo>~<critério>`: o id do critério só é único dentro do grupo. */
  _id: string;
  texto: string;
  /** EXACT, PHRASE, BROAD */
  correspondencia: string;
  estado: string;
  negativa: boolean;
  /** ELIGIBLE, RARELY_SERVED */
  servico: string;
  aprovacao: string;
  /** O índice de qualidade (1 a 10), quando a Google o dá. */
  qualidade: number | null;
  /** O CPC máximo da própria palavra (null: usa o do grupo). Só conta com licitação manual. */
  cpc: number | null;
  cpcEfectivo: number;
  grupo: string;
  campanha: string;
  actualizado: Date;
};

type LinhaPalavra = {
  adGroupCriterion?: {
    criterionId?: string;
    keyword?: { text?: string; matchType?: string };
    status?: string;
    negative?: boolean;
    systemServingStatus?: string;
    approvalStatus?: string;
    qualityInfo?: { qualityScore?: number };
    cpcBidMicros?: string;
    effectiveCpcBidMicros?: string;
  };
  adGroup?: { id?: string };
  campaign?: { id?: string };
};

export function paraPalavra(l: LinhaPalavra, agora: Date): DocPalavra {
  const c = l.adGroupCriterion ?? {};
  const grupo = String(l.adGroup?.id ?? '');
  return {
    _id: grupo + '~' + String(c.criterionId ?? ''),
    texto: c.keyword?.text ?? '',
    correspondencia: c.keyword?.matchType ?? '',
    estado: c.status ?? '',
    negativa: c.negative === true,
    servico: c.systemServingStatus ?? '',
    aprovacao: c.approvalStatus ?? '',
    qualidade: typeof c.qualityInfo?.qualityScore === 'number' ? c.qualityInfo.qualityScore : null,
    cpc: deMicros(c.cpcBidMicros) > 0 ? deMicros(c.cpcBidMicros) : null,
    cpcEfectivo: deMicros(c.effectiveCpcBidMicros),
    grupo,
    campanha: String(l.campaign?.id ?? ''),
    actualizado: agora,
  };
}

export const gaqlDiasPalavra = (de: string, ate: string) =>
  `SELECT ad_group_criterion.criterion_id, ad_group.id, campaign.id, segments.date, ${METRICAS} FROM keyword_view WHERE ${entre(de, ate)}`;

export type DocDiaPalavra = Numeros & { _id: string; palavra: string; grupo: string; campanha: string; data: string; actualizado: Date };

type LinhaDiaPalavra = { adGroupCriterion?: { criterionId?: string }; adGroup?: { id?: string }; campaign?: { id?: string }; segments?: { date?: string }; metrics?: Metricas };

export function paraDiaPalavra(l: LinhaDiaPalavra, agora: Date): DocDiaPalavra {
  const grupo = String(l.adGroup?.id ?? '');
  const palavra = grupo + '~' + String(l.adGroupCriterion?.criterionId ?? '');
  const data = l.segments?.date ?? '';
  return { _id: palavra + ':' + data, palavra, grupo, campanha: String(l.campaign?.id ?? ''), data, ...numeros(l.metrics), actualizado: agora };
}

// ---------- Termos de pesquisa (por dia, com a palavra-chave que os activou) ----------

export const gaqlDiasTermo = (de: string, ate: string) =>
  `SELECT search_term_view.search_term, search_term_view.status, segments.keyword.info.text, segments.keyword.info.match_type,
    ad_group.id, campaign.id, segments.date, ${METRICAS} FROM search_term_view WHERE ${entre(de, ate)}`;

export type DocDiaTermo = Numeros & {
  _id: string;
  termo: string;
  /** ADDED (já é palavra-chave), EXCLUDED (já é negativa), ADDED_EXCLUDED, NONE */
  estadoTermo: string;
  /** A palavra-chave que o activou (`<grupo>~<critério>`), o texto e a correspondência dela. */
  palavra: string;
  palavraTexto: string;
  palavraCorrespondencia: string;
  grupo: string;
  campanha: string;
  data: string;
  actualizado: Date;
};

type LinhaTermo = {
  searchTermView?: { searchTerm?: string; status?: string };
  segments?: { date?: string; keyword?: { info?: { text?: string; matchType?: string }; adGroupCriterion?: string } };
  adGroup?: { id?: string };
  campaign?: { id?: string };
  metrics?: Metricas;
};

export function paraDiaTermo(l: LinhaTermo, agora: Date): DocDiaTermo {
  const termo = l.searchTermView?.searchTerm ?? '';
  const grupo = String(l.adGroup?.id ?? '');
  const data = l.segments?.date ?? '';
  const k = l.segments?.keyword;
  const palavra = k?.adGroupCriterion?.split('/').pop() ?? '';
  const chave = [termo, grupo, palavra, data].join('\u0001');
  return {
    _id: createHash('sha1').update(chave).digest('base64url'),
    termo,
    estadoTermo: l.searchTermView?.status ?? '',
    palavra,
    palavraTexto: k?.info?.text ?? '',
    palavraCorrespondencia: k?.info?.matchType ?? '',
    grupo,
    campanha: String(l.campaign?.id ?? ''),
    data,
    ...numeros(l.metrics),
    actualizado: agora,
  };
}

// ---------- Por hora do dia ----------

export const gaqlHoras = (de: string, ate: string) => `SELECT campaign.id, segments.date, segments.hour, ${METRICAS} FROM campaign WHERE ${entre(de, ate)}`;

export type DocHora = Numeros & { _id: string; campanha: string; data: string; hora: number; diaSemana: number; actualizado: Date };

type LinhaHora = { campaign?: { id?: string }; segments?: { date?: string; hour?: number }; metrics?: Metricas };

export function paraHora(l: LinhaHora, agora: Date): DocHora {
  const campanha = String(l.campaign?.id ?? '');
  const data = l.segments?.date ?? '';
  const hora = Number(l.segments?.hour ?? 0);
  return { _id: campanha + ':' + data + ':' + hora, campanha, data, hora, diaSemana: data ? diaDaSemana(data) : 0, ...numeros(l.metrics), actualizado: agora };
}

// ---------- Histórico de alterações (a Google só guarda os últimos 30 dias: a nossa BD guarda mais) ----------

export function gaqlAlteracoes(de: string, ate: string): string {
  if (!DATA.test(de) || !DATA.test(ate)) throw new Error('Datas inválidas: ' + de + ' a ' + ate);
  return `SELECT change_event.resource_name, change_event.change_date_time, change_event.change_resource_type,
    change_event.change_resource_name, change_event.client_type, change_event.user_email, change_event.resource_change_operation,
    change_event.changed_fields, change_event.old_resource, change_event.new_resource, change_event.campaign, change_event.ad_group
    FROM change_event WHERE change_event.change_date_time >= '${de}' AND change_event.change_date_time <= '${ate} 23:59:59'
    ORDER BY change_event.change_date_time DESC LIMIT 10000`;
}

export type Mudanca = { campo: string; antes: unknown; depois: unknown };

export type DocAlteracao = {
  _id: string;
  /** O instante, e a hora de Lisboa como a Google a dá. */
  em: Date;
  quando: string;
  /** CAMPAIGN, AD_GROUP, AD_GROUP_CRITERION, CAMPAIGN_BUDGET, AD_GROUP_AD… */
  tipoRecurso: string;
  recurso: string;
  /** GOOGLE_ADS_WEB_CLIENT, GOOGLE_ADS_EDITOR, GOOGLE_ADS_API, GOOGLE_ADS_RECOMMENDATIONS, GOOGLE_ADS_AUTOMATED_RULE… */
  cliente: string;
  utilizador: string;
  /** CREATE, UPDATE, REMOVE */
  operacao: string;
  mudancas: Mudanca[];
  campanha: string;
  grupo: string;
  actualizado: Date;
};

type LinhaAlteracao = {
  changeEvent?: {
    resourceName?: string;
    changeDateTime?: string;
    changeResourceType?: string;
    changeResourceName?: string;
    clientType?: string;
    userEmail?: string;
    resourceChangeOperation?: string;
    changedFields?: string;
    oldResource?: Record<string, unknown>;
    newResource?: Record<string, unknown>;
    campaign?: string;
    adGroup?: string;
  };
};

/** O valor de um caminho (`campaign_budget.amount_micros` ou `amountMicros`) dentro do recurso. */
function valorEm(o: unknown, caminho: string): unknown {
  let v: unknown = o;
  for (const p of caminho.split('.')) {
    if (v == null || typeof v !== 'object') return undefined;
    const r = v as Record<string, unknown>;
    const camel = p.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    v = p in r ? r[p] : r[camel];
  }
  return v;
}

/** O recurso de dentro do old_resource/new_resource (só um dos campos vem preenchido: campaign, adGroup, …). */
const dentro = (r: Record<string, unknown> | undefined) => (r ? Object.values(r)[0] : undefined);

export function paraAlteracao(l: LinhaAlteracao, agora: Date): DocAlteracao {
  const e = l.changeEvent ?? {};
  const antes = dentro(e.oldResource);
  const depois = dentro(e.newResource);
  const campos = (e.changedFields ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const id = (r?: string) => r?.split('/').pop() ?? '';
  return {
    _id: e.resourceName ?? '',
    em: (e.changeDateTime && deLisboa(e.changeDateTime)) || agora,
    quando: e.changeDateTime ?? '',
    tipoRecurso: e.changeResourceType ?? '',
    recurso: e.changeResourceName ?? '',
    cliente: e.clientType ?? '',
    utilizador: e.userEmail ?? '',
    operacao: e.resourceChangeOperation ?? '',
    mudancas: campos.slice(0, 40).map((campo) => ({ campo, antes: valorEm(antes, campo) ?? null, depois: valorEm(depois, campo) ?? null })),
    campanha: id(e.campaign),
    grupo: id(e.adGroup),
    actualizado: agora,
  };
}

// ---------- Anúncios (o estado de agora e as métricas por dia) ----------

export const GAQL_ANUNCIOS = `SELECT ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.responsive_search_ad.headlines,
  ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.responsive_search_ad.path1, ad_group_ad.ad.responsive_search_ad.path2,
  ad_group_ad.ad.final_urls, ad_group_ad.status, ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.review_status,
  ad_group_ad.policy_summary.policy_topic_entries, ad_group_ad.ad_strength, ad_group.id, campaign.id
  FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED'`;

/** Um título ou uma descrição de um anúncio adaptável, com o desempenho que a Google lhe dá e onde está fixado. */
export type Peca = { texto: string; desempenho: string; fixado: string };

export type DocAnuncio = {
  /** `<grupo>~<anúncio>` */
  _id: string;
  anuncio: string;
  tipo: string;
  estado: string;
  /** APPROVED, APPROVED_LIMITED, DISAPPROVED, AREA_OF_INTEREST_ONLY */
  aprovacao: string;
  revisao: string;
  /** Os temas das políticas que o limitam ou reprovam. */
  politicas: string[];
  /** POOR, AVERAGE, GOOD, EXCELLENT, PENDING */
  forca: string;
  titulos: Peca[];
  descricoes: Peca[];
  caminho: string;
  urls: string[];
  grupo: string;
  campanha: string;
  actualizado: Date;
};

type LinhaPeca = { text?: string; assetPerformanceLabel?: string; pinnedField?: string };
type LinhaAnuncio = {
  adGroupAd?: {
    status?: string;
    adStrength?: string;
    policySummary?: { approvalStatus?: string; reviewStatus?: string; policyTopicEntries?: { topic?: string }[] };
    ad?: {
      id?: string;
      type?: string;
      finalUrls?: string[];
      responsiveSearchAd?: { headlines?: LinhaPeca[]; descriptions?: LinhaPeca[]; path1?: string; path2?: string };
    };
  };
  adGroup?: { id?: string };
  campaign?: { id?: string };
};

const pecas = (xs: LinhaPeca[] | undefined): Peca[] =>
  (xs ?? []).map((p) => ({ texto: p.text ?? '', desempenho: p.assetPerformanceLabel ?? '', fixado: p.pinnedField ?? '' }));

export function paraAnuncio(l: LinhaAnuncio, agora: Date): DocAnuncio {
  const a = l.adGroupAd ?? {};
  const ad = a.ad ?? {};
  const grupo = String(l.adGroup?.id ?? '');
  const rsa = ad.responsiveSearchAd ?? {};
  return {
    _id: grupo + '~' + String(ad.id ?? ''),
    anuncio: String(ad.id ?? ''),
    tipo: ad.type ?? '',
    estado: a.status ?? '',
    aprovacao: a.policySummary?.approvalStatus ?? '',
    revisao: a.policySummary?.reviewStatus ?? '',
    politicas: (a.policySummary?.policyTopicEntries ?? []).map((p) => p.topic ?? '').filter(Boolean),
    forca: a.adStrength ?? '',
    titulos: pecas(rsa.headlines),
    descricoes: pecas(rsa.descriptions),
    caminho: [rsa.path1, rsa.path2].filter(Boolean).join('/'),
    urls: ad.finalUrls ?? [],
    grupo,
    campanha: String(l.campaign?.id ?? ''),
    actualizado: agora,
  };
}

export const gaqlDiasAnuncio = (de: string, ate: string) =>
  `SELECT ad_group_ad.ad.id, ad_group.id, campaign.id, segments.date, ${METRICAS} FROM ad_group_ad WHERE ${entre(de, ate)}`;

export type DocDiaAnuncio = Numeros & { _id: string; anuncio: string; grupo: string; campanha: string; data: string; actualizado: Date };

type LinhaDiaAnuncio = { adGroupAd?: { ad?: { id?: string } }; adGroup?: { id?: string }; campaign?: { id?: string }; segments?: { date?: string }; metrics?: Metricas };

export function paraDiaAnuncio(l: LinhaDiaAnuncio, agora: Date): DocDiaAnuncio {
  const grupo = String(l.adGroup?.id ?? '');
  const anuncio = grupo + '~' + String(l.adGroupAd?.ad?.id ?? '');
  const data = l.segments?.date ?? '';
  return { _id: anuncio + ':' + data, anuncio, grupo, campanha: String(l.campaign?.id ?? ''), data, ...numeros(l.metrics), actualizado: agora };
}
