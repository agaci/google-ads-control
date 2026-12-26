// Anúncios: os anúncios adaptáveis de pesquisa de cada grupo, com a aprovação, a força, as métricas do período e,
// para cada título e descrição, o desempenho que a Google lhe dá. Com a escrita ligada: pausar, activar, e um anúncio
// novo a partir de um que já existe (fase 4; os textos não se editam no próprio anúncio). Lê da nossa BD: não gasta quota.

import Alterar from '../_comuns/Alterar';
import { AvisoEscrita } from '../_comuns/AvisoEscrita';
import { FiltroCampanha, Periodos } from '../_comuns/Filtros';
import { estadoEscrita } from '@/lib/escrita/guarda';
import { hojeNaConta, intervalo, lerPeriodo, NOMES, PERIODOS } from '@/lib/gads/campanhas';
import { euros, inteiro, pct, porCada, umaCasa } from '@/lib/formato';
import { anunciosDoPeriodo, listaCampanhas, nomes, type LinhaAnuncio } from '@/lib/leitura';
import type { Peca } from '@/lib/sync/estrutura';
import { diaCurto } from '@/lib/tempo';

export const metadata = { title: 'Anúncios' };

/** A força do anúncio (ad_strength): quanto o Google Ads acha que as peças chegam para combinar bem. */
const FORCA: Record<string, [string, string]> = {
  EXCELLENT: ['Excelente', 'ds-tag--ok'],
  GOOD: ['Boa', 'ds-tag--ok'],
  AVERAGE: ['Média', 'ds-tag--warn'],
  POOR: ['Fraca', 'ds-tag--danger'],
  PENDING: ['Por avaliar', 'ds-tag--muted'],
  NO_ADS: ['Sem anúncios', 'ds-tag--muted'],
};

/** O desempenho de cada título e descrição (asset_performance_label). */
const DESEMPENHO: Record<string, [string, string]> = {
  BEST: ['Melhor', 'ds-tag--ok'],
  GOOD: ['Bom', 'ds-tag--ok'],
  LOW: ['Fraco', 'ds-tag--danger'],
  LEARNING: ['Em aprendizagem', 'ds-tag--muted'],
  PENDING: ['Pendente', 'ds-tag--muted'],
  UNRATED: ['Sem nota', 'ds-tag--muted'],
};

const POSICAO: Record<string, string> = {
  HEADLINE_1: 'fixado na posição 1',
  HEADLINE_2: 'fixado na posição 2',
  HEADLINE_3: 'fixado na posição 3',
  DESCRIPTION_1: 'fixada na posição 1',
  DESCRIPTION_2: 'fixada na posição 2',
};

const tag = (par: [string, string] | undefined, omissao: string) => <span className={'ds-tag ' + (par?.[1] ?? 'ds-tag--muted')}>{par?.[0] ?? (omissao || '—')}</span>;

