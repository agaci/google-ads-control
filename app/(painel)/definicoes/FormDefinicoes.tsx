'use client';

// O formulário das Definições: quem recebe os alertas, o push deste browser, o aviso de teste e os limites da vigia.
// Não importa nada que importe lib/db.ts (só tipos e lib/avisos/config.ts, que é puro).

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { Admin } from '@/lib/auth/utilizadores';
import { LIMITES_TRAVOES, LIMITES_VIGIA, type ConfigAvisos } from '@/lib/avisos/config';

export type Browser = { ref: string; nome: string; aparelho: string; criadoEm: string; ultimoEnvio: string | null; falhas: number; meu: boolean };

type Props = {
  inicial: ConfigAvisos;
  admins: Admin[];
  browsers: Browser[];
  vapid: string;
  temEmail: boolean;
  desligadoNoAmbiente: boolean;
  alterado: string | null;
};

type Mensagem = { tipo: 'ok' | 'erro'; texto: string } | null;
type EstadoPush = { suportado: boolean; permissao: NotificationPermission | 'desconhecida'; subscrito: boolean };

const SW = '/sw-avisos.js';

async function pedir<T = unknown>(url: string, corpo: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const d = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
  return d as T;
}

const motivo = (e: unknown) => (e instanceof Error ? e.message : String(e));

function aparelho() {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const s = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return b + (s ? ' em ' + s : '');
}

