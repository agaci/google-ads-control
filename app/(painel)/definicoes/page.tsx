// Definições: quem recebe os alertas da vigia (email e push), quando, e os limites das regras. O formulário é do browser
// (FormDefinicoes.tsx); o que vem da BD é lido aqui.

import { adminActual } from '@/lib/auth/pedido';
import { emailConfigurado } from '@/lib/avisos/email';
import { administradores, chavesVapid, lerConfig, refDe, subscricoes, ultimosEnvios } from '@/lib/avisos/servidor';
import { quando } from '@/lib/tempo';
import { DIAS_ANTES_DE_SOZINHO } from '@/lib/piloto/config';
import { lerConfigPiloto, primeiroRelatorioEnsaiado } from '@/lib/piloto/relatorios';
import FormDefinicoes, { type Browser } from './FormDefinicoes';
import FormPiloto from './FormPiloto';

export const metadata = { title: 'Definições' };

const DESTINO_EMAIL: Record<string, string> = { enviado: 'enviado', registado: 'só no registo (sem MAIL_URL)', nenhum: '—' };

export default async function Definicoes() {
  const [admin, config, admins, subs, envios, vapid, piloto, primeiro] = await Promise.all([
    adminActual(),
    lerConfig(),
    administradores(),
    subscricoes(),
    ultimosEnvios(10),
    chavesVapid(),
    lerConfigPiloto(),
    primeiroRelatorioEnsaiado(),
  ]);
  const { alteradoEm: pAlteradoEm, alteradoPor: pAlteradoPor, pedidoEm: _p, pedidoPor: _q, ...pilotoInicial } = piloto;
  const abre = primeiro ? new Date(primeiro.getTime() + DIAS_ANTES_DE_SOZINHO * 86_400_000) : null;
  const sozinhoAbre = abre && abre <= new Date() ? null : abre ? abre.toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' }) : '';
  const browsers: Browser[] = subs.map((s) => ({
    ref: refDe(s.endpoint),
    nome: s.nome,
    aparelho: s.aparelho,
    criadoEm: quando(s.criadoEm),
    ultimoEnvio: s.ultimoEnvio ? quando(s.ultimoEnvio) : null,
    falhas: s.falhas ?? 0,
    meu: s.userId === admin?.id,
  }));
  const { alteradoEm, alteradoPor, ...inicial } = config;

  return (
    <>
      <FormDefinicoes
        inicial={inicial}
        admins={admins}
        browsers={browsers}
        vapid={vapid.publica}
        temEmail={emailConfigurado()}
        desligadoNoAmbiente={process.env.AVISOS_ENVIO === 'desligado'}
        alterado={alteradoEm ? quando(alteradoEm) + (alteradoPor ? ', por ' + alteradoPor : '') : null}
      />

      <FormPiloto
        inicial={pilotoInicial}
        sozinhoAbre={sozinhoAbre}
        alterado={pAlteradoEm ? quando(pAlteradoEm) + (pAlteradoPor ? ', por ' + pAlteradoPor : '') : null}
      />

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Últimos envios
        </h2>
        {envios.length === 0 ? (
          <p className="ds-note">Ainda nenhum. Os alertas saem quando a vigia abre um (ou o lembra, ou ele se resolve).</p>
        ) : (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Assunto</th>
                  <th>Email</th>
                  <th>Push</th>
                </tr>
              </thead>
              <tbody>
                {envios.map((e) => (
                  <tr key={e.em.toISOString() + e.assunto}>
                    <td>{quando(e.em)}</td>
                    <td>
                      {e.assunto.replace(/^\[YOURBOX-ADS\] /, '')}
                      {e.tipo === 'teste' && <span className="ds-tag ds-tag--muted" style={{ marginLeft: 6 }}>teste</span>}
                    </td>
                    <td>
                      {e.emails ? e.emails + (e.emails === 1 ? ' pessoa' : ' pessoas') + ', ' : ''}
                      {e.email.startsWith('falhou') ? <span className="gc-mau">{e.email}</span> : (DESTINO_EMAIL[e.email] ?? e.email)}
                    </td>
                    <td>
                      {e.browsers
                        ? e.push.enviados + ' enviados' + (e.push.falhados ? ', ' + e.push.falhados + ' falhados' : '') + (e.push.expirados ? ', ' + e.push.expirados + ' expirados' : '')
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