function Pecas({ titulo, xs, max }: { titulo: string; xs: Peca[]; max: number }) {
  return (
    <div className="gc-pecas">
      <p className="ds-label">
        {titulo} ({xs.length} de {max})
      </p>
      <ul>
        {xs.map((p, k) => (
          <li key={k}>
            <span>
              {p.texto}
              {p.fixado && <small className="gc-sub-inline">{POSICAO[p.fixado] ?? p.fixado}</small>}
            </span>
            {p.desempenho && tag(DESEMPENHO[p.desempenho], p.desempenho)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Anuncio({ l, n, escrita }: { l: LinhaAnuncio; n: Awaited<ReturnType<typeof nomes>>; escrita: boolean }) {
  const a = l.anuncio;
  const reprovado = a.aprovacao === 'DISAPPROVED';
  const url = a.urls[0] ?? '';
  let dominio = '';
  try {
    dominio = url ? new URL(url).hostname.replace(/^www\./, '') : '';
  } catch {
    dominio = url;
  }
  return (
    <div className="ds-card">
      <h2 className="ds-card-title">
        <span className="ds-dot" style={reprovado ? { background: 'var(--ds-danger)' } : a.estado !== 'ENABLED' ? { background: 'var(--ds-muted)' } : undefined} />
        {a.titulos
          .slice(0, 3)
          .map((t) => t.texto)
          .join(' | ') || 'Anúncio ' + a.anuncio}
      </h2>
      <p className="gc-sub">
        {n.campanhas.get(a.campanha)?.nome ?? a.campanha} · {n.grupos.get(a.grupo)?.nome ?? a.grupo} · {NOMES[a.tipo] ?? a.tipo}
        {dominio && ' · ' + dominio + (a.caminho ? '/' + a.caminho : '')}
      </p>
      <p className="ds-stats">
        <span className="ds-stat">Estado {tag(a.estado === 'ENABLED' ? ['Activo', 'ds-tag--ok'] : a.estado === 'PAUSED' ? ['Em pausa', 'ds-tag--warn'] : undefined, a.estado)}</span>
        <span className="ds-stat">
          Aprovação {tag(a.aprovacao === 'APPROVED' ? ['Aprovado', 'ds-tag--ok'] : reprovado ? ['Reprovado', 'ds-tag--danger'] : a.aprovacao ? [NOMES[a.aprovacao] ?? a.aprovacao, 'ds-tag--warn'] : undefined, a.revisao)}
        </span>
        {a.tipo === 'RESPONSIVE_SEARCH_AD' && <span className="ds-stat">Força {tag(FORCA[a.forca], a.forca)}</span>}
        <span className="ds-stat">Impressões <b>{inteiro(l.impressoes)}</b></span>
        <span className="ds-stat">Cliques <b>{inteiro(l.cliques)}</b></span>
        <span className="ds-stat">CTR <b>{pct(l.cliques, l.impressoes)}</b></span>
        <span className="ds-stat">Custo <b>{euros(l.custo)}</b></span>
        <span className="ds-stat">Conv. <b>{umaCasa(l.conversoes)}</b></span>
        <span className="ds-stat">Custo/conv. <b>{porCada(l.custo, l.conversoes)}</b></span>
      </p>
      {a.politicas.length > 0 && <p className="ds-note ds-note--warn">Políticas: {a.politicas.join(', ')}.</p>}
      {escrita && (a.estado === 'ENABLED' || a.estado === 'PAUSED') && (
        <div className="gc-accoes">
          {a.estado === 'ENABLED' ? (
            <Alterar rotulo="Pausar o anúncio" pedido={{ accao: 'estado', tipo: 'anuncio', id: a._id, estado: 'PAUSED' }} perigo />
          ) : (
            <Alterar rotulo="Activar o anúncio" pedido={{ accao: 'estado', tipo: 'anuncio', id: a._id, estado: 'ENABLED' }} />
          )}
          {a.tipo === 'RESPONSIVE_SEARCH_AD' && (
            <Alterar
              rotulo="Novo anúncio a partir deste"
              pedido={{ accao: 'anuncio', grupo: a.grupo, campanha: a.campanha }}
              campos={{
                tipo: 'anuncio',
                titulos: a.titulos.map((t) => t.texto),
                descricoes: a.descricoes.map((t) => t.texto),
                url: a.urls[0] ?? '',
                caminho1: a.caminho.split('/')[0] ?? '',
                caminho2: a.caminho.split('/')[1] ?? '',
              }}
            />
          )}
        </div>
      )}
      {(a.titulos.length > 0 || a.descricoes.length > 0) && (
        <details>
          <summary className="gc-sub">Ver os títulos e as descrições</summary>
          <div className="gc-pecas-grelha">
            <Pecas titulo="Títulos" xs={a.titulos} max={15} />
            <Pecas titulo="Descrições" xs={a.descricoes} max={4} />
          </div>
        </details>
      )}
    </div>
  );
}

export default async function Anuncios({ searchParams }: { searchParams: Promise<{ periodo?: string; campanha?: string; todos?: string }> }) {
  const sp = await searchParams;
  const periodo = lerPeriodo(sp.periodo);
  const campanha = sp.campanha || undefined;
  const todos = sp.todos === 'sim';
  const i = intervalo(periodo, hojeNaConta());
  const [linhas, n, escrita] = await Promise.all([anunciosDoPeriodo(i, campanha), nomes(), estadoEscrita()]);
  // Por omissão, só os que podem aparecer: activos, em grupos e campanhas activas.
  const vivo = (l: LinhaAnuncio) =>
    l.anuncio.estado === 'ENABLED' && n.grupos.get(l.anuncio.grupo)?.estado === 'ENABLED' && n.campanhas.get(l.anuncio.campanha)?.estado === 'ENABLED';
  const mostrados = todos ? linhas : linhas.filter((l) => vivo(l) || l.impressoes > 0);
  const reprovados = linhas.filter((l) => l.anuncio.aprovacao === 'DISAPPROVED' && vivo(l)).length;

  return (
    <>
      <Periodos base="/anuncios" actual={periodo} params={{ campanha, todos: todos ? 'sim' : undefined }} />
      <FiltroCampanha base="/anuncios" periodo={periodo} campanhas={listaCampanhas(n)} campanha={campanha}>
        <label className="gc-escolha">
          <input type="checkbox" name="todos" value="sim" defaultChecked={todos} />
          <span>Também os em pausa e sem impressões</span>
        </label>
      </FiltroCampanha>

      <AvisoEscrita e={escrita} />
      <p className="ds-stats ds-stats--page">
        <span className="ds-stat">
          {PERIODOS[periodo]} ({diaCurto(i.de)} a {diaCurto(i.ate)})
        </span>
        <span className="ds-stat">Anúncios <b>{mostrados.length}</b></span>
        {reprovados > 0 && <span className="ds-stat gc-mau">Reprovados e activos <b className="gc-mau">{reprovados}</b></span>}
      </p>

      {mostrados.length === 0 ? (
        <div className="ds-card">
          <p className="ds-note">Nenhum anúncio com estes filtros.</p>
        </div>
      ) : (
        mostrados.map((l) => <Anuncio key={l.anuncio._id} l={l} n={n} escrita={escrita.ligada} />)
      )}

      <p className="ds-note">
        O desempenho de cada título e descrição é a nota que a Google lhe dá ao fim de umas semanas (Melhor, Bom, Fraco). Um título Fraco
        é candidato a trocar: em &quot;Novo anúncio a partir deste&quot;, troque os fracos e, depois de o novo estar aprovado, pause o antigo. O piloto
        também propõe anúncios novos (página Piloto), sempre para aprovar.
      </p>
    </>
  );
}
