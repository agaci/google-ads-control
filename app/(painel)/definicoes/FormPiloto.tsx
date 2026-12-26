'use client';

// As Definições do piloto automático: o modo, o objectivo, o tecto do mês e os limites do modo sozinho. Grava em
// /api/piloto. Não importa nada que importe lib/db.ts (só lib/piloto/config.ts, que é puro).

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DIAS_ANTES_DE_SOZINHO, LIMITES_PILOTO, MODOS, type ConfigPiloto } from '@/lib/piloto/config';

type Props = {
  inicial: ConfigPiloto;
  alterado: string | null;
  /** Quando abre o modo sozinho (dd/mm/aaaa; vazio: ainda não há relatórios em sombra ou aprovação), ou null se já abriu. */
  sozinhoAbre: string | null;
};

function Numero({ rotulo, ajuda, valor, limites, sufixo, aoMudar }: { rotulo: string; ajuda: string; valor: number; limites: readonly [number, number]; sufixo: string; aoMudar: (v: number) => void }) {
  return (
    <label className="gc-campo">
      <span className="ds-label">{rotulo}</span>
      <span className="gc-campo-linha">
        <input className="ds-input" type="number" min={limites[0]} max={limites[1]} step="1" value={Number.isFinite(valor) ? valor : ''} onChange={(e) => aoMudar(e.target.valueAsNumber)} />
        <span className="gc-sub">{sufixo}</span>
      </span>
      <small className="gc-sub">{ajuda}</small>
    </label>
  );
}

