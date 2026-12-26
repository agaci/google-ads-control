// Piloto: os relatórios da IA (o que viu, o que propôs, o que fez e porquê), com os botões para aprovar ou rejeitar cada
// proposta, correr agora e parar. Lê da nossa BD; a análise corre no worker (lib/piloto/piloto.ts).

import Link from 'next/link';
import Alterar from '../_comuns/Alterar';
import { estadoEscrita } from '@/lib/escrita/guarda';
import { NOME_MODO, textoObjectivo } from '@/lib/piloto/config';
import { estadoPiloto, lerConfigPiloto, relatoriosRecentes, type EstadoProposta, type PropostaRelatorio } from '@/lib/piloto/relatorios';
import { euros } from '@/lib/formato';
import { quando } from '@/lib/tempo';
import { CorrerAgora, Parar, Rejeitar } from './BotoesPiloto';

export const metadata = { title: 'Piloto' };

const TAG: Record<EstadoProposta, [string, string]> = {
  aplicada: ['ds-tag--ok', 'aplicada'],
  'por aprovar': ['ds-tag--warn', 'por aprovar'],
  sombra: ['ds-tag--muted', 'sombra'],
  recusada: ['ds-tag--muted', 'recusada pelos travões'],
  falhou: ['ds-tag--danger', 'falhou'],
  rejeitada: ['ds-tag--muted', 'rejeitada'],
};
const PRIORIDADE: Record<string, string> = { alta: 'alta', media: 'média', baixa: 'baixa' };
/** Uma proposta aprova-se até 7 dias depois do relatório (a pré-visualização volta a ler a conta de agora). */
const APROVA_ATE_MS = 7 * 86_400_000;

function Paragrafos({ texto }: { texto: string }) {
  return (
    <>
      {texto
        .split(/\n{2,}/)
        .filter((p) => p.trim())
        .map((p, i) => (
          <p key={i} className="gc-paragrafo">
            {p}
          </p>
        ))}
    </>
  );
}

function Proposta({ p, i, relatorio, podeAprovar }: { p: PropostaRelatorio; i: number; relatorio: string; podeAprovar: boolean }) {
  const [classe, nome] = TAG[p.estado];
  const aberta = p.estado === 'por aprovar' || p.estado === 'sombra';
  return (
    <tr>
      <td>
        <span className="ds-nr">{p.titulo}</span>
        <div className="gc-sub">Porquê: {p.porque}</div>
        {p.esperado && <div className="gc-sub">Espera-se: {p.esperado}</div>}
        {p.pedido?.accao === 'anuncio' && !p.linhas && (
          <div className="gc-sub">
            Títulos: {p.pedido.titulos.join(' | ')}
            <br />
            Descrições: {p.pedido.descricoes.join(' | ')}
          </div>
        )}
        {p.linhas && p.linhas.length > 0 && (
          <div className="gc-sub">
            {p.linhas.map((l) => l.campo + ': ' + l.antes + ' → ' + l.depois).join(' · ')}
          </div>
        )}
        {aberta && podeAprovar && p.pedido && (
          <div className="gc-accoes">
            {p.pedido.accao === 'anuncio' ? (
              <Alterar
                rotulo="Rever e aplicar"
                pedido={{ accao: 'anuncio', grupo: p.pedido.grupo, campanha: p.pedido.campanha }}
                campos={{ tipo: 'anuncio', titulos: p.pedido.titulos, descricoes: p.pedido.descricoes, url: p.pedido.url, caminho1: p.pedido.caminho1, caminho2: p.pedido.caminho2 }}
                origem={{ relatorio, indice: i }}
              />
            ) : (
              <Alterar rotulo="Pré-visualizar e aplicar" pedido={p.pedido as unknown as Record<string, unknown>} origem={{ relatorio, indice: i }} />
            )}
            <Rejeitar relatorio={relatorio} indice={i} />
          </div>
        )}
      </td>
      <td>{PRIORIDADE[p.prioridade] ?? p.prioridade}</td>
      <td>
        <span className={'ds-tag ' + classe}>{nome}</span>
        {(p.motivo || p.erro) && <div className="gc-sub">{p.erro ?? p.motivo}</div>}
        {p.tratadoPor && p.estado !== 'recusada' && (
          <div className="gc-sub">
            {p.tratadoPor}
            {p.tratadoEm ? ', ' + quando(p.tratadoEm) : ''}
          </div>
        )}
      </td>
    </tr>
  );
}

