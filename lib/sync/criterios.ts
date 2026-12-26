// As zonas e os horários das campanhas (fase 4): os critérios LOCATION e AD_SCHEDULE de cada campanha, e a lista das
// zonas de Portugal que a Google conhece (geo_target_constant), para as escolher pelo nome. Puro, sem BD (testes em
// tests/unit/escrita.test.ts); a sincronização guarda em criteriosCampanha e em geo.

export const DIAS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type Dia = (typeof DIAS)[number];
export const NOME_DIA: Record<Dia, string> = {
  MONDAY: 'Segunda',
  TUESDAY: 'Terça',
  WEDNESDAY: 'Quarta',
  THURSDAY: 'Quinta',
  FRIDAY: 'Sexta',
  SATURDAY: 'Sábado',
  SUNDAY: 'Domingo',
};

/** Um intervalo de horas num dia (horas inteiras, no fuso da conta; `ate` pode ser 24). */
export type Intervalo = { dia: Dia; de: number; ate: number };

export const GAQL_CRITERIOS = `SELECT campaign.id, campaign_criterion.criterion_id, campaign_criterion.type, campaign_criterion.negative,
  campaign_criterion.location.geo_target_constant, campaign_criterion.ad_schedule.day_of_week, campaign_criterion.ad_schedule.start_hour,
  campaign_criterion.ad_schedule.start_minute, campaign_criterion.ad_schedule.end_hour, campaign_criterion.ad_schedule.end_minute,
  campaign_criterion.bid_modifier
  FROM campaign_criterion WHERE campaign_criterion.type IN ('LOCATION', 'AD_SCHEDULE') AND campaign.status != 'REMOVED'`;

export type DocCriterio = {
  /** `<campanha>~<critério>` */
  _id: string;
  campanha: string;
  tipo: 'zona' | 'horario';
  negativa: boolean;
  /** Na zona: o id da geo_target_constant (ex.: 20874, Lisboa). */
  geo?: string;
  /** No horário: o dia e as horas (os minutos em texto, para o caso raro de não serem certos). */
  dia?: Dia;
  de?: number;
  ate?: number;
  minutos?: string;
  /** O ajuste de licitação (1 = nenhum). Com licitação automática, a Google ignora-o nos horários. */
  ajuste: number;
  actualizado: Date;
};

export type LinhaCriterio = {
  campaign?: { id?: string };
  campaignCriterion?: {
    criterionId?: string;
    type?: string;
    negative?: boolean;
    bidModifier?: number;
    location?: { geoTargetConstant?: string };
    adSchedule?: { dayOfWeek?: string; startHour?: number; startMinute?: string; endHour?: number; endMinute?: string };
  };
};

const MINUTOS: Record<string, string> = { ZERO: '00', FIFTEEN: '15', THIRTY: '30', FORTY_FIVE: '45' };

export function paraCriterio(l: LinhaCriterio, agora: Date): DocCriterio | null {
  const c = l.campaignCriterion ?? {};
  const campanha = String(l.campaign?.id ?? '');
  if (!campanha || !c.criterionId) return null;
  const base = { _id: campanha + '~' + c.criterionId, campanha, negativa: c.negative === true, ajuste: typeof c.bidModifier === 'number' ? c.bidModifier : 1, actualizado: agora };
  if (c.type === 'LOCATION') {
    const geo = (c.location?.geoTargetConstant ?? '').split('/')[1];
    return geo ? { ...base, tipo: 'zona', geo } : null;
  }
  if (c.type === 'AD_SCHEDULE' && c.adSchedule && DIAS.includes(c.adSchedule.dayOfWeek as Dia)) {
    const s = c.adSchedule;
    const minutos = s.startMinute !== 'ZERO' || s.endMinute !== 'ZERO' ? (MINUTOS[s.startMinute ?? ''] ?? '?') + '/' + (MINUTOS[s.endMinute ?? ''] ?? '?') : undefined;
    return { ...base, tipo: 'horario', dia: s.dayOfWeek as Dia, de: s.startHour ?? 0, ate: s.endHour ?? 24, ...(minutos ? { minutos } : {}) };
  }
  return null;
}

/** As zonas de Portugal (país, distritos e ilhas, concelhos, cidades, freguesias, códigos postais). */
export const GAQL_GEO = `SELECT geo_target_constant.id, geo_target_constant.name, geo_target_constant.canonical_name, geo_target_constant.target_type,
  geo_target_constant.status FROM geo_target_constant WHERE geo_target_constant.country_code = 'PT'`;