export default function FormPiloto({ inicial, alterado, sozinhoAbre }: Props) {
  const router = useRouter();
  const [c, setC] = useState<ConfigPiloto>(inicial);
  const [aGravar, setAGravar] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const mudou = JSON.stringify(c) !== JSON.stringify(inicial);

  async function gravar() {
    setAGravar(true);
    setMsg(null);
    try {
      const r = await fetch('/api/piloto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accao: 'definicoes', config: c }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string; config?: ConfigPiloto };
      if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
      if (d.config) setC(d.config);
      setMsg({ tipo: 'ok', texto: 'Gravado. O piloto usa-as na próxima volta.' });
      router.refresh();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: 'Não foi possível gravar: ' + (e instanceof Error ? e.message : String(e)) });
    } finally {
      setAGravar(false);
    }
  }

  return (
    <div className="ds-card">
      <h2 className="ds-card-title">
        <span className="ds-dot" />
        Piloto automático
      </h2>
      <p className="ds-note">
        Todos os dias, a IA lê os resultados (custo, leads, clientes, margem), decide o que mudar e escreve um relatório com o que mudou e porquê. Os relatórios ficam em{' '}
        <Link href="/piloto">Piloto</Link> e vão por email a quem recebe os alertas.
      </p>

      <p className="ds-label gc-titulo-grupo">Modo</p>
      {MODOS.map((m) => {
        const fechado = m.valor === 'sozinho' && sozinhoAbre !== null && inicial.modo !== 'sozinho';
        return (
          <label className="gc-escolha" key={m.valor}>
            <input type="radio" name="modo-piloto" checked={c.modo === m.valor} disabled={fechado} onChange={() => setC({ ...c, modo: m.valor })} />
            <span>
              {m.nome}
              <small className="gc-sub">
                {m.texto}
                {fechado &&
                  (sozinhoAbre
                    ? ' Abre a ' + sozinhoAbre + ' (' + DIAS_ANTES_DE_SOZINHO + ' dias de relatórios em sombra ou aprovação).'
                    : ' Abre ' + DIAS_ANTES_DE_SOZINHO + ' dias depois do primeiro relatório em sombra ou aprovação.')}
              </small>
            </span>
          </label>
        );
      })}

      <p className="ds-label gc-titulo-grupo">Objectivo</p>
      <label className="gc-escolha">
        <input type="radio" name="objectivo-piloto" checked={c.objectivo === 'margem'} onChange={() => setC({ ...c, objectivo: 'margem' })} />
        <span>
          A maior margem possível, sem passar o tecto do mês
          <small className="gc-sub">Põe o dinheiro onde os clientes deixam mais margem, até ao tecto.</small>
        </span>
      </label>
      <label className="gc-escolha">
        <input type="radio" name="objectivo-piloto" checked={c.objectivo === 'clientes'} onChange={() => setC({ ...c, objectivo: 'clientes' })} />
        <span>
          Um número de clientes novos por mês, a um custo máximo cada
          <small className="gc-sub">Procura os clientes novos mais baratos, também sem passar o tecto.</small>
        </span>
      </label>

      <div className="gc-campos">
        <Numero rotulo="Tecto do gasto por mês" ajuda="Nunca se passa: o piloto recusa o que levasse o mês acima disto." valor={c.tectoMensal} limites={LIMITES_PILOTO.tectoMensal} sufixo="€" aoMudar={(n) => setC({ ...c, tectoMensal: n })} />
        {c.objectivo === 'clientes' && (
          <>
            <Numero rotulo="Clientes novos por mês" ajuda="O objectivo de clientes novos (com serviços) por mês." valor={c.clientesMes} limites={LIMITES_PILOTO.clientesMes} sufixo="clientes" aoMudar={(n) => setC({ ...c, clientesMes: n })} />
            <Numero rotulo="Custo máximo por cliente novo" ajuda="O que se aceita gastar em anúncios por cada cliente novo." valor={c.custoMaxCliente} limites={LIMITES_PILOTO.custoMaxCliente} sufixo="€" aoMudar={(n) => setC({ ...c, custoMaxCliente: n })} />
          </>
        )}
        <Numero rotulo="Hora a que corre" ajuda="Uma vez por dia, a esta hora de Lisboa (com os dados de ontem já fechados)." valor={c.hora} limites={LIMITES_PILOTO.hora} sufixo="h" aoMudar={(n) => setC({ ...c, hora: n })} />
      </div>

      <p className="ds-label gc-titulo-grupo">Limites do modo sozinho</p>
      <div className="gc-campos">
        <Numero rotulo="Alterações por dia, no máximo" ajuda="As que passarem disto ficam à espera de aprovação." valor={c.maxAlteracoesDia} limites={LIMITES_PILOTO.maxAlteracoesDia} sufixo="por dia" aoMudar={(n) => setC({ ...c, maxAlteracoesDia: n })} />
        <Numero rotulo="Maior mudança num dia" ajuda="De um orçamento ou de um CPC, para cima ou para baixo. Acima disto, pede aprovação." valor={c.maxMudancaPct} limites={LIMITES_PILOTO.maxMudancaPct} sufixo="%" aoMudar={(n) => setC({ ...c, maxMudancaPct: n })} />
      </div>
      <p className="ds-note">
        Sozinho, o piloto só pausa e activa palavras-chave, junta negativas e palavras-chave (sem correspondência ampla) e muda orçamentos e CPC dentro destes limites. Tudo o resto
        (horários, zonas, campanhas, grupos, anúncios, remover) espera sempre por uma pessoa. Se as leads caírem, não aplica nada sozinho. Os travões das alterações valem também para ele.
      </p>

      <label className="gc-campo">
        <span className="ds-label">Notas para a IA</span>
        <textarea
          className="ds-input"
          rows={4}
          maxLength={2000}
          value={c.notas}
          placeholder="O que os números não dizem: épocas fortes, serviços a promover, zonas a evitar, campanhas a não tocar…"
          onChange={(e) => setC({ ...c, notas: e.target.value })}
        />
      </label>

      <div className="gc-gravar">
        <button className="ds-btn ds-btn--save" onClick={gravar} disabled={aGravar || !mudou}>
          {aGravar ? 'A gravar…' : 'Gravar o piloto'}
        </button>
        {mudou && !aGravar && (
          <button className="ds-btn ds-btn--ghost" onClick={() => setC(inicial)}>
            Desfazer
          </button>
        )}
        {msg ? <span className={msg.tipo === 'ok' ? 'gc-sub' : 'ds-erro'}>{msg.texto}</span> : alterado && <span className="gc-sub">Última alteração: {alterado}</span>}
      </div>
    </div>
  );
}
