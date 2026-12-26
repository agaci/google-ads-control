// As alterações que a app sabe fazer (fases 2 e 4) e o plano de cada uma: o que muda (antes e depois), as operações a mandar
// à Google, os avisos e os travões. Puro: sem BD nem rede (testes em tests/unit/escrita.test.ts). O que fala com a
// Google (ler o estado de agora, pré-visualizar, aplicar) está em executar.ts.
//
// Fica de fora, de propósito: a estratégia e os alvos de licitação (CLAUDE.md: não mexer na licitação nem no CPA alvo
// sem conversões a entrar), criar campanhas e editar os textos de um anúncio que já existe (cria-se um novo e pausa-se o
// antigo). O CPC de cada palavra só se muda com licitação manual
// (com a automática, a Google ignora-o).

import { recurso, type ServicoEscrita } from '../gads/api';
import type { Travoes } from './travoes';
import { DIAS, NOME_DIA, NOME_PRESENCA, eSempre, nomeZona, textoDia, type Dia, type Intervalo } from '../sync/criterios';

export { TRAVOES, type Travoes } from './travoes';

export type TipoEstado = 'campanha' | 'grupo' | 'palavra' | 'anuncio';
export type Correspondencia = 'EXACT' | 'PHRASE' | 'BROAD';

export type Pedido =
  | { accao: 'estado'; tipo: TipoEstado; id: string; estado: 'ENABLED' | 'PAUSED' }
  | { accao: 'orcamento'; campanha: string; euros: number }
  | { accao: 'negativa'; texto: string; correspondencia: Correspondencia; nivel: 'campanha' | 'grupo'; campanha: string; grupo?: string }
  | { accao: 'palavra'; texto: string; correspondencia: Correspondencia; grupo: string; campanha: string }
  // Fase 4: as palavras-chave. O CPC a null volta ao do grupo.
  | { accao: 'cpc'; id: string; euros: number | null }
  | { accao: 'correspondencia'; id: string; correspondencia: Correspondencia }
  | { accao: 'remover'; tipo: TipoRemover; id: string }
  // Fase 4: as campanhas. O horário substitui o de agora; sempre = sem horário (a toda a hora). As zonas são a lista
  // completa (as que se mostram e as excluídas): o plano faz a diferença.
  | { accao: 'horario'; campanha: string; sempre: boolean; intervalos: Intervalo[] }
  | { accao: 'zonas'; campanha: string; incluir: string[]; excluir: string[] }
  | { accao: 'presenca'; campanha: string; presenca: Presenca }
  // Fase 4: um anúncio adaptável de pesquisa novo (activo; a Google revê-o antes de aparecer). Os caminhos podem ir vazios.
  | { accao: 'anuncio'; grupo: string; campanha: string; titulos: string[]; descricoes: string[]; url: string; caminho1: string; caminho2: string };

export type TipoRemover = 'palavra' | 'grupo' | 'campanha';
export type Presenca = 'PRESENCE' | 'PRESENCE_OR_INTEREST';


const ID = /^\d{1,20}$/;
const ID_DUPLO = /^\d{1,20}~\d{1,20}$/;
const CORRESPONDENCIAS: Correspondencia[] = ['EXACT', 'PHRASE', 'BROAD'];

