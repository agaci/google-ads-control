// Histórico de alterações: quem mudou o quê na conta Google Ads, quando e por onde (o site, o Editor, as recomendações
// da Google, uma regra automática). A Google só guarda 30 dias; a nossa BD guarda a partir do dia em que a app começou
// a sincronizar. Lê da nossa BD: não gasta quota.

import Link from 'next/link';
import { FiltroCampanha } from '../_comuns/Filtros';
import { NOMES } from '@/lib/gads/campanhas';
import { euros } from '@/lib/formato';
import { alteracoesRecentes, listaCampanhas, nomes, tiposDeAlteracao, type Nomes } from '@/lib/leitura';
import type { DocAlteracao, Mudanca } from '@/lib/sync/estrutura';
import { escritasRecentes } from '@/lib/escrita/executar';
import { quando } from '@/lib/tempo';

export const metadata = { title: 'Histórico de alterações' };

const DIAS = [7, 30, 90, 365];

/** Por onde se fez a alteração. */
const CLIENTES: Record<string, string> = {
  GOOGLE_ADS_WEB_CLIENT: 'no site do Google Ads',
  GOOGLE_ADS_EDITOR: 'no Google Ads Editor',
  GOOGLE_ADS_API: 'pela API',
  GOOGLE_ADS_RECOMMENDATIONS: 'pelas recomendações da Google',
  GOOGLE_ADS_AUTOMATED_RULE: 'por uma regra automática',
  GOOGLE_ADS_SCRIPTS: 'por um script',
  GOOGLE_ADS_BULK_UPLOAD: 'por carregamento em massa',
  SEARCH_ADS_360_SYNC: 'pelo Search Ads 360',
  INTERNAL_TOOL: 'pela Google',
  OTHER: 'por outro meio',
};

/** Os nomes dos campos que mais aparecem; os outros mostram-se como a Google os dá. */
const CAMPOS: Record<string, string> = {
  status: 'estado',
  name: 'nome',
  amount_micros: 'orçamento',
  amountMicros: 'orçamento',
  cpc_bid_micros: 'CPC máximo',
  cpcBidMicros: 'CPC máximo',
  target_cpa_micros: 'CPA alvo',
  'maximize_conversions.target_cpa_micros': 'CPA alvo',
  'maximizeConversions.targetCpaMicros': 'CPA alvo',
  'target_cpa.target_cpa_micros': 'CPA alvo',
  'keyword.text': 'palavra',
  'keyword.match_type': 'correspondência',
  campaign_budget: 'orçamento',
  bidding_strategy_type: 'estratégia de licitação',
  biddingStrategyType: 'estratégia de licitação',
  final_urls: 'URL final',
  'ad.final_urls': 'URL final',
  negative: 'negativa',
};

function valor(campo: string, v: unknown): string {
  if (v == null || v === '') return '—';
  if (/micros/i.test(campo) && (typeof v === 'string' || typeof v === 'number')) return euros(Number(v) / 1_000_000);
  if (typeof v === 'string') return NOMES[v] ?? v;
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  const s = JSON.stringify(v);
  return s.length > 120 ? s.slice(0, 117) + '…' : s;
}

function Mudancas({ ms }: { ms: Mudanca[] }) {
  if (!ms.length) return null;
  return (
    <div className="gc-mudanca">
      {ms.slice(0, 6).map((m) => (
        <div key={m.campo}>
          {CAMPOS[m.campo] ?? m.campo}: {m.antes != null && <s>{valor(m.campo, m.antes)}</s>} {m.antes != null && '→'} <b>{valor(m.campo, m.depois)}</b>
        </div>
      ))}
      {ms.length > 6 && <div className="gc-sub">e mais {ms.length - 6} campos</div>}
    </div>
  );
}

/** O que mudou, em texto: "campanha «Search - URGENTE»", "palavra-chave ou critério no grupo «Entregas» (Search…)". */
function oQue(a: DocAlteracao, n: Nomes): string {
  const c = n.campanhas.get(a.campanha)?.nome;
  const g = n.grupos.get(a.grupo)?.nome;
  const nome = NOMES[a.tipoRecurso] ?? a.tipoRecurso;
  const tipo = nome.charAt(0).toLowerCase() + nome.slice(1);
  if (a.tipoRecurso === 'CAMPAIGN') return tipo + (c ? ' «' + c + '»' : '');
  if (g) return tipo + ' no grupo «' + g + '»' + (c ? ' (' + c + ')' : '');
  return tipo + (c ? ' na campanha «' + c + '»' : '');
}

