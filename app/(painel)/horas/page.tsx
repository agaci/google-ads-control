// Hora e dia: o mapa de calor dia da semana × hora (no fuso da conta), com a média por dia de cada célula, para se
// ver quando há procura e quando há conversões. Uma só cor (azul), mais escuro é mais; os totais ficam nas margens e
// os números todos na tabela por baixo. Lê da nossa BD: não gasta quota.

import Link from 'next/link';
import { FiltroCampanha, Periodos } from '../_comuns/Filtros';
import { hojeNaConta, intervalo, lerPeriodo, PERIODOS, type Periodo } from '@/lib/gads/campanhas';
import { euros, inteiro, pct, umaCasa } from '@/lib/formato';
import { diasDaSemanaNoIntervalo, horasDoPeriodo, listaCampanhas, nomes, type Celula } from '@/lib/leitura';
import { diaCurto } from '@/lib/tempo';

export const metadata = { title: 'Hora e dia' };

const PERIODOS_HORAS: Periodo[] = ['LAST_7_DAYS', 'LAST_14_DAYS', 'LAST_30_DAYS', 'LAST_90_DAYS', 'THIS_MONTH', 'LAST_MONTH'];
/** A rampa sequencial (azul, do design de gráficos): 7 degraus, do 100 ao 700. */
const RAMPA = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
/** Segunda a domingo (getUTCDay: 0 = domingo). */
const DIAS = [1, 2, 3, 4, 5, 6, 0];
const NOME_DIA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const CURTO = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const HORAS = Array.from({ length: 24 }, (_, h) => h);
const MIN_CLIQUES_TAXA = 10;

const METRICAS = {
  cliques: { nome: 'Cliques', valor: (c: Totais) => c.cliques, fmt: (v: number) => umaCasa(v), media: true },
  conversoes: { nome: 'Conversões', valor: (c: Totais) => c.conversoes, fmt: (v: number) => umaCasa(v), media: true },
  custo: { nome: 'Custo', valor: (c: Totais) => c.custo, fmt: (v: number) => euros(v), media: true },
  impressoes: { nome: 'Impressões', valor: (c: Totais) => c.impressoes, fmt: (v: number) => umaCasa(v), media: true },
  taxa: {
    nome: 'Taxa de conversão',
    valor: (c: Totais) => (c.cliques >= MIN_CLIQUES_TAXA ? c.conversoes / c.cliques : 0),
    fmt: (v: number) => umaCasa(v * 100) + ' %',
    media: false,
  },
} as const;
type Metrica = keyof typeof METRICAS;
type Totais = { impressoes: number; cliques: number; custo: number; conversoes: number };

const soma = (cs: Totais[]): Totais =>
  cs.reduce((a, c) => ({ impressoes: a.impressoes + c.impressoes, cliques: a.cliques + c.cliques, custo: a.custo + c.custo, conversoes: a.conversoes + c.conversoes }), {
    impressoes: 0,
    cliques: 0,
    custo: 0,
    conversoes: 0,
  });

function descricao(c: Totais, dias: number): string {
  return (
    inteiro(c.cliques) + ' cliques, ' + umaCasa(c.conversoes) + ' conversões, ' + euros(c.custo) + ' em ' + dias + (dias === 1 ? ' dia' : ' dias') +
    (c.cliques ? ' (taxa ' + pct(c.conversoes, c.cliques) + ')' : '')
  );
}