export default async function Piloto() {
  const [c, estado, relatorios, escrita] = await Promise.all([lerConfigPiloto(), estadoPiloto(), relatoriosRecentes(30), estadoEscrita()]);
  const agora = Date.now();

  return (
    <>
      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Piloto automático
        </h2>
        <p>
          Modo: <strong>{NOME_MODO[c.modo]}</strong>
          {c.modo !== 'desligado' && <> · corre todos os dias às {c.hora} h</>} · objectivo: {textoObjectivo(c)}.
        </p>
        {estado?.erro && <p className="ds-note ds-note--warn">A última volta falhou ({quando(estado.ultimaTentativa)}): {estado.erro}</p>}
        {estado?.ultimaOk && <p className="gc-sub">Última volta: {quando(estado.ultimaOk)}.</p>}
        {!escrita.ligada && (
          <p className="ds-note">
            A escrita não está ligada nesta conta ({escrita.motivo}) O piloto analisa e propõe, mas nada se aplica, nem por ele nem com o botão.
          </p>
        )}
        {escrita.ligada && escrita.teste && <p className="ds-note">Conta de teste da Google: o que se aplica não toca na conta real.</p>}
        <div className="gc-botoes">
          <CorrerAgora pedido={!!c.pedidoEm} />
          {c.modo !== 'desligado' && <Parar />}
          <Link className="ds-btn ds-btn--ghost" href="/definicoes">
            Definições do piloto
          </Link>
        </div>
        {c.modo === 'desligado' && <p className="gc-sub">Desligado, o Correr agora faz uma volta em sombra: analisa e propõe, sem aplicar nada.</p>}
      </div>

      {relatorios.length === 0 && (
        <div className="ds-card">
          <p className="ds-note">
            Ainda não há relatórios. Escolha o modo nas <Link href="/definicoes">Definições</Link> (comece pela sombra) ou carregue em Correr agora.
          </p>
        </div>
      )}

      {relatorios.map((r) => {
        const id = r._id.toHexString();
        const podeAprovar = escrita.ligada && agora - r.em.getTime() < APROVA_ATE_MS && r.conta === escrita.conta;
        const n = r.numeros;
        return (
          <div className="ds-card" key={id}>
            <h2 className="ds-card-title">
              <span className="ds-dot" />
              {r.dia.split('-').reverse().join('/')}
              <span className="ds-tag ds-tag--muted" style={{ marginLeft: 8 }}>
                {NOME_MODO[r.modo]}
              </span>
              {r.teste && (
                <span className="ds-tag ds-tag--warn" style={{ marginLeft: 6 }}>
                  conta de teste
                </span>
              )}
            </h2>
            <p className="gc-sub">
              {quando(r.em)}
              {r.pedidoPor ? ', pedido por ' + r.pedidoPor : ''} · gasto do mês {euros(n.gastoMes)}, a este ritmo {euros(n.projeccao)} (tecto {euros(n.tecto)}) · leads {n.leads7} nos
              últimos 7 dias, {n.leadsAntes7} nos 7 antes{n.conversoesAEntrar ? '' : ' · as conversões não estão a entrar'}
            </p>
            <Paragrafos texto={r.resumo} />

            {r.propostas.length === 0 ? (
              <p className="ds-note">Sem propostas: a IA não viu nada que valesse a pena mudar.</p>
            ) : (
              <div className="ds-scroll">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Proposta</th>
                      <th>Prioridade</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.propostas.map((p, i) => (
                      <Proposta key={i} p={p} i={i} relatorio={id} podeAprovar={podeAprovar} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <details className="gc-detalhes">
              <summary>A análise{r.vigiar.length ? ' e o que vigiar' : ''}</summary>
              <Paragrafos texto={r.situacao} />
              {r.vigiar.length > 0 && (
                <>
                  <p className="ds-label gc-titulo-grupo">A vigiar</p>
                  <ul>
                    {r.vigiar.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                </>
              )}
              <p className="gc-sub">
                {r.ia.modelo}, {Math.round(r.ia.ms / 1000)} s, {r.ia.entrada.toLocaleString('pt-PT')} tokens de entrada e {r.ia.saida.toLocaleString('pt-PT')} de saída (cerca de{' '}
                {r.ia.custoUsd.toLocaleString('pt-PT', { maximumFractionDigits: 2 })} USD) · email: {r.email ?? '—'}
              </p>
            </details>
          </div>
        );
      })}
    </>
  );
}
