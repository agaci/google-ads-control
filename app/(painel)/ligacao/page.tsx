// Ligação à Google: o diagnóstico passo a passo da fase 0 (docs/fase0-acessos.md), a sincronização do worker e a
// quota gasta.

import { AvisoEscrita } from '../_comuns/AvisoEscrita';
import { estadoEscrita } from '@/lib/escrita/guarda';
import { diagnosticar } from '@/lib/gads/diagnostico';
import { LIMITE_EXPLORER, operacoes24h } from '@/lib/gads/quota';
import { inteiro } from '@/lib/formato';
import { estadoSync, ultimasSincronizacoes } from '@/lib/sync/sincronizar';
import { haQuanto, quando } from '@/lib/tempo';

export const metadata = { title: 'Ligação à Google' };

const TIPOS = { hora: 'da hora', longa: '30 dias', inicial: 'inicial' } as const;

export default async function Ligacao() {
  const [d, sync, voltas, ops, escrita] = await Promise.all([diagnosticar(), estadoSync(), ultimasSincronizacoes(8), operacoes24h(), estadoEscrita()]);
  const tudoOk = d.passos.length === 4 && d.passos.every((p) => p.ok);
  const syncAtrasada = !sync?.ultimaOk || Date.now() - sync.ultimaOk.getTime() > 3 * 3600_000;

  return (
    <div className="ds-grid">
      <div className="ds-col-8">
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={tudoOk ? undefined : { background: '#f0ad4e' }} />
            {tudoOk ? 'Ligado à conta Google Ads' : 'Ligação por completar'}
          </h2>
          <ol className="gc-passos">
            {d.passos.map((p) => (
              <li key={p.nome}>
                <span className={'gc-sinal ' + (p.ok ? 'gc-sinal--ok' : 'gc-sinal--erro')}>{p.ok ? '✓' : '!'}</span>
                <b>{p.nome}</b>
                <span className="gc-detalhe">{p.detalhe}</span>
                {p.ajuda && <span className="gc-ajuda ds-note ds-note--warn">{p.ajuda}</span>}
              </li>
            ))}
          </ol>
          {d.conta?.teste && <p className="ds-note ds-note--warn">Esta é uma conta de teste da Google, não a conta real.</p>}
        </div>

        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={syncAtrasada ? { background: '#f0ad4e' } : undefined} />
            Sincronização
          </h2>
          <p className="ds-stats">
            <span className="ds-stat">
              Última completa <b>{quando(sync?.ultimaOk)}</b> ({haQuanto(sync?.ultimaOk)})
            </span>
            <span className="ds-stat">
              Última tentativa <b>{quando(sync?.ultimaTentativa)}</b>
            </span>
            <span className="ds-stat">
              Últimos 30 dias relidos <b>{haQuanto(sync?.ultimaLonga)}</b>
            </span>
          </p>
          {sync?.ultimoErro && <p className="ds-erro">{sync.ultimoErro}</p>}
          {voltas.length > 0 ? (
            <div className="ds-scroll">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Início</th>
                    <th>Leitura</th>
                    <th className="ds-num">Operações</th>
                    <th className="ds-num">Duração</th>
                    <th>Partes</th>
                  </tr>
                </thead>
                <tbody>
                  {voltas.map((v) => (
                    <tr key={v.inicio.toISOString()}>
                      <td>{quando(v.inicio)}</td>
                      <td>{TIPOS[v.tipo]}</td>
                      <td className="ds-num">{v.operacoes}</td>
                      <td className="ds-num">{((v.fim.getTime() - v.inicio.getTime()) / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} s</td>
                      <td className="gc-partes">
                        {v.partes
                          .filter((p) => !p.ok)
                          .map((p) => (
                            <span key={p.nome} className="ds-tag ds-tag--danger" title={p.erro} style={{ marginRight: 4 }}>
                              {p.nome}: erro
                            </span>
                          ))}
                        {v.partes.every((p) => p.ok) && <span className="ds-tag ds-tag--ok">todas bem</span>}
                        <span className="gc-sub">
                          {v.partes
                            .filter((p) => p.ok)
                            .map((p) => p.nome + ' ' + p.linhas.toLocaleString('pt-PT'))
                            .join(' · ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="ds-note">
              Ainda nenhuma. É o worker que sincroniza: no servidor, o contentor <code>yb-gads-worker</code>; no PC, <code>npm run worker</code>.
            </p>
          )}
          <p className="ds-note">
            De hora a hora, 15 operações (campanhas, zonas e horários, grupos, palavras-chave, anúncios, os dias, os termos, as horas, as alterações, as conversões e os cliques de ontem e de hoje); uma vez
            por dia relê os últimos 30 dias, porque as conversões importadas contam no dia do clique e mudam os dias de trás. Os cliques, um a um, lêem-se um dia por operação: a
            primeira leitura traz 90 dias (90 operações, uma vez).
          </p>
        </div>
      </div>
      <div className="ds-col-4">
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" />
            Sobre o acesso
          </h2>
          <p className="ds-kv">
            Versão da API: <b>{d.versao}</b>
          </p>
          <p className="ds-kv">
            Operações nas últimas 24 h: <b>{inteiro(ops)}</b> de {inteiro(LIMITE_EXPLORER)}
          </p>
          <p className="ds-note">
            O nível de acesso é o do projecto Google Cloud da conta de serviço. No Explorer há 2 880 operações por 24 horas (cada consulta conta
            uma). O Planeador de Palavras-chave e a faturação só ficam disponíveis no nível Basic. A conta das operações é nossa: a Google não diz
            quanto falta.
          </p>
          <p className="ds-note">Abrir esta página gasta uma operação. As outras páginas lêem da nossa BD.</p>
          <p className="ds-label">Alterações (fase 2)</p>
          <AvisoEscrita e={escrita} />
        </div>
      </div>
    </div>
  );
}
