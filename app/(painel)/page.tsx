// Visão geral: os totais e as campanhas do período, lidos da nossa BD (o worker sincroniza de hora a hora), com a
// comparação com o período anterior e os alertas abertos. Não gasta quota da Google.

import Link from 'next/link';
import { ListaAlertas } from './_comuns/Alertas';
import {
  campanhasDoPeriodo,
  hojeNaConta,
  intervalo,
  intervaloAnterior,
  NOMES,
  PERIODOS,
  totaisDoPeriodo,
  type Campanha,
  type Periodo,
  type Totais,
} from '@/lib/gads/campanhas';
import { clienteId, estadoConta } from '@/lib/gads/conta';
import { estadoSync } from '@/lib/sync/sincronizar';
import { alertasAbertos } from '@/lib/vigia/vigiar';
import { euros, inteiro, pct, porCada, umaCasa } from '@/lib/formato';
import { diaCurto, haQuanto } from '@/lib/tempo';

export const metadata = { title: 'Visão geral' };

function estadoTag(c: Campanha) {
  const classe = c.estado === 'ENABLED' ? 'ds-tag--ok' : c.estado === 'PAUSED' ? 'ds-tag--warn' : 'ds-tag--muted';
  return <span className={'ds-tag ' + classe}>{NOMES[c.estado] ?? c.estado}</span>;
}

/** A variação em relação ao período anterior: "+12 %", "−3 %". Sem base, nada. */
function Variacao({ agora, antes }: { agora: number; antes: number }) {
  if (!(antes > 0)) return null;
  const v = (agora - antes) / antes;
  const txt = (v >= 0 ? '+' : '−') + Math.abs(Math.round(v * 100)) + ' %';
  return <small className="gc-var" title="Em relação ao período anterior">{txt}</small>;
}

function Estatisticas({ t, a }: { t: Totais; a: Totais }) {
  const cpa = (x: Totais) => (x.conversoes > 0 ? x.custo / x.conversoes : 0);
  const taxa = (x: Totais) => (x.cliques > 0 ? x.conversoes / x.cliques : 0);
  return (
    <div className="ds-stats">
      <span className="ds-stat">Custo <b>{euros(t.custo)}</b> <Variacao agora={t.custo} antes={a.custo} /></span>
      <span className="ds-stat">Impressões <b>{inteiro(t.impressoes)}</b> <Variacao agora={t.impressoes} antes={a.impressoes} /></span>
      <span className="ds-stat">Cliques <b>{inteiro(t.cliques)}</b> <Variacao agora={t.cliques} antes={a.cliques} /></span>
      <span className="ds-stat">CTR <b>{pct(t.cliques, t.impressoes)}</b></span>
      <span className="ds-stat">CPC médio <b>{porCada(t.custo, t.cliques)}</b></span>
      <span className="ds-stat">Conversões <b>{umaCasa(t.conversoes)}</b> <Variacao agora={t.conversoes} antes={a.conversoes} /></span>
      <span className="ds-stat">Taxa de conversão <b>{pct(t.conversoes, t.cliques)}</b> <Variacao agora={taxa(t)} antes={taxa(a)} /></span>
      <span className="ds-stat">Custo / conversão <b>{porCada(t.custo, t.conversoes)}</b> <Variacao agora={cpa(t)} antes={cpa(a)} /></span>
    </div>
  );
}

export default async function VisaoGeral({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  const { periodo: p } = await searchParams;
  const periodo: Periodo = p && p in PERIODOS ? (p as Periodo) : 'LAST_30_DAYS';

  if (!estadoConta().ok || !clienteId()) {
    return (
      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Ligação à Google por configurar
        </h2>
        <p>
          Ainda não há acesso à conta Google Ads. Veja o que falta em <Link href="/ligacao">Ligação à Google</Link>.
        </p>
      </div>
    );
  }

  const hoje = hojeNaConta();
  const i = intervalo(periodo, hoje);
  const ant = intervaloAnterior(i, periodo);
  const [sync, alertas, campanhas, t, a] = await Promise.all([estadoSync(), alertasAbertos(), campanhasDoPeriodo(i), totaisDoPeriodo(i), totaisDoPeriodo(ant)]);

  if (!sync?.ultimaOk) {
    return (
      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" style={{ background: '#f0ad4e' }} />
          Ainda sem dados
        </h2>
        <p>
          O worker ainda não fez nenhuma sincronização com a Google. No servidor é o contentor <code>yb-gads-worker</code>; no PC,{' '}
          <code>npm run worker</code>.
        </p>
        {sync?.ultimoErro && <p className="ds-erro">{sync.ultimoErro}</p>}
      </div>
    );
  }

  return (
    <>
      <ListaAlertas alertas={alertas} comLink />

      <div className="gc-filtros">
        {(Object.keys(PERIODOS) as Periodo[]).map((k) => (
          <Link key={k} href={'/?periodo=' + k} className={'ds-pill ds-pill--muted' + (k === periodo ? ' is-activo' : '')}>
            {PERIODOS[k]}
          </Link>
        ))}
      </div>

      <div className="ds-card">
        <Estatisticas t={t} a={a} />
        <p className="ds-note">
          {diaCurto(i.de)} a {diaCurto(i.ate)}, comparado com {diaCurto(ant.de)} a {diaCurto(ant.ate)}.
        </p>
      </div>

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Campanhas · {PERIODOS[periodo]}
        </h2>
        {campanhas.length === 0 ? (
          <p className="ds-note">Nenhuma campanha com impressões neste período.</p>
        ) : (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Campanha</th>
                  <th>Estado</th>
                  <th>Licitação</th>
                  <th className="ds-num">Orçamento/dia</th>
                  <th className="ds-num">Impressões</th>
                  <th className="ds-num">Cliques</th>
                  <th className="ds-num">CTR</th>
                  <th className="ds-num">Custo</th>
                  <th className="ds-num">Conv.</th>
                  <th className="ds-num">Custo/conv.</th>
                </tr>
              </thead>
              <tbody>
                {campanhas.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span className="ds-nr">{c.nome}</span>
                      <div className="gc-sub">
                        {NOMES[c.tipo] ?? c.tipo}
                        {c.estado === 'ENABLED' && c.estadoPrimario && c.estadoPrimario !== 'ELIGIBLE' && ' · ' + (NOMES[c.estadoPrimario] ?? c.estadoPrimario)}
                      </div>
                    </td>
                    <td>{estadoTag(c)}</td>
                    <td>{NOMES[c.licitacao] ?? c.licitacao}</td>
                    <td className="ds-num">{euros(c.orcamentoDia)}</td>
                    <td className="ds-num">{inteiro(c.impressoes)}</td>
                    <td className="ds-num">{inteiro(c.cliques)}</td>
                    <td className="ds-num">{pct(c.cliques, c.impressoes)}</td>
                    <td className="ds-num">{euros(c.custo)}</td>
                    <td className="ds-num">{umaCasa(c.conversoes)}</td>
                    <td className="ds-num">{porCada(c.custo, c.conversoes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="ds-note">
          Sincronizado com a Google {haQuanto(sync.ultimaOk)}. Os números de hoje e de ontem ainda podem mudar: as métricas chegam com
          umas horas de atraso, e as conversões importadas contam no dia do clique.
        </p>
      </div>
    </>
  );
}
