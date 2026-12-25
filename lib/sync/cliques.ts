// Os cliques, um a um (click_view): de cada gclid, a campanha, o grupo, a palavra-chave e o anúncio. É o que liga uma
// lead do dashboard de leads (que só conhece o gclid) à campanha e à palavra que a trouxeram (fase 3, lib/negocio/).
//
// A Google só deixa ler o click_view um dia de cada vez (segments.date = …) e só dos últimos 90 dias: por isso
// guarda-se cá, todos os dias. Uma consulta por dia lido (JANELAS.cliques em sincronizar.ts). Não há termo de pesquisa
// por clique: a Google não o dá. O retorno por termo fica de fora; por palavra-chave, não.

const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function gaqlCliques(dia: string): string {
  if (!DATA.test(dia)) throw new Error('Dia inválido: ' + dia);
  return (
    'SELECT click_view.gclid, segments.date, segments.click_type, campaign.id, ad_group.id, click_view.keyword, ' +
    `click_view.keyword_info.text, click_view.keyword_info.match_type, click_view.ad_group_ad FROM click_view WHERE segments.date = '${dia}'`
  );
}

type LinhaClique = {
  campaign?: { id?: string };
  adGroup?: { id?: string };
  segments?: { date?: string; clickType?: string };
  clickView?: { gclid?: string; keyword?: string; adGroupAd?: string; keywordInfo?: { text?: string; matchType?: string } };
};

export type DocClique = {
  /** O gclid. */
  _id: string;
  data: string;
  campanha: string;
  grupo: string;
  /** O _id da palavra-chave na colecção palavras ("grupo~critério"), ou '' (cliques sem palavra). */
  palavra: string;
  palavraTexto: string;
  correspondencia: string;
  /** O _id do anúncio ("grupo~anúncio"), ou ''. */
  anuncio: string;
  /** URL_CLICKS, SITELINKS, CALLS… */
  tipo: string;
  actualizado: Date;
};

/** O fim de um resourceName: "customers/1/adGroupCriteria/2~3" → "2~3". */
const fimDe = (r: string | undefined) => (r ? r.slice(r.lastIndexOf('/') + 1) : '');

export function paraClique(l: LinhaClique, agora: Date): DocClique {
  const v = l.clickView ?? {};
  return {
    _id: String(v.gclid ?? ''),
    data: l.segments?.date ?? '',
    campanha: String(l.campaign?.id ?? ''),
    grupo: String(l.adGroup?.id ?? ''),
    palavra: fimDe(v.keyword),
    palavraTexto: v.keywordInfo?.text ?? '',
    correspondencia: v.keywordInfo?.matchType ?? '',
    anuncio: fimDe(v.adGroupAd),
    tipo: l.segments?.clickType ?? '',
    actualizado: agora,
  };
}