/** Uma palavra-chave como a Google a aceita: até 80 caracteres e 10 palavras, sem símbolos de controlo. */
export function textoDePalavra(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!t || t.length > 80 || t.split(' ').length > 10 || /[!@%^()={};~`<>?\\|]/.test(t)) return null;
  return t;
}

/** Os limites da Google para um anúncio adaptável de pesquisa. */
export const LIMITES_ANUNCIO = { titulos: [3, 15], descricoes: [2, 4], titulo: 30, descricao: 90, caminho: 15 } as const;

const EMOJI = /\p{Extended_Pictographic}/u;

/** Os textos de um anúncio: aparados, sem repetidos (sem contar maiúsculas), dentro dos limites. Devolve o motivo, se não. */
function lerTextos(v: unknown, [min, max]: readonly [number, number], tamanho: number, nome: string, semExclamacao: boolean): string[] | string {
  if (!Array.isArray(v)) return 'Faltam os ' + nome + '.';
  const xs = v.map((x) => (typeof x === 'string' ? x.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '')).filter(Boolean);
  if (xs.length < min || xs.length > max) return 'São precisos ' + min + ' a ' + max + ' ' + nome + ' (há ' + xs.length + ').';
  const longo = xs.find((x) => [...x].length > tamanho);
  if (longo) return 'Passa dos ' + tamanho + ' caracteres: «' + longo + '» (' + [...longo].length + ').';
  if (xs.some((x) => EMOJI.test(x))) return 'Os anúncios não aceitam emojis.';
  if (semExclamacao && xs.some((x) => x.includes('!'))) return 'A Google não aceita pontos de exclamação nos títulos.';
  const vistos = new Set<string>();
  for (const x of xs) {
    if (vistos.has(x.toLowerCase())) return 'Há ' + nome + ' repetidos: «' + x + '».';
    vistos.add(x.toLowerCase());
  }
  return xs;
}

/** O pedido do browser, validado. Devolve o pedido ou o motivo da recusa (em texto para o ecrã). */
export function lerPedido(v: unknown): Pedido | string {
  const o = (v ?? {}) as Record<string, unknown>;
  switch (o.accao) {
    case 'estado': {
      const tipo = o.tipo as TipoEstado;
      if (!['campanha', 'grupo', 'palavra', 'anuncio'].includes(tipo)) return 'Tipo inválido.';
      const id = String(o.id ?? '');
      if (!(tipo === 'campanha' || tipo === 'grupo' ? ID : ID_DUPLO).test(id)) return 'Identificador inválido.';
      if (o.estado !== 'ENABLED' && o.estado !== 'PAUSED') return 'Estado inválido.';
      return { accao: 'estado', tipo, id, estado: o.estado };
    }
    case 'orcamento': {
      const campanha = String(o.campanha ?? '');
      if (!ID.test(campanha)) return 'Campanha inválida.';
      const euros = Math.round(Number(String(o.euros ?? '').replace(',', '.')) * 100) / 100;
      if (!Number.isFinite(euros) || euros < 1 || euros > 10_000) return 'O orçamento tem de ser um valor entre 1 € e 10 000 € por dia.';
      return { accao: 'orcamento', campanha, euros };
    }
    case 'negativa':
    case 'palavra': {
      const texto = textoDePalavra(o.texto);
      if (!texto) return 'Texto inválido: até 80 caracteres e 10 palavras, sem símbolos especiais.';
      const correspondencia = o.correspondencia as Correspondencia;
      if (!CORRESPONDENCIAS.includes(correspondencia)) return 'Correspondência inválida.';
      const campanha = String(o.campanha ?? '');
      if (!ID.test(campanha)) return 'Campanha inválida.';
      if (o.accao === 'palavra') {
        const grupo = String(o.grupo ?? '');
        if (!ID.test(grupo)) return 'Grupo de anúncios inválido.';
        return { accao: 'palavra', texto, correspondencia, grupo, campanha };
      }
      const nivel = o.nivel === 'grupo' ? 'grupo' : 'campanha';
      const grupo = o.grupo == null || o.grupo === '' ? undefined : String(o.grupo);
      if (nivel === 'grupo' && (!grupo || !ID.test(grupo))) return 'Grupo de anúncios inválido.';
      return { accao: 'negativa', texto, correspondencia, nivel, campanha, ...(nivel === 'grupo' ? { grupo } : {}) };
    }
    case 'cpc': {
      const id = String(o.id ?? '');
      if (!ID_DUPLO.test(id)) return 'Identificador inválido.';
      const bruto = String(o.euros ?? '').trim();
      if (bruto === '') return { accao: 'cpc', id, euros: null };
      const euros = Math.round(Number(bruto.replace(',', '.')) * 100) / 100;
      if (!Number.isFinite(euros) || euros < 0.01 || euros > 1_000) return 'O CPC máximo tem de ser um valor entre 0,01 € e 1 000 €, ou vazio para usar o do grupo.';
      return { accao: 'cpc', id, euros };
    }
    case 'correspondencia': {
      const id = String(o.id ?? '');
      if (!ID_DUPLO.test(id)) return 'Identificador inválido.';
      const correspondencia = o.correspondencia as Correspondencia;
      if (!CORRESPONDENCIAS.includes(correspondencia)) return 'Correspondência inválida.';
      return { accao: 'correspondencia', id, correspondencia };
    }
    case 'remover': {
      const tipo = o.tipo as TipoRemover;
      if (!['palavra', 'grupo', 'campanha'].includes(tipo)) return 'Tipo inválido.';
      const id = String(o.id ?? '');
      if (!(tipo === 'palavra' ? ID_DUPLO : ID).test(id)) return 'Identificador inválido.';
      return { accao: 'remover', tipo, id };
    }
    case 'horario': {
      const campanha = String(o.campanha ?? '');
      if (!ID.test(campanha)) return 'Campanha inválida.';
      if (o.sempre === true) return { accao: 'horario', campanha, sempre: true, intervalos: [] };
      if (!Array.isArray(o.intervalos) || o.intervalos.length > 42) return 'Horário inválido.';
      const intervalos: Intervalo[] = [];
      for (const x of o.intervalos as Record<string, unknown>[]) {
        const dia = x?.dia as Dia;
        const de = Number(x?.de);
        const ate = Number(x?.ate);
        if (!DIAS.includes(dia) || !Number.isInteger(de) || !Number.isInteger(ate) || de < 0 || ate > 24 || de >= ate) return 'Horário inválido: cada dia precisa de uma hora de início antes da de fim.';
        if (intervalos.some((i) => i.dia === dia && de < i.ate && i.de < ate)) return 'Horário inválido: há intervalos que se sobrepõem em ' + NOME_DIA[dia] + '.';
        intervalos.push({ dia, de, ate });
      }
      return { accao: 'horario', campanha, sempre: false, intervalos: ordenarIntervalos(intervalos) };
    }
    case 'zonas': {
      const campanha = String(o.campanha ?? '');
      if (!ID.test(campanha)) return 'Campanha inválida.';
      const lista = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String))] : null);
      const incluir = lista(o.incluir);
      const excluir = lista(o.excluir);
      if (!incluir || !excluir || incluir.length > 500 || excluir.length > 500 || ![...incluir, ...excluir].every((g) => ID.test(g))) return 'Zonas inválidas.';
      if (incluir.some((g) => excluir.includes(g))) return 'Uma zona não pode estar nas incluídas e nas excluídas.';
      return { accao: 'zonas', campanha, incluir: incluir.sort(), excluir: excluir.sort() };
    }
    case 'presenca': {
      const campanha = String(o.campanha ?? '');
      if (!ID.test(campanha)) return 'Campanha inválida.';
      if (o.presenca !== 'PRESENCE' && o.presenca !== 'PRESENCE_OR_INTEREST') return 'Opção inválida.';
      return { accao: 'presenca', campanha, presenca: o.presenca };
    }
    case 'anuncio': {
      const grupo = String(o.grupo ?? '');
      const campanha = String(o.campanha ?? '');
      if (!ID.test(grupo) || !ID.test(campanha)) return 'Grupo de anúncios inválido.';
      const titulos = lerTextos(o.titulos, LIMITES_ANUNCIO.titulos, LIMITES_ANUNCIO.titulo, 'títulos', true);
      if (typeof titulos === 'string') return titulos;
      const descricoes = lerTextos(o.descricoes, LIMITES_ANUNCIO.descricoes, LIMITES_ANUNCIO.descricao, 'descrições', false);
      if (typeof descricoes === 'string') return descricoes;
      const url = String(o.url ?? '').trim();
      let u: URL | null = null;
      try {
        u = new URL(url);
      } catch {
        u = null;
      }
      if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:') || url.length > 2048) return 'O endereço final tem de ser um URL completo (https://…).';
      const caminho = (v: unknown) => String(v ?? '').trim().replace(/^\/+|\/+$/g, '');
      const caminho1 = caminho(o.caminho1);
      const caminho2 = caminho(o.caminho2);
      for (const c of [caminho1, caminho2]) {
        if ([...c].length > LIMITES_ANUNCIO.caminho || /[\s/]/.test(c) || EMOJI.test(c)) return 'Cada caminho do endereço tem até 15 caracteres, sem espaços nem barras.';
      }
      if (caminho2 && !caminho1) return 'O segundo caminho precisa do primeiro.';
      return { accao: 'anuncio', grupo, campanha, titulos, descricoes, url: u.href, caminho1, caminho2 };
    }
    default:
      return 'Alteração desconhecida.';
  }
}

/** Os intervalos por dia da semana e por hora (para comparar horários). */
export function ordenarIntervalos(v: Intervalo[]): Intervalo[] {
  return [...v].sort((a, b) => DIAS.indexOf(a.dia) - DIAS.indexOf(b.dia) || a.de - b.de);
}

// ---------- O que se lê da Google antes (e outra vez antes de aplicar, para ver se nada mudou entretanto) ----------

export type Vivo =
  | { accao: 'estado'; existe: boolean; estado: string; nome: string }
  | { accao: 'orcamento'; existe: boolean; orcamento: string; euros: number; partilhado: boolean; campanhas: number; nome: string }
  | { accao: 'negativa' | 'palavra'; existentes: { texto: string; correspondencia: string; negativa: boolean }[] }
  | {
      accao: 'cpc' | 'correspondencia' | 'remover';
      existe: boolean;
      estado: string;
      texto: string;
      correspondencia: string;
      /** O CPC máximo da própria palavra (null: usa o do grupo) e o que conta de facto. */
      cpc: number | null;
      cpcEfectivo: number;
      licitacao: string;
      /** As outras palavras do grupo (só na correspondência, para não duplicar). */
      existentes: { texto: string; correspondencia: string; negativa: boolean }[];
    }
  | { accao: 'horario'; nome: string; intervalos: (Intervalo & { criterio: string; ajuste: number; minutos: boolean })[] }
  | { accao: 'zonas'; nome: string; zonas: { criterio: string; geo: string; negativa: boolean }[] }
  | { accao: 'presenca'; existe: boolean; nome: string; presenca: string }
  | { accao: 'anuncio'; nome: string; estadoGrupo: string; anuncios: { id: string; estado: string; tipo: string; urls: string[]; titulos: string[] }[] };

/** O que tem de estar igual entre a pré-visualização e o aplicar. */
export function chaveDoVivo(v: Vivo): string {
  return JSON.stringify(v);
}

/** A consulta GAQL que lê o estado de agora do que se vai mudar (1 operação). */
export function gaqlDoVivo(p: Pedido): string {
  switch (p.accao) {
    case 'estado': {
      if (p.tipo === 'campanha') return `SELECT campaign.name, campaign.status FROM campaign WHERE campaign.id = ${p.id}`;
      if (p.tipo === 'grupo') return `SELECT ad_group.name, ad_group.status FROM ad_group WHERE ad_group.id = ${p.id}`;
      const [g, c] = p.id.split('~');
      if (p.tipo === 'palavra')
        return `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status FROM ad_group_criterion WHERE ad_group.id = ${g} AND ad_group_criterion.criterion_id = ${c}`;
      return `SELECT ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines FROM ad_group_ad WHERE ad_group.id = ${g} AND ad_group_ad.ad.id = ${c}`;
    }
    case 'orcamento':
      return `SELECT campaign.name, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.reference_count FROM campaign WHERE campaign.id = ${p.campanha}`;
    case 'negativa':
      return p.nivel === 'campanha'
        ? `SELECT campaign_criterion.keyword.text, campaign_criterion.keyword.match_type, campaign_criterion.negative FROM campaign_criterion WHERE campaign.id = ${p.campanha} AND campaign_criterion.type = 'KEYWORD'`
        : `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.negative FROM ad_group_criterion WHERE ad_group.id = ${p.grupo} AND ad_group_criterion.type = 'KEYWORD'`;
    case 'palavra':
      return `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.negative FROM ad_group_criterion WHERE ad_group.id = ${p.grupo} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED'`;
    case 'horario':
      return `SELECT campaign.name, campaign_criterion.criterion_id, campaign_criterion.bid_modifier, campaign_criterion.ad_schedule.day_of_week, campaign_criterion.ad_schedule.start_hour, campaign_criterion.ad_schedule.start_minute, campaign_criterion.ad_schedule.end_hour, campaign_criterion.ad_schedule.end_minute FROM campaign_criterion WHERE campaign.id = ${p.campanha} AND campaign_criterion.type = 'AD_SCHEDULE'`;
    case 'zonas':
      return `SELECT campaign.name, campaign_criterion.criterion_id, campaign_criterion.negative, campaign_criterion.location.geo_target_constant FROM campaign_criterion WHERE campaign.id = ${p.campanha} AND campaign_criterion.type = 'LOCATION'`;
    case 'presenca':
      return `SELECT campaign.name, campaign.geo_target_type_setting.positive_geo_target_type FROM campaign WHERE campaign.id = ${p.campanha}`;
    case 'anuncio':
      return `SELECT ad_group.name, ad_group.status, ad_group_ad.ad.id, ad_group_ad.status, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines FROM ad_group_ad WHERE ad_group.id = ${p.grupo} AND ad_group_ad.status != 'REMOVED'`;
    case 'remover':
      if (p.tipo === 'campanha') return `SELECT campaign.name, campaign.status FROM campaign WHERE campaign.id = ${p.id}`;
      if (p.tipo === 'grupo') return `SELECT ad_group.name, ad_group.status FROM ad_group WHERE ad_group.id = ${p.id}`;
    // falls through: a palavra lê-se como no CPC.
    case 'cpc':
    case 'correspondencia': {
      // O grupo inteiro (para a correspondência não duplicar); a palavra é a do critério.
      const [g] = p.id.split('~');
      return `SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.negative, ad_group_criterion.status, ad_group_criterion.cpc_bid_micros, ad_group_criterion.effective_cpc_bid_micros, campaign.bidding_strategy_type FROM ad_group_criterion WHERE ad_group.id = ${g} AND ad_group_criterion.type = 'KEYWORD'`;
    }
  }
}