export default async function Horas({ searchParams }: { searchParams: Promise<{ periodo?: string; campanha?: string; metrica?: string }> }) {
  const sp = await searchParams;
  const periodo = lerPeriodo(sp.periodo);
  const campanha = sp.campanha || undefined;
  const metrica: Metrica = sp.metrica && sp.metrica in METRICAS ? (sp.metrica as Metrica) : 'cliques';
  const m = METRICAS[metrica];
  const i = intervalo(periodo, hojeNaConta());
  const [celulas, n] = await Promise.all([horasDoPeriodo(i, campanha), nomes()]);
  const nDias = diasDaSemanaNoIntervalo(i);

  const grelha = new Map<string, Celula>(celulas.map((c) => [c.diaSemana + ':' + c.hora, c]));
  const vazio: Totais = { impressoes: 0, cliques: 0, custo: 0, conversoes: 0 };
  const de = (d: number, h: number): Totais => grelha.get(d + ':' + h) ?? vazio;
  /** O valor que a cor mostra: a média por dia (ou a taxa, que já é uma média). */
  const valor = (t: Totais, d: number) => (m.media ? m.valor(t) / Math.max(1, nDias[d]) : m.valor(t));
  const maximo = Math.max(0, ...DIAS.flatMap((d) => HORAS.map((h) => valor(de(d, h), d))));
  const degrau = (v: number) => (v <= 0 || maximo <= 0 ? -1 : Math.min(RAMPA.length - 1, Math.ceil((v / maximo) * RAMPA.length) - 1));
  const total = soma(celulas);
  const params = { campanha, metrica: metrica === 'cliques' ? undefined : metrica };

  return (
    <>
      <Periodos base="/horas" actual={periodo} params={params} so={PERIODOS_HORAS} />
      <FiltroCampanha base="/horas" periodo={periodo} campanhas={listaCampanhas(n)} campanha={campanha}>
        <select name="metrica" defaultValue={metrica} className="ds-select">
          {(Object.keys(METRICAS) as Metrica[]).map((k) => (
            <option key={k} value={k}>
              {METRICAS[k].nome}
            </option>
          ))}
        </select>
      </FiltroCampanha>

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          {m.nome} {m.media ? 'por dia, em média' : ''} · {PERIODOS[periodo]} ({diaCurto(i.de)} a {diaCurto(i.ate)})
        </h2>
        {celulas.length === 0 ? (
          <p className="ds-note">Sem dados neste período.</p>
        ) : (
          <>
            <div className="ds-scroll">
              <table className="gc-calor" aria-label={'Mapa de calor: ' + m.nome + ' por dia da semana e hora'}>
                <thead>
                  <tr>
                    <th />
                    {HORAS.map((h) => (
                      <th key={h} scope="col">
                        {h % 3 === 0 ? String(h).padStart(2, '0') + 'h' : ''}
                      </th>
                    ))}
                    <th className="gc-calor-total">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {DIAS.map((d) => {
                    const doDia = soma(HORAS.map((h) => de(d, h)));
                    return (
                      <tr key={d}>
                        <th scope="row">{CURTO[d]}</th>
                        {HORAS.map((h) => {
                          const t = de(d, h);
                          const k = degrau(valor(t, d));
                          const texto = NOME_DIA[d] + ', ' + String(h).padStart(2, '0') + 'h–' + String(h + 1).padStart(2, '0') + 'h: ' + m.fmt(valor(t, d)) + (m.media ? ' por dia' : '') + '. ' + descricao(t, nDias[d]) + '.';
                          return (
                            <td key={h} tabIndex={0} title={texto} aria-label={texto} style={k >= 0 ? { background: RAMPA[k] } : undefined} className={k < 0 ? 'is-vazio' : undefined} />
                          );
                        })}
                        <td className="gc-calor-total" title={descricao(doDia, nDias[d])}>
                          {m.fmt(valor(doDia, d))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="gc-calor-legenda" aria-hidden="true">
              <span>Menos</span>
              {RAMPA.map((c) => (
                <i key={c} style={{ background: c }} />
              ))}
              <span>
                Mais (até {m.fmt(maximo)}
                {m.media ? ' por dia' : ''})
              </span>
              <i className="is-vazio" /> <span>nada</span>
            </div>
            <p className="ds-note">
              As horas são as de Lisboa (o fuso da conta). Cada célula é a média dos dias desse dia da semana no período: passe o rato (ou o
              teclado) por cima para ver os números. {metrica === 'taxa' && 'A taxa só se mostra nas células com ' + MIN_CLIQUES_TAXA + ' cliques ou mais. '}
              No período: {descricao(total, nDias.reduce((a, b) => a + b, 0))}.
            </p>

            <details className="gc-tabela-dados">
              <summary>Ver os números em tabela</summary>
              <div className="ds-scroll">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Hora</th>
                      {DIAS.map((d) => (
                        <th key={d} className="ds-num">
                          {CURTO[d]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {HORAS.map((h) => (
                      <tr key={h}>
                        <td>{String(h).padStart(2, '0')}h</td>
                        {DIAS.map((d) => (
                          <td key={d} className="ds-num">
                            {m.fmt(valor(de(d, h), d))}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
        <p className="ds-note">
          Mudar o horário da campanha ou os ajustes por hora fica para a fase 2.{' '}
          <Link href={'/historico?' + new URLSearchParams(campanha ? { campanha } : {})}>Ver as alterações</Link>.
        </p>
      </div>
    </>
  );
}