export default async function Historico({ searchParams }: { searchParams: Promise<{ dias?: string; tipo?: string; campanha?: string }> }) {
  const sp = await searchParams;
  const dias = DIAS.includes(Number(sp.dias)) ? Number(sp.dias) : 30;
  const tipo = sp.tipo || undefined;
  const campanha = sp.campanha || undefined;
  const [lista, n, tipos, feitas] = await Promise.all([alteracoesRecentes({ dias, tipo, campanha }), nomes(), tiposDeAlteracao(), escritasRecentes(30)]);

  return (
    <>
      <div className="gc-filtros">
        {DIAS.map((d) => (
          <Link
            key={d}
            href={'/historico?' + new URLSearchParams({ dias: String(d), ...(tipo ? { tipo } : {}), ...(campanha ? { campanha } : {}) })}
            className={'ds-pill ds-pill--muted' + (d === dias ? ' is-activo' : '')}
          >
            {d === 365 ? 'Último ano' : 'Últimos ' + d + ' dias'}
          </Link>
        ))}
      </div>
      <FiltroCampanha base="/historico" periodo="" campanhas={listaCampanhas(n)} campanha={campanha}>
        <input type="hidden" name="dias" value={dias} />
        <select name="tipo" defaultValue={tipo ?? ''} className="ds-select">
          <option value="">Todas as alterações</option>
          {tipos.map((t) => (
            <option key={t} value={t}>
              {NOMES[t] ?? t}
            </option>
          ))}
        </select>
      </FiltroCampanha>

      {feitas.length > 0 && (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" />
            Feitas por esta app
          </h2>
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>O quê</th>
                  <th>Alteração</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {feitas.map((e) => (
                  <tr key={e._id.toHexString()}>
                    <td style={{ whiteSpace: 'nowrap' }}>{quando(e.feitoEm ?? e.previstoEm)}</td>
                    <td>{e.quem.nome || e.quem.email}</td>
                    <td>
                      {e.titulo}
                      <div className="gc-sub">{e.teste ? 'conta de teste' : 'conta real'}</div>
                    </td>
                    <td className="gc-mudanca">
                      {e.linhas.map((l) => (
                        <div key={l.campo}>
                          {l.campo}: {l.antes !== '—' && <s>{l.antes}</s>} {l.antes !== '—' && '→'} <b>{l.depois}</b>
                        </div>
                      ))}
                    </td>
                    <td>
                      <span className={'ds-tag ' + (e.estado === 'feito' ? 'ds-tag--ok' : e.estado === 'a aplicar' ? 'ds-tag--muted' : 'ds-tag--danger')}>
                        {e.estado === 'feito' ? 'Feito' : e.estado === 'falhou' ? 'A Google recusou' : e.estado === 'a aplicar' ? 'A aplicar' : 'Não aplicado'}
                      </span>
                      {e.erro && <div className="gc-sub">{e.erro}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ds-note">Cada alteração foi pré-visualizada (a Google validou sem aplicar) e confirmada. Também aparece em baixo, como as outras, na próxima sincronização.</p>
        </div>
      )}

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Alterações na conta
        </h2>
        {lista.length === 0 ? (
          <p className="ds-note">Nenhuma alteração com estes filtros.</p>
        ) : (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>O quê</th>
                  <th>Alteração</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((a) => (
                  <tr key={a._id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{quando(a.em)}</td>
                    <td>
                      {a.utilizador || '—'}
                      <div className="gc-sub">{CLIENTES[a.cliente] ?? a.cliente}</div>
                    </td>
                    <td>
                      <b>{NOMES[a.operacao] ?? a.operacao}</b> {oQue(a, n)}
                    </td>
                    <td>
                      <Mudancas ms={a.mudancas} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="ds-note">
          A Google guarda as alterações 30 dias; esta app guarda-as desde que começou a sincronizar (24/12/2026). Actualiza-se de hora a hora.
        </p>
      </div>
    </>
  );
}