export type DocGeo = { _id: string; nome: string; completo: string; tipo: string; actualizado: Date };

type LinhaGeo = { geoTargetConstant?: { id?: string; name?: string; canonicalName?: string; targetType?: string; status?: string } };

/** Os nomes da Google vêm em inglês e sem acentos ("Lisbon", "Braganca District"): ficam como vêm, com o tipo em português. */
export const NOME_TIPO_GEO: Record<string, string> = {
  Country: 'país',
  Region: 'distrito',
  Municipality: 'concelho',
  City: 'cidade',
  District: 'freguesia',
  Neighborhood: 'bairro',
  'Postal Code': 'código postal',
  Airport: 'aeroporto',
};

export function paraGeo(l: LinhaGeo, agora: Date): DocGeo | null {
  const g = l.geoTargetConstant;
  if (!g?.id || (g.status && g.status !== 'ENABLED')) return null;
  return { _id: String(g.id), nome: g.name ?? '', completo: g.canonicalName ?? g.name ?? '', tipo: g.targetType ?? '', actualizado: agora };
}

/** Uma zona em texto: "Lisbon (distrito)". Sem o nome na BD, o número. */
export function nomeZona(id: string, nomes: Map<string, { nome: string; tipo: string }>): string {
  const g = nomes.get(id);
  return g ? g.nome + ' (' + (NOME_TIPO_GEO[g.tipo] ?? g.tipo) + ')' : 'zona ' + id;
}

/** A quem a campanha mostra os anúncios, nas zonas (campaign.geo_target_type_setting.positive_geo_target_type). */
export const NOME_PRESENCA: Record<string, string> = {
  PRESENCE: 'quem está nas zonas',
  PRESENCE_OR_INTEREST: 'quem está nas zonas ou se interessa por elas',
};

// ---------- Os horários em texto ----------

const hh = (h: number) => String(h).padStart(2, '0') + ':00';

/** Os intervalos por dia, por ordem: "Segunda 08:00–22:00; …". Sem nenhum, a campanha corre a toda a hora. */
export function textoHorario(intervalos: Intervalo[]): string {
  if (!intervalos.length) return 'Sempre (sem horário)';
  return DIAS.map((d) => {
    const doDia = intervalos.filter((i) => i.dia === d).sort((a, b) => a.de - b.de);
    return doDia.length ? NOME_DIA[d] + ' ' + doDia.map((i) => hh(i.de) + '–' + hh(i.ate)).join(', ') : null;
  })
    .filter(Boolean)
    .join('; ');
}

/** O horário de um dia em texto, para a tabela do antes e do depois. */
export function textoDia(intervalos: Intervalo[], dia: Dia): string {
  if (!intervalos.length) return 'todo o dia';
  const doDia = intervalos.filter((i) => i.dia === dia).sort((a, b) => a.de - b.de);
  return doDia.length ? doDia.map((i) => hh(i.de) + '–' + hh(i.ate)).join(', ') : 'desligado';
}

const CURTO: Record<Dia, string> = { MONDAY: 'Seg', TUESDAY: 'Ter', WEDNESDAY: 'Qua', THURSDAY: 'Qui', FRIDAY: 'Sex', SATURDAY: 'Sáb', SUNDAY: 'Dom' };

/** O horário em curto, com os dias seguidos iguais juntos: "Seg–Sex 08:00–22:00; Sáb 10:00–14:00". */
export function resumoHorario(intervalos: Intervalo[]): string {
  if (!intervalos.length || eSempre(intervalos)) return 'sempre';
  const porDia = DIAS.map((d) => ({ d, t: textoDia(intervalos, d) }));
  const grupos: { de: Dia; ate: Dia; t: string }[] = [];
  for (const x of porDia) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.t === x.t) ultimo.ate = x.d;
    else grupos.push({ de: x.d, ate: x.d, t: x.t });
  }
  return grupos
    .filter((g) => g.t !== 'desligado')
    .map((g) => (g.de === g.ate ? CURTO[g.de] : CURTO[g.de] + '–' + CURTO[g.ate]) + ' ' + g.t)
    .join('; ');
}

/** Um horário igual a "sempre": todos os dias das 0 às 24 (é o mesmo que não ter horário). */
export function eSempre(intervalos: Intervalo[]): boolean {
  return DIAS.every((d) => intervalos.some((i) => i.dia === d && i.de === 0 && i.ate === 24));
}