const chaveBytes = (b64u: string) => {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

function NumeroVigia({
  rotulo,
  ajuda,
  valor,
  limites,
  sufixo,
  aoMudar,
}: {
  rotulo: string;
  ajuda: string;
  valor: number;
  limites: [number, number];
  sufixo: string;
  aoMudar: (v: number) => void;
}) {
  return (
    <label className="gc-campo">
      <span className="ds-label">{rotulo}</span>
      <span className="gc-campo-linha">
        <input
          className="ds-input"
          type="number"
          min={limites[0]}
          max={limites[1]}
          step="any"
          value={Number.isFinite(valor) ? valor : ''}
          onChange={(e) => aoMudar(e.target.valueAsNumber)}
        />
        <span className="gc-sub">{sufixo}</span>
      </span>
      <small className="gc-sub">{ajuda}</small>
    </label>
  );
}

export default function FormDefinicoes({ inicial, admins, browsers, vapid, temEmail, desligadoNoAmbiente, alterado }: Props) {
  const router = useRouter();
  const [c, setC] = useState<ConfigAvisos>(inicial);
  const [aGravar, setAGravar] = useState(false);
  const [msg, setMsg] = useState<Mensagem>(null);
  const [push, setPush] = useState<EstadoPush>({ suportado: true, permissao: 'desconhecida', subscrito: false });
  const [aMudarPush, setAMudarPush] = useState(false);
  const [msgPush, setMsgPush] = useState<Mensagem>(null);

  const mudou = JSON.stringify(c) !== JSON.stringify(inicial);
  const v = c.vigia;
  const mudarVigia = (k: keyof ConfigAvisos['vigia']) => (n: number) => setC({ ...c, vigia: { ...v, [k]: n } });

  const verPush = useCallback(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return setPush({ suportado: false, permissao: 'denied', subscrito: false });
    }
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    setPush({ suportado: true, permissao: Notification.permission, subscrito: !!sub });
  }, []);
  useEffect(() => {
    verPush().catch(() => {});
  }, [verPush]);

  async function gravar() {
    setAGravar(true);
    setMsg(null);
    try {
      const r = await pedir<{ config: ConfigAvisos }>('/api/definicoes', { config: c });
      setC(r.config);
      setMsg({ tipo: 'ok', texto: 'Definições gravadas. A vigia usa-as na próxima volta (até 15 min).' });
      router.refresh();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: 'Não foi possível gravar: ' + motivo(e) });
    } finally {
      setAGravar(false);
    }
  }

  async function ligarPush() {
    setAMudarPush(true);
    setMsgPush(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setMsgPush({ tipo: 'erro', texto: 'O browser não deu licença para notificações. Muda-se nas definições do site (o cadeado ao lado do endereço).' });
        return;
      }
      await navigator.serviceWorker.register(SW, { scope: '/' });
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBytes(vapid) }));
      await pedir('/api/avisos', { accao: 'subscrever', subscricao: sub.toJSON(), aparelho: aparelho() });
      setMsgPush({ tipo: 'ok', texto: 'Este browser passa a receber os alertas.' });
    } catch (e) {
      setMsgPush({ tipo: 'erro', texto: 'Não foi possível ligar os avisos neste browser: ' + motivo(e) });
    } finally {
      setAMudarPush(false);
      await verPush().catch(() => {});
      router.refresh();
    }
  }

  async function desligarPush() {
    setAMudarPush(true);
    setMsgPush(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await pedir('/api/avisos', { accao: 'cancelar', endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setMsgPush({ tipo: 'ok', texto: 'Este browser deixa de receber os alertas.' });
    } catch (e) {
      setMsgPush({ tipo: 'erro', texto: 'Não foi possível desligar: ' + motivo(e) });
    } finally {
      setAMudarPush(false);
      await verPush().catch(() => {});
      router.refresh();
    }
  }

  async function tirar(ref: string) {
    setMsgPush(null);
    try {
      await pedir('/api/avisos', { accao: 'tirar', ref });
      router.refresh();
    } catch (e) {
      setMsgPush({ tipo: 'erro', texto: 'Não foi possível tirar: ' + motivo(e) });
    }
  }

  async function teste() {
    setAMudarPush(true);
    setMsgPush(null);
    try {
      const { resultado: r } = await pedir<{ resultado: { email: string; emails: number; browsers: number; push: { enviados: number; falhados: number; expirados: number } } }>(
        '/api/avisos',
        { accao: 'teste' },
      );
      const partes = [
        r.emails ? (r.email === 'enviado' ? 'email enviado' : r.email === 'registado' ? 'email só no registo (sem MAIL_URL)' : 'email: ' + r.email) : 'sem email',
        r.browsers ? r.push.enviados + ' push enviados' + (r.push.falhados ? ', ' + r.push.falhados + ' falhados' : '') : 'nenhum browser seu com push',
      ];
      setMsgPush({ tipo: r.email.startsWith('falhou') || r.push.falhados ? 'erro' : 'ok', texto: 'Aviso de teste: ' + partes.join('; ') + '.' });
    } catch (e) {
      setMsgPush({ tipo: 'erro', texto: 'O aviso de teste falhou: ' + motivo(e) });
    } finally {
      setAMudarPush(false);
      router.refresh();
    }
  }

  const caixa = (marcado: boolean, aoMudar: (v: boolean) => void, texto: React.ReactNode, ajuda?: string, chave?: string) => (
    <label className="gc-escolha" key={chave}>
      <input type="checkbox" checked={marcado} onChange={(e) => aoMudar(e.target.checked)} />
      <span>
        {texto}
        {ajuda && <small className="gc-sub">{ajuda}</small>}
      </span>
    </label>
  );

  return (
    <>
      {desligadoNoAmbiente && (
        <p className="ds-note ds-note--warn">Neste servidor o envio está desligado no ambiente (AVISOS_ENVIO=desligado): os alertas ficam só no ecrã.</p>
      )}

      <div className="ds-grid">
        <div className="ds-col-6">
          <div className="ds-card">
            <h2 className="ds-card-title">
              <span className="ds-dot" />
              Quem recebe os alertas
            </h2>
            {caixa(c.ligado, (x) => setC({ ...c, ligado: x }), <b>Enviar os alertas</b>, 'Desligado, os alertas ficam só no ecrã (Visão geral e Conversões).')}

            <p className="ds-label gc-titulo-grupo">Por email</p>
            {!temEmail && (
              <p className="ds-note ds-note--warn">
                Este servidor não tem MAIL_URL: os emails ficam só no registo do worker. No servidor, põe-se o mesmo valor da Yourbox.
              </p>
            )}
            {admins.length === 0 ? (
              <p className="ds-note">Não há administradores da Yourbox com email.</p>
            ) : (
              admins.map((a) =>
                caixa(
                  c.emails.includes(a.id),
                  (x) => setC({ ...c, emails: x ? [...c.emails, a.id] : c.emails.filter((id) => id !== a.id) }),
                  <>
                    {a.nome || a.email} {a.nome && <small className="gc-sub-inline">{a.email}</small>}
                  </>,
                  undefined,
                  a.id,
                ),
              )
            )}

            <p className="ds-label gc-titulo-grupo">Quando</p>
            {caixa(c.push, (x) => setC({ ...c, push: x }), 'Mandar também push aos browsers da lista ao lado')}
            {caixa(c.avisarFecho, (x) => setC({ ...c, avisarFecho: x }), 'Avisar quando um alerta se resolve')}
            <NumeroVigia
              rotulo="Lembrar os alertas críticos por resolver"
              ajuda="De quantas em quantas horas se volta a avisar de um alerta crítico que continua aberto. 0: nunca."
              valor={c.lembrarHoras}
              limites={[0, 168]}
              sufixo="horas"
              aoMudar={(n) => setC({ ...c, lembrarHoras: n })}
            />
          </div>
        </div>

        <div className="ds-col-6">
          <div className="ds-card">
            <h2 className="ds-card-title">
              <span className="ds-dot" />
              Push neste browser
            </h2>
            {!push.suportado ? (
              <p className="ds-note">Este browser não aceita notificações push.</p>
            ) : (
              <p className="gc-botoes">
                {push.subscrito ? (
                  <button className="ds-btn ds-btn--ghost" onClick={desligarPush} disabled={aMudarPush}>
                    Deixar de receber neste browser
                  </button>
                ) : (
                  <button className="ds-btn ds-btn--save" onClick={ligarPush} disabled={aMudarPush}>
                    Receber os alertas neste browser
                  </button>
                )}
                <button className="ds-btn ds-btn--ghost" onClick={teste} disabled={aMudarPush}>
                  Enviar um aviso de teste
                </button>
              </p>
            )}
            {push.permissao === 'denied' && push.suportado && (
              <p className="ds-note ds-note--warn">As notificações deste site estão bloqueadas no browser. Muda-se no cadeado ao lado do endereço.</p>
            )}
            {msgPush && <p className={msgPush.tipo === 'ok' ? 'ds-note' : 'ds-erro'}>{msgPush.texto}</p>}
            <p className="ds-note">O aviso de teste vai só para si: para o seu email e para os seus browsers com push.</p>

            <p className="ds-label gc-titulo-grupo">Browsers que recebem</p>
            {browsers.length === 0 ? (
              <p className="ds-note">Nenhum ainda.</p>
            ) : (
              <ul className="gc-alertas-lista">
                {browsers.map((b) => (
                  <li key={b.ref} className="gc-alerta">
                    <div style={{ flex: 1 }}>
                      <b>{b.nome}</b> <span className="gc-sub-inline">{b.aparelho}</span>
                      <small>
                        Desde {b.criadoEm}
                        {b.ultimoEnvio ? ' · último aviso ' + b.ultimoEnvio : ''}
                        {b.falhas ? ' · ' + b.falhas + ' falhas seguidas' : ''}
                      </small>
                    </div>
                    <button className="ds-btn ds-btn--ghost gc-btn-pequeno" onClick={() => tirar(b.ref)} title="Deixa de receber os alertas">
                      Tirar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Limites da vigia
        </h2>
        <div className="gc-campos">
          <NumeroVigia
            rotulo="Cliques para um dia contar"
            ajuda="Os dias com menos cliques (fins-de-semana) ficam fora das regras das conversões."
            valor={v.minCliques}
            limites={LIMITES_VIGIA.minCliques}
            sufixo="cliques"
            aoMudar={mudarVigia('minCliques')}
          />
          <NumeroVigia
            rotulo="Conversões abaixo do habitual"
            ajuda="Aviso quando os últimos 3 dias úteis ficam abaixo desta parte da taxa habitual."
            valor={Math.round(v.quedaTaxa * 100)}
            limites={[LIMITES_VIGIA.quedaTaxa[0] * 100, LIMITES_VIGIA.quedaTaxa[1] * 100]}
            sufixo="% da habitual"
            aoMudar={(n) => mudarVigia('quedaTaxa')(n / 100)}
          />
          <NumeroVigia
            rotulo="Sem carregamento da Google"
            ajuda="Alarme se a Google não registar um carregamento há mais do que isto. Tem de cobrir o fim-de-semana."
            valor={v.horasSemCarregamento}
            limites={LIMITES_VIGIA.horasSemCarregamento}
            sufixo="horas"
            aoMudar={mudarVigia('horasSemCarregamento')}
          />
          <NumeroVigia
            rotulo="Sem pedido ao ficheiro do CSV"
            ajuda="Alarme se a Programação não for buscar o ficheiro ao dashboard de leads há mais do que isto."
            valor={v.horasSemPedidoCsv}
            limites={LIMITES_VIGIA.horasSemPedidoCsv}
            sufixo="horas"
            aoMudar={mudarVigia('horasSemPedidoCsv')}
          />
          <NumeroVigia
            rotulo="Sincronização parada"
            ajuda="Aviso se não houver uma leitura boa da Google há mais do que isto."
            valor={v.horasSemSync}
            limites={LIMITES_VIGIA.horasSemSync}
            sufixo="horas"
            aoMudar={mudarVigia('horasSemSync')}
          />
        </div>
      </div>

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Travões das alterações
        </h2>
        <div className="gc-campos">
          <NumeroVigia
            rotulo="Orçamento máximo por dia"
            ajuda="A app recusa pôr um orçamento diário acima disto numa campanha."
            valor={c.travoes.orcamentoMax}
            limites={LIMITES_TRAVOES.orcamentoMax}
            sufixo="€"
            aoMudar={(n) => setC({ ...c, travoes: { ...c.travoes, orcamentoMax: n } })}
          />
          <NumeroVigia
            rotulo="Subida que pede segunda confirmação"
            ajuda="Uma subida de orçamento acima desta percentagem pede uma segunda confirmação."
            valor={c.travoes.subidaPct}
            limites={LIMITES_TRAVOES.subidaPct}
            sufixo="%"
            aoMudar={(n) => setC({ ...c, travoes: { ...c.travoes, subidaPct: n } })}
          />
          <NumeroVigia
            rotulo="CPC máximo de uma palavra-chave"
            ajuda="A app recusa pôr um CPC máximo acima disto numa palavra-chave (só nas campanhas com licitação manual). A mesma percentagem de cima pede a segunda confirmação."
            valor={c.travoes.cpcMax}
            limites={LIMITES_TRAVOES.cpcMax}
            sufixo="€"
            aoMudar={(n) => setC({ ...c, travoes: { ...c.travoes, cpcMax: n } })}
          />
        </div>
        <p className="ds-note">A estratégia e os alvos de licitação (CPA, ROAS) não se mudam pela app: só no Google Ads, e nunca com as conversões a falhar.</p>
      </div>

      <div className="ds-card gc-gravar">
        <button className="ds-btn ds-btn--save" onClick={gravar} disabled={aGravar || !mudou}>
          {aGravar ? 'A gravar…' : 'Gravar as definições'}
        </button>
        {mudou && !aGravar && (
          <button className="ds-btn ds-btn--ghost" onClick={() => setC(inicial)}>
            Desfazer
          </button>
        )}
        {msg ? <span className={msg.tipo === 'ok' ? 'gc-sub' : 'ds-erro'}>{msg.texto}</span> : alterado && <span className="gc-sub">Última alteração: {alterado}</span>}
      </div>
    </>
  );
}
