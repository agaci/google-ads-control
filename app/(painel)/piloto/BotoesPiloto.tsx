'use client';

// Os botões do ecrã Piloto: Correr agora, Parar e Rejeitar uma proposta. Falam com /api/piloto. Aprovar uma proposta
// é o botão normal das alterações (Alterar, com a origem). Não importa nada que importe lib/db.ts.

import { useRouter } from 'next/navigation';
import { useState } from 'react';

async function pedir(corpo: unknown): Promise<void> {
  const r = await fetch('/api/piloto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const d = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
}

function Botao({ rotulo, aFazer, corpo, classe, confirmar }: { rotulo: string; aFazer: string; corpo: unknown; classe: string; confirmar?: string }) {
  const router = useRouter();
  const [a, setA] = useState(false);
  const [erro, setErro] = useState('');
  return (
    <>
      <button
        className={'ds-btn ' + classe}
        disabled={a}
        onClick={async () => {
          if (confirmar && !window.confirm(confirmar)) return;
          setA(true);
          setErro('');
          try {
            await pedir(corpo);
            router.refresh();
          } catch (e) {
            setErro(e instanceof Error ? e.message : String(e));
          } finally {
            setA(false);
          }
        }}
      >
        {a ? aFazer : rotulo}
      </button>
      {erro && <span className="ds-erro">{erro}</span>}
    </>
  );
}

export function CorrerAgora({ pedido }: { pedido: boolean }) {
  if (pedido) return <span className="gc-sub">Volta pedida: o worker faz a análise no próximo minuto (leva uns minutos).</span>;
  return <Botao rotulo="Correr agora" aFazer="A pedir…" corpo={{ accao: 'correr' }} classe="ds-btn--ghost" />;
}

export function Parar() {
  return (
    <Botao
      rotulo="Parar o piloto"
      aFazer="A parar…"
      corpo={{ accao: 'parar' }}
      classe="ds-btn--ghost gc-btn-perigo"
      confirmar="Parar o piloto? O modo passa a Desligado: deixa de analisar e de aplicar. Volta-se a ligar nas Definições."
    />
  );
}

export function Rejeitar({ relatorio, indice }: { relatorio: string; indice: number }) {
  return <Botao rotulo="Rejeitar" aFazer="…" corpo={{ accao: 'rejeitar', relatorio, indice }} classe="ds-btn--ghost gc-btn-pequeno" />;
}
