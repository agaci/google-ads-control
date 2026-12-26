// O menu lateral. As secções das fases seguintes aparecem a cinzento, com a fase, para se ver o caminho
// (docs/estudo-inicial.md, secção 6). Quando uma página fica pronta, ganha o href e perde a fase.

export type ItemMenu = { titulo: string; icone: string; href?: string; fase?: number };
export type GrupoMenu = { titulo: string; itens: ItemMenu[] };

export const MENU: GrupoMenu[] = [
  {
    titulo: 'Conta',
    itens: [
      { titulo: 'Visão geral', icone: 'geral', href: '/' },
      { titulo: 'Campanhas', icone: 'campanhas', href: '/campanhas' },
      { titulo: 'Palavras-chave', icone: 'palavras', href: '/palavras' },
      { titulo: 'Termos de pesquisa', icone: 'termos', href: '/termos' },
      { titulo: 'Anúncios', icone: 'anuncios', href: '/anuncios' },
      { titulo: 'Hora e dia', icone: 'horas', href: '/horas' },
    ],
  },
  {
    titulo: 'Negócio',
    itens: [
      { titulo: 'Retorno', icone: 'retorno', href: '/retorno' },
      { titulo: 'Piloto', icone: 'piloto', href: '/piloto' },
    ],
  },
  {
    titulo: 'Vigilância',
    itens: [
      { titulo: 'Conversões', icone: 'conversoes', href: '/conversoes' },
      { titulo: 'Alertas', icone: 'alertas', href: '/alertas' },
      { titulo: 'Histórico de alterações', icone: 'historico', href: '/historico' },
    ],
  },
  {
    titulo: 'Sistema',
    itens: [
      { titulo: 'Ligação à Google', icone: 'ligacao', href: '/ligacao' },
      { titulo: 'Definições', icone: 'definicoes', href: '/definicoes' },
    ],
  },
];