type Linha = {
  campaign?: { name?: string; status?: string; campaignBudget?: string; biddingStrategyType?: string; geoTargetTypeSetting?: { positiveGeoTargetType?: string } };
  campaignCriterion?: {
    criterionId?: string;
    negative?: boolean;
    bidModifier?: number;
    keyword?: { text?: string; matchType?: string };
    location?: { geoTargetConstant?: string };
    adSchedule?: { dayOfWeek?: string; startHour?: number; startMinute?: string; endHour?: number; endMinute?: string };
  };
  campaignBudget?: { amountMicros?: string; explicitlyShared?: boolean; referenceCount?: string };
  adGroup?: { name?: string; status?: string };
  adGroupCriterion?: {
    criterionId?: string;
    status?: string;
    negative?: boolean;
    keyword?: { text?: string; matchType?: string };
    cpcBidMicros?: string;
    effectiveCpcBidMicros?: string;
  };
  adGroupAd?: { status?: string; ad?: { id?: string; type?: string; finalUrls?: string[]; responsiveSearchAd?: { headlines?: { text?: string }[] } } };
};

/** As linhas da consulta para o Vivo. */
export function lerVivo(p: Pedido, linhas: Linha[]): Vivo {
  const l = linhas[0];
  switch (p.accao) {
    case 'estado': {
      if (!l) return { accao: 'estado', existe: false, estado: '', nome: '' };
      if (p.tipo === 'campanha') return { accao: 'estado', existe: true, estado: l.campaign?.status ?? '', nome: l.campaign?.name ?? '' };
      if (p.tipo === 'grupo') return { accao: 'estado', existe: true, estado: l.adGroup?.status ?? '', nome: l.adGroup?.name ?? '' };
      if (p.tipo === 'palavra') return { accao: 'estado', existe: true, estado: l.adGroupCriterion?.status ?? '', nome: l.adGroupCriterion?.keyword?.text ?? '' };
      return { accao: 'estado', existe: true, estado: l.adGroupAd?.status ?? '', nome: l.adGroupAd?.ad?.responsiveSearchAd?.headlines?.[0]?.text ?? '' };
    }
    case 'orcamento':
      return {
        accao: 'orcamento',
        existe: !!l,
        orcamento: l?.campaign?.campaignBudget ?? '',
        euros: Number(l?.campaignBudget?.amountMicros ?? 0) / 1_000_000,
        partilhado: l?.campaignBudget?.explicitlyShared === true,
        campanhas: Number(l?.campaignBudget?.referenceCount ?? 1),
        nome: l?.campaign?.name ?? '',
      };
    case 'negativa':
    case 'palavra':
      return {
        accao: p.accao,
        existentes: linhas
          .map((x) => x.campaignCriterion ?? x.adGroupCriterion)
          .filter((x): x is NonNullable<typeof x> => !!x?.keyword?.text)
          .map((x) => ({ texto: x.keyword!.text!.toLowerCase(), correspondencia: x.keyword!.matchType ?? '', negativa: x.negative === true })),
      };
    case 'horario':
      return {
        accao: 'horario',
        nome: l?.campaign?.name ?? '',
        intervalos: ordenarIntervalos(
          linhas
            .filter((x) => x.campaignCriterion?.adSchedule && DIAS.includes(x.campaignCriterion.adSchedule.dayOfWeek as Dia))
            .map((x) => {
              const s = x.campaignCriterion!.adSchedule!;
              return {
                dia: s.dayOfWeek as Dia,
                de: s.startHour ?? 0,
                ate: s.endHour ?? 24,
                criterio: String(x.campaignCriterion!.criterionId ?? ''),
                ajuste: x.campaignCriterion!.bidModifier ?? 1,
                minutos: s.startMinute !== 'ZERO' || s.endMinute !== 'ZERO',
              };
            }),
        ) as (Intervalo & { criterio: string; ajuste: number; minutos: boolean })[],
      };
    case 'zonas':
      return {
        accao: 'zonas',
        nome: l?.campaign?.name ?? '',
        zonas: linhas
          .map((x) => ({ criterio: String(x.campaignCriterion?.criterionId ?? ''), geo: (x.campaignCriterion?.location?.geoTargetConstant ?? '').split('/')[1] ?? '', negativa: x.campaignCriterion?.negative === true }))
          .filter((z) => z.criterio && z.geo)
          .sort((a, b) => a.geo.localeCompare(b.geo)),
      };
    case 'presenca':
      return { accao: 'presenca', existe: !!l, nome: l?.campaign?.name ?? '', presenca: l?.campaign?.geoTargetTypeSetting?.positiveGeoTargetType ?? '' };
    case 'anuncio':
      return {
        accao: 'anuncio',
        nome: l?.adGroup?.name ?? '',
        estadoGrupo: l?.adGroup?.status ?? '',
        anuncios: linhas
          .filter((x) => x.adGroupAd?.ad?.id)
          .map((x) => ({
            id: String(x.adGroupAd!.ad!.id),
            estado: x.adGroupAd!.status ?? '',
            tipo: x.adGroupAd!.ad!.type ?? '',
            urls: x.adGroupAd!.ad!.finalUrls ?? [],
            titulos: (x.adGroupAd!.ad!.responsiveSearchAd?.headlines ?? []).map((h) => h.text ?? ''),
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      };
    case 'remover':
      if (p.tipo !== 'palavra') {
        const doc = p.tipo === 'campanha' ? l?.campaign : l?.adGroup;
        return { accao: 'remover', existe: !!doc, estado: doc?.status ?? '', texto: doc?.name ?? '', correspondencia: '', cpc: null, cpcEfectivo: 0, licitacao: '', existentes: [] };
      }
    // falls through
    case 'cpc':
    case 'correspondencia': {
      const criterio = p.id.split('~')[1];
      const a = linhas.find((x) => x.adGroupCriterion?.criterionId === criterio);
      const c = a?.adGroupCriterion;
      const cpc = Number(c?.cpcBidMicros ?? 0) / 1_000_000;
      return {
        accao: p.accao,
        existe: !!c,
        estado: c?.status ?? '',
        texto: (c?.keyword?.text ?? '').toLowerCase(),
        correspondencia: c?.keyword?.matchType ?? '',
        cpc: cpc > 0 ? cpc : null,
        cpcEfectivo: Number(c?.effectiveCpcBidMicros ?? 0) / 1_000_000,
        licitacao: a?.campaign?.biddingStrategyType ?? '',
        // Só a correspondência precisa das outras; nas outras alterações, ficam fora da chave (não as estragam).
        existentes:
          p.accao === 'correspondencia'
            ? linhas
                .map((x) => x.adGroupCriterion)
                .filter((x): x is NonNullable<typeof x> => !!x?.keyword?.text && x.criterionId !== criterio && x.status !== 'REMOVED')
                .map((x) => ({ texto: x.keyword!.text!.toLowerCase(), correspondencia: x.keyword!.matchType ?? '', negativa: x.negative === true }))
            : [],
      };
    }
  }
}

// ---------- O plano ----------

export type LinhaPlano = { campo: string; antes: string; depois: string };
export type Plano = {
  titulo: string;
  linhas: LinhaPlano[];
  servico: ServicoEscrita;
  operacoes: unknown[];
  avisos: string[];
  /** Se não estiver vazio, não se pode aplicar. */
  bloqueios: string[];
  /** Uma segunda confirmação, com este texto (ex.: uma subida grande de orçamento). */
  confirmarTambem: string | null;
};

export type Contexto = {
  travoes: Travoes;
  /** Os nomes da nossa BD (o vivo só traz o do que se muda). */
  nomeCampanha?: string;
  nomeGrupo?: string;
  /** Alertas críticos das conversões abertos: com eles, a licitação gasta às cegas. */
  alertasCriticos: string[];
  /** Os nomes das zonas (da colecção geo), para o plano das zonas. */
  nomesGeo?: Map<string, { nome: string; tipo: string }>;
};

const NOME_ESTADO: Record<string, string> = { ENABLED: 'Activa', PAUSED: 'Em pausa', REMOVED: 'Removida' };
const NOME_TIPO: Record<TipoEstado, string> = { campanha: 'Campanha', grupo: 'Grupo de anúncios', palavra: 'Palavra-chave', anuncio: 'Anúncio' };
const SERVICO: Record<TipoEstado, ServicoEscrita> = { campanha: 'campaigns', grupo: 'adGroups', palavra: 'adGroupCriteria', anuncio: 'adGroupAds' };
const COLECAO: Record<TipoEstado, string> = { campanha: 'campaigns', grupo: 'adGroups', palavra: 'adGroupCriteria', anuncio: 'adGroupAds' };
const NOME_CORRESP: Record<Correspondencia, string> = { EXACT: 'exacta', PHRASE: 'frase', BROAD: 'ampla' };
const comCorresp = (t: string, c: string) => (c === 'EXACT' ? '[' + t + ']' : c === 'PHRASE' ? '"' + t + '"' : t);
const eur = (v: number) => v.toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' });

function avisoConversoes(ctx: Contexto): string[] {
  return ctx.alertasCriticos.length
    ? ['Há alertas críticos das conversões abertos (' + ctx.alertasCriticos.join('; ') + '). Com as conversões a falhar, a licitação gasta sem saber o que resulta.']
    : [];
}

export function planear(p: Pedido, v: Vivo, ctx: Contexto): Plano {
  const avisos: string[] = [];
  const bloqueios: string[] = [];
  let confirmarTambem: string | null = null;

  if (p.accao === 'estado' && v.accao === 'estado') {
    const nome = v.nome || p.id;
    if (!v.existe) bloqueios.push('Não existe na conta (pode ter sido removido).');
    else if (v.estado === 'REMOVED') bloqueios.push('Está removido: não se pode activar nem pausar.');
    else if (v.estado === p.estado) bloqueios.push('Já está ' + (NOME_ESTADO[p.estado] ?? p.estado).toLowerCase() + '.');
    if (p.estado === 'ENABLED' && p.tipo === 'campanha') avisos.push(...avisoConversoes(ctx));
    if (p.estado === 'PAUSED' && p.tipo === 'campanha') avisos.push('Com a campanha em pausa, não há anúncios nem custo, e a licitação perde o ritmo; ao voltar, pode levar uns dias a estabilizar.');
    return {
      titulo: (p.estado === 'PAUSED' ? 'Pausar ' : 'Activar ') + NOME_TIPO[p.tipo].toLowerCase() + ' «' + nome + '»',
      linhas: [{ campo: 'Estado', antes: NOME_ESTADO[v.estado] ?? (v.estado || '—'), depois: NOME_ESTADO[p.estado] }],
      servico: SERVICO[p.tipo],
      operacoes: [{ update: { resourceName: recurso(COLECAO[p.tipo], p.id), status: p.estado }, updateMask: 'status' }],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if (p.accao === 'orcamento' && v.accao === 'orcamento') {
    if (!v.existe || !v.orcamento) bloqueios.push('A campanha não existe, ou não tem orçamento próprio.');
    if (p.euros > ctx.travoes.orcamentoMax) bloqueios.push('Acima do máximo que a app aceita (' + eur(ctx.travoes.orcamentoMax) + ' por dia; muda-se nas Definições).');
    if (v.existe && Math.abs(p.euros - v.euros) < 0.005) bloqueios.push('O orçamento já é esse.');
    if (v.partilhado) avisos.push('Este orçamento é partilhado por ' + v.campanhas + ' campanhas: muda para todas.');
    const subida = v.euros > 0 ? ((p.euros - v.euros) / v.euros) * 100 : 0;
    if (subida > ctx.travoes.subidaPct) confirmarTambem = 'Confirmo a subida de ' + Math.round(subida) + ' % (de ' + eur(v.euros) + ' para ' + eur(p.euros) + ' por dia).';
    if (p.euros > v.euros) avisos.push(...avisoConversoes(ctx));
    avisos.push('A Google pode gastar até ao dobro do orçamento num dia, mas não mais do que 30,4 vezes o orçamento num mês.');
    return {
      titulo: 'Mudar o orçamento diário de «' + (v.nome || ctx.nomeCampanha || p.campanha) + '»',
      linhas: [{ campo: 'Orçamento por dia', antes: eur(v.euros), depois: eur(p.euros) }],
      servico: 'campaignBudgets',
      operacoes: [{ update: { resourceName: v.orcamento, amountMicros: String(Math.round(p.euros * 100) * 10_000) }, updateMask: 'amountMicros' }],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if ((p.accao === 'negativa' || p.accao === 'palavra') && (v.accao === 'negativa' || v.accao === 'palavra')) {
    const negativa = p.accao === 'negativa';
    const igual = v.existentes.find((x) => x.texto === p.texto && x.correspondencia === p.correspondencia && x.negativa === negativa);
    if (igual) bloqueios.push('Já existe: ' + comCorresp(p.texto, p.correspondencia) + (negativa ? ' como negativa.' : ' como palavra-chave.'));
    const onde = p.accao === 'negativa' && p.nivel === 'campanha' ? 'na campanha «' + (ctx.nomeCampanha ?? p.campanha) + '»' : 'no grupo «' + (ctx.nomeGrupo ?? (p.accao === 'palavra' ? p.grupo : p.grupo ?? '')) + '»';
    if (negativa && p.correspondencia === 'BROAD')
      avisos.push('Uma negativa ampla bloqueia todas as pesquisas que tenham estas palavras, por qualquer ordem. Na dúvida, use frase ou exacta.');
    if (negativa) {
      const tapa = v.existentes.filter((x) => !x.negativa && x.texto.includes(p.texto));
      if (tapa.length) avisos.push('Pode tapar palavras-chave que já existem aqui: ' + tapa.slice(0, 3).map((x) => comCorresp(x.texto, x.correspondencia)).join(', ') + '.');
    }
    if (!negativa && p.correspondencia === 'BROAD') avisos.push('Em correspondência ampla, a Google mostra o anúncio também em pesquisas parecidas. Veja os termos nos dias a seguir.');
    const criterio = { keyword: { text: p.texto, matchType: p.correspondencia }, negative: negativa };
    const op =
      p.accao === 'negativa' && p.nivel === 'campanha'
        ? { create: { campaign: recurso('campaigns', p.campanha), ...criterio } }
        : { create: { adGroup: recurso('adGroups', p.accao === 'palavra' ? p.grupo : p.grupo!), ...criterio, ...(negativa ? {} : { status: 'ENABLED' }) } };
    return {
      titulo: (negativa ? 'Juntar a negativa ' : 'Juntar a palavra-chave ') + comCorresp(p.texto, p.correspondencia) + ' ' + onde,
      linhas: [
        { campo: negativa ? 'Palavra negativa' : 'Palavra-chave', antes: '—', depois: comCorresp(p.texto, p.correspondencia) },
        { campo: 'Correspondência', antes: '—', depois: NOME_CORRESP[p.correspondencia] },
      ],
      servico: p.accao === 'negativa' && p.nivel === 'campanha' ? 'campaignCriteria' : 'adGroupCriteria',
      operacoes: [op],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if (p.accao === 'remover' && p.tipo !== 'palavra' && v.accao === 'remover') {
    const nome = NOME_TIPO[p.tipo].toLowerCase() + ' «' + (v.texto || p.id) + '»';
    if (!v.existe) bloqueios.push('Não existe na conta.');
    else if (v.estado === 'REMOVED') bloqueios.push('Já está removido.');
    avisos.push(
      (p.tipo === 'campanha' ? 'Remover a campanha pára os anúncios, os grupos e as palavras dela para sempre: não se activa de novo.' : 'Remover o grupo pára os anúncios e as palavras dele para sempre: não se activa de novo.') +
        ' As métricas de antes ficam. Para só parar de gastar, pausar chega e desfaz-se com um clique.',
    );
    return {
      titulo: 'Remover ' + nome,
      linhas: [{ campo: 'Estado', antes: NOME_ESTADO[v.estado] ?? (v.estado || '—'), depois: 'Removida' }],
      servico: SERVICO[p.tipo],
      operacoes: [{ remove: recurso(COLECAO[p.tipo], p.id) }],
      avisos,
      bloqueios,
      confirmarTambem: 'Confirmo que quero remover ' + nome + ', sabendo que não se desfaz.',
    };
  }

  if (p.accao === 'horario' && v.accao === 'horario') {
    const nome = v.nome || ctx.nomeCampanha || p.campanha;
    const novo = p.sempre || eSempre(p.intervalos) ? [] : p.intervalos;
    if (!p.sempre && !p.intervalos.length) bloqueios.push('Sem nenhum dia, a campanha não se mostra: para isso, pause-a.');
    const chave = (i: Intervalo) => i.dia + ' ' + i.de + ' ' + i.ate;
    const agora = v.intervalos.filter((i) => !i.minutos);
    const ficam = new Set(novo.map(chave));
    // Os de agora que não ficam saem (também os de minutos quebrados, que a app não sabe manter); os novos entram.
    const tirar = v.intervalos.filter((i) => i.minutos || !ficam.has(chave(i)));
    const existentes = new Set(agora.map(chave));
    const juntar = novo.filter((i) => !existentes.has(chave(i)));
    if (!tirar.length && !juntar.length && bloqueios.length === 0) bloqueios.push('O horário já é esse.');
    const linhas = DIAS.map((d) => ({ campo: NOME_DIA[d], antes: textoDia(v.intervalos, d), depois: textoDia(novo, d) })).filter((l) => l.antes !== l.depois);
    avisos.push('As horas são as do fuso da conta (Lisboa). Fora delas, a campanha não mostra anúncios.');
    if (tirar.some((i) => Math.abs(i.ajuste - 1) > 0.001)) avisos.push('Há intervalos com um ajuste de licitação que se perde ao mudá-los.');
    if (v.intervalos.some((i) => i.minutos)) avisos.push('O horário de agora tem minutos quebrados (ex.: 08:15): a app só usa horas certas e substitui-os.');
    return {
      titulo: 'Mudar o horário de «' + nome + '»',
      linhas,
      servico: 'campaignCriteria',
      operacoes: [
        ...tirar.map((i) => ({ remove: recurso('campaignCriteria', p.campanha + '~' + i.criterio) })),
        ...juntar.map((i) => ({
          create: { campaign: recurso('campaigns', p.campanha), adSchedule: { dayOfWeek: i.dia, startHour: i.de, startMinute: 'ZERO', endHour: i.ate, endMinute: 'ZERO' } },
        })),
      ],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if (p.accao === 'zonas' && v.accao === 'zonas') {
    const nome = v.nome || ctx.nomeCampanha || p.campanha;
    const nomes = ctx.nomesGeo ?? new Map();
    const z = (id: string) => nomeZona(id, nomes);
    const lista = (ids: string[]) => (ids.length ? ids.map(z).join(', ') : '—');
    if (!p.incluir.length) bloqueios.push('Sem nenhuma zona, a campanha mostra-se no mundo inteiro. Escolha pelo menos uma.');
    const chave = (geo: string, negativa: boolean) => (negativa ? '-' : '+') + geo;
    const novas = new Set([...p.incluir.map((g) => chave(g, false)), ...p.excluir.map((g) => chave(g, true))]);
    const tirar = v.zonas.filter((x) => !novas.has(chave(x.geo, x.negativa)));
    const existem = new Set(v.zonas.map((x) => chave(x.geo, x.negativa)));
    const juntarIncluir = p.incluir.filter((g) => !existem.has(chave(g, false)));
    const juntarExcluir = p.excluir.filter((g) => !existem.has(chave(g, true)));
    if (!tirar.length && !juntarIncluir.length && !juntarExcluir.length && bloqueios.length === 0) bloqueios.push('As zonas já são essas.');
    const antesIncl = v.zonas.filter((x) => !x.negativa).map((x) => x.geo);
    const antesExcl = v.zonas.filter((x) => x.negativa).map((x) => x.geo);
    const linhas = [
      { campo: 'Mostra em', antes: lista(antesIncl), depois: lista(p.incluir) },
      { campo: 'Exclui', antes: lista(antesExcl), depois: lista(p.excluir) },
    ].filter((l) => l.antes !== l.depois);
    if (p.incluir.length && !antesIncl.length) avisos.push('Até agora a campanha não tinha zonas (mostrava-se no mundo inteiro).');
    return {
      titulo: 'Mudar as zonas de «' + nome + '»',
      linhas,
      servico: 'campaignCriteria',
      operacoes: [
        ...tirar.map((x) => ({ remove: recurso('campaignCriteria', p.campanha + '~' + x.criterio) })),
        ...juntarIncluir.map((g) => ({ create: { campaign: recurso('campaigns', p.campanha), location: { geoTargetConstant: 'geoTargetConstants/' + g } } })),
        ...juntarExcluir.map((g) => ({ create: { campaign: recurso('campaigns', p.campanha), negative: true, location: { geoTargetConstant: 'geoTargetConstants/' + g } } })),
      ],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if (p.accao === 'presenca' && v.accao === 'presenca') {
    const nome = v.nome || ctx.nomeCampanha || p.campanha;
    if (!v.existe) bloqueios.push('A campanha não existe na conta.');
    else if (v.presenca === p.presenca) bloqueios.push('Já é assim.');
    if (p.presenca === 'PRESENCE_OR_INTEREST')
      avisos.push('Assim também vê os anúncios quem está fora das zonas mas pesquisa sobre elas (ex.: de Espanha, por Lisboa). Num serviço local, costuma ser dinheiro perdido.');
    return {
      titulo: 'Mudar a quem «' + nome + '» mostra os anúncios',
      linhas: [{ campo: 'Mostra a', antes: NOME_PRESENCA[v.presenca] ?? (v.presenca || '—'), depois: NOME_PRESENCA[p.presenca] }],
      servico: 'campaigns',
      operacoes: [{ update: { resourceName: recurso('campaigns', p.campanha), geoTargetTypeSetting: { positiveGeoTargetType: p.presenca } }, updateMask: 'geoTargetTypeSetting.positiveGeoTargetType' }],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if ((p.accao === 'cpc' || p.accao === 'correspondencia' || p.accao === 'remover') && v.accao === p.accao) {
    const palavra = comCorresp(v.texto || p.id, v.correspondencia);
    if (!v.existe) bloqueios.push('A palavra-chave não existe na conta (pode ter sido removida).');
    else if (v.estado === 'REMOVED') bloqueios.push('A palavra-chave está removida.');
    const recursoPalavra = recurso('adGroupCriteria', p.id);
    const cpcTexto = (c: number | null) => (c == null ? 'o do grupo' + (v.cpcEfectivo > 0 && v.cpc == null ? ' (' + eur(v.cpcEfectivo) + ')' : '') : eur(c));

    if (p.accao === 'cpc') {
      // Com licitação automática, a Google ignora o CPC de cada palavra: mudá-lo não faria nada.
      if (v.existe && v.licitacao !== 'MANUAL_CPC')
        bloqueios.push('A campanha usa licitação automática (' + (v.licitacao || 'desconhecida') + '): a Google ignora o CPC de cada palavra-chave.');
      if (p.euros != null && p.euros > ctx.travoes.cpcMax) bloqueios.push('Acima do CPC máximo que a app aceita (' + eur(ctx.travoes.cpcMax) + '; muda-se nas Definições).');
      if (v.existe && (p.euros == null ? v.cpc == null : v.cpc != null && Math.abs(p.euros - v.cpc) < 0.005)) bloqueios.push('O CPC máximo já é esse.');
      const base = v.cpc ?? v.cpcEfectivo;
      const subida = p.euros != null && base > 0 ? ((p.euros - base) / base) * 100 : 0;
      if (subida > ctx.travoes.subidaPct) confirmarTambem = 'Confirmo a subida de ' + Math.round(subida) + ' % no CPC máximo (de ' + eur(base) + ' para ' + eur(p.euros!) + ').';
      if (p.euros != null && p.euros > base) avisos.push(...avisoConversoes(ctx));
      avisos.push('O CPC máximo é o mais que se paga por um clique: a Google cobra muitas vezes menos. Um CPC mais alto pode dar mais impressões, não mais clientes.');
      return {
        titulo: 'Mudar o CPC máximo de ' + palavra,
        linhas: [{ campo: 'CPC máximo', antes: cpcTexto(v.cpc), depois: cpcTexto(p.euros) }],
        servico: 'adGroupCriteria',
        // Sem o valor e com o campo na máscara, a Google apaga o CPC da palavra e passa a usar o do grupo.
        operacoes: [{ update: { resourceName: recursoPalavra, ...(p.euros != null ? { cpcBidMicros: String(Math.round(p.euros * 100) * 10_000) } : {}) }, updateMask: 'cpcBidMicros' }],
        avisos,
        bloqueios,
        confirmarTambem,
      };
    }

    if (p.accao === 'correspondencia') {
      if (v.existe && v.correspondencia === p.correspondencia) bloqueios.push('A correspondência já é ' + NOME_CORRESP[p.correspondencia] + '.');
      const nova = comCorresp(v.texto, p.correspondencia);
      if (v.existentes.some((x) => !x.negativa && x.texto === v.texto && x.correspondencia === p.correspondencia))
        bloqueios.push('Já existe ' + nova + ' neste grupo: active essa em vez de criar outra.');
      avisos.push(
        'A Google não deixa mudar a correspondência de uma palavra-chave: cria-se ' + nova + ' e ' + palavra + (v.estado === 'ENABLED' ? ' fica em pausa' : ' continua em pausa') + ', com o histórico dela. A nova começa do zero, e o índice de qualidade pode levar uns dias.',
      );
      if (p.correspondencia === 'BROAD') avisos.push('Em correspondência ampla, a Google mostra o anúncio também em pesquisas parecidas. Veja os termos nos dias a seguir.');
      const grupo = recurso('adGroups', p.id.split('~')[0]);
      const estadoNova = v.estado === 'PAUSED' ? 'PAUSED' : 'ENABLED';
      const operacoes: unknown[] = [
        { create: { adGroup: grupo, status: estadoNova, keyword: { text: v.texto, matchType: p.correspondencia }, ...(v.cpc != null ? { cpcBidMicros: String(Math.round(v.cpc * 100) * 10_000) } : {}) } },
      ];
      if (v.estado === 'ENABLED') operacoes.push({ update: { resourceName: recursoPalavra, status: 'PAUSED' }, updateMask: 'status' });
      return {
        titulo: 'Mudar a correspondência de ' + palavra + ' para ' + NOME_CORRESP[p.correspondencia],
        linhas: [
          { campo: 'Correspondência', antes: NOME_CORRESP[v.correspondencia as Correspondencia] ?? (v.correspondencia || '—'), depois: NOME_CORRESP[p.correspondencia] },
          { campo: 'Palavra nova', antes: '—', depois: nova + ' (' + (NOME_ESTADO[estadoNova] ?? estadoNova).toLowerCase() + ')' },
          ...(v.estado === 'ENABLED' ? [{ campo: 'Palavra de agora', antes: 'Activa', depois: 'Em pausa' }] : []),
        ],
        servico: 'adGroupCriteria',
        operacoes,
        avisos,
        bloqueios,
        confirmarTambem,
      };
    }

    // Remover: não se desfaz (cria-se de novo, sem o histórico). Pede sempre a segunda confirmação.
    avisos.push('Para só parar de gastar, pausar chega e desfaz-se com um clique. Remover não se desfaz: para voltar, cria-se de novo e começa sem histórico.');
    return {
      titulo: 'Remover a palavra-chave ' + palavra,
      linhas: [{ campo: 'Estado', antes: NOME_ESTADO[v.estado] ?? (v.estado || '—'), depois: 'Removida' }],
      servico: 'adGroupCriteria',
      operacoes: [{ remove: recursoPalavra }],
      avisos,
      bloqueios,
      confirmarTambem: 'Confirmo que quero remover ' + palavra + ', sabendo que não se desfaz.',
    };
  }

  if (p.accao === 'anuncio' && v.accao === 'anuncio') {
    const nome = v.nome || ctx.nomeGrupo || p.grupo;
    const activos = v.anuncios.filter((a) => a.estado === 'ENABLED' && a.tipo === 'RESPONSIVE_SEARCH_AD');
    // A Google aceita no máximo 3 anúncios adaptáveis de pesquisa activos por grupo.
    if (activos.length >= 3) bloqueios.push('O grupo já tem ' + activos.length + ' anúncios adaptáveis activos (o máximo da Google é 3): pause um primeiro.');
    if (v.estadoGrupo === 'REMOVED') bloqueios.push('O grupo de anúncios está removido.');
    const chave = (xs: string[]) => xs.map((x) => x.toLowerCase()).sort().join('|');
    if (v.anuncios.some((a) => chave(a.titulos) === chave(p.titulos))) bloqueios.push('Já há um anúncio neste grupo com estes mesmos títulos.');
    if (v.estadoGrupo === 'PAUSED') avisos.push('O grupo está em pausa: o anúncio só aparece quando o grupo (e a campanha) estiverem activos.');
    const dominio = (u: string) => {
      try {
        return new URL(u).hostname.replace(/^www\./, '');
      } catch {
        return u;
      }
    };
    const dominios = new Set(v.anuncios.flatMap((a) => a.urls.map(dominio)));
    if (dominios.size && !dominios.has(dominio(p.url))) avisos.push('O endereço (' + dominio(p.url) + ') não é o dos outros anúncios do grupo (' + [...dominios].join(', ') + ').');
    if (p.titulos.length < 8) avisos.push('Com menos de 8 títulos a Google costuma dar uma força fraca ao anúncio: as combinações são poucas.');
    avisos.push('A Google revê o anúncio antes de o mostrar (normalmente em menos de um dia). Fica activo; para trocar o antigo, pause-o depois de ver o novo aprovado.');
    return {
      titulo: 'Novo anúncio no grupo «' + nome + '»',
      linhas: [
        { campo: 'Títulos (' + p.titulos.length + ')', antes: '—', depois: p.titulos.join(' | ') },
        { campo: 'Descrições (' + p.descricoes.length + ')', antes: '—', depois: p.descricoes.join(' | ') },
        { campo: 'Endereço', antes: '—', depois: p.url + (p.caminho1 ? ' (mostra ' + dominio(p.url) + '/' + [p.caminho1, p.caminho2].filter(Boolean).join('/') + ')' : '') },
      ],
      servico: 'adGroupAds',
      operacoes: [
        {
          create: {
            adGroup: recurso('adGroups', p.grupo),
            status: 'ENABLED',
            ad: {
              finalUrls: [p.url],
              responsiveSearchAd: {
                headlines: p.titulos.map((text) => ({ text })),
                descriptions: p.descricoes.map((text) => ({ text })),
                ...(p.caminho1 ? { path1: p.caminho1 } : {}),
                ...(p.caminho2 ? { path2: p.caminho2 } : {}),
              },
            },
          },
        },
      ],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  throw new Error('O estado lido não corresponde ao pedido.');
}
