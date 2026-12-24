'use client';

// Um botão de alteração (fase 2) e a janela dela: (os campos, se houver) → pré-visualizar → o antes e o depois, os
// avisos e, se for preciso, a segunda confirmação → aplicar. Fala com /api/escritas. Não importa nada que importe
// lib/db.ts.

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

type Linha = { campo: string; antes: string; depois: string };
type Previsao = { id: string; titulo: string; linhas: Linha[]; avisos: string[]; confirmarTambem: string | null; teste: boolean };

export type Campos =
  | { tipo: 'nenhum' }
  | { tipo: 'orcamento'; euros: number }
  | { tipo: 'negativa'; texto: string; grupos: { id: string; nome: string }[] }
  | { tipo: 'palavra'; texto: string; grupos: { id: string; nome: string }[] };

type Props = {
  rotulo: string;
  /** O pedido, sem os campos que a pessoa escolhe na janela. */
  pedido: Record<string, string>;
  campos?: Campos;
  perigo?: boolean;
};

async function pedir<T>(corpo: unknown): Promise<T> {
  const r = await fetch('/api/escritas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const d = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
  return d as T;
}

export default function Alterar({ rotulo, pedido, campos = { tipo: 'nenhum' }, perigo = false }: Props) {
  const router = useRouter();
  const janela = useRef<HTMLDialogElement>(null);
  const [passo, setPasso] = useState<'campos' | 'a prever' | 'previsto' | 'a aplicar' | 'feito'>('campos');
  const [erro, setErro] = useState('');
  const [previsao, setPrevisao] = useState<Previsao | null>(null);
  const [feito, setFeito] = useState('');
  const [segunda, setSegunda] = useState(false);
  // Os campos da janela.
  const [euros, setEuros] = useState(campos.tipo === 'orcamento' ? String(campos.euros) : '');
  const [texto, setTexto] = useState(campos.tipo === 'negativa' || campos.tipo === 'palavra' ? campos.texto : '');
  const [corresp, setCorresp] = useState('EXACT');
  const [nivel, setNivel] = useState('campanha');
  const grupos = campos.tipo === 'negativa' || campos.tipo === 'palavra' ? campos.grupos : [];
  const [grupo, setGrupo] = useState(grupos[0]?.id ?? '');

  function abrir() {
    setPasso('campos');
    setErro('');
    setPrevisao(null);
    setSegunda(false);
    janela.current?.showModal();
    if (campos.tipo === 'nenhum') void preverAgora();
  }

  function fechar() {
    janela.current?.close();
    if (passo === 'feito') router.refresh();
  }

  function pedidoCompleto(): Record<string, unknown> {
    if (campos.tipo === 'orcamento') return { ...pedido, euros };
    if (campos.tipo === 'negativa') return { ...pedido, texto, correspondencia: corresp, nivel, ...(nivel === 'grupo' ? { grupo } : {}) };
    if (campos.tipo === 'palavra') return { ...pedido, texto, correspondencia: corresp, grupo };
    return pedido;
  }

  async function preverAgora() {
    setPasso('a prever');
    setErro('');
    try {
      const r = await pedir<{ previsao: Previsao }>({ passo: 'prever', pedido: pedidoCompleto() });
      setPrevisao(r.previsao);
      setPasso('previsto');
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
      setPasso('campos');
    }
  }

  async function aplicarAgora() {
    if (!previsao) return;
    setPasso('a aplicar');
    setErro('');
    try {
      const r = await pedir<{ titulo: string }>({ passo: 'aplicar', id: previsao.id, confirmouTambem: segunda });
      setFeito(r.titulo);
      setPasso('feito');
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
      setPasso('previsto');
    }
  }

  const corresps = (
    <label className="gc-campo">
      <span className="ds-label">Correspondência</span>
      <select className="ds-select" value={corresp} onChange={(e) => setCorresp(e.target.value)}>
        <option value="EXACT">Exacta: [{texto}]</option>
        <option value="PHRASE">Frase: &quot;{texto}&quot;</option>
        <option value="BROAD">Ampla: {texto}</option>
      </select>
    </label>
  );

  return (
    <>
      <button type="button" className={'ds-btn ds-btn--ghost gc-btn-pequeno' + (perigo ? ' gc-btn-perigo' : '')} onClick={abrir}>
        {rotulo}
      </button>
      <dialog ref={janela} className="gc-janela" onClose={() => passo === 'feito' && router.refresh()}>
        <div className="ds-card">
          {passo === 'feito' ? (
            <>
              <h2 className="ds-card-title">
                <span className="ds-dot" />
                Feito
              </h2>
              <p>{feito}.</p>
              <p className="ds-note">Ficou no registo (Histórico de alterações, &quot;Feitas por esta app&quot;).</p>
              <p className="gc-botoes">
                <button type="button" className="ds-btn ds-btn--save" onClick={fechar}>
                  Fechar
                </button>
              </p>
            </>
          ) : (
            <>
              <h2 className="ds-card-title">
                <span className="ds-dot" />
                {previsao?.titulo ?? rotulo}
              </h2>

              {passo === 'campos' && campos.tipo !== 'nenhum' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void preverAgora();
                  }}
                >
                  {campos.tipo === 'orcamento' && (
                    <label className="gc-campo">
                      <span className="ds-label">Orçamento por dia (agora {campos.euros.toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' })})</span>
                      <span className="gc-campo-linha">
                        <input className="ds-input" type="number" min={1} step="0.01" value={euros} onChange={(e) => setEuros(e.target.value)} required autoFocus />
                        <span className="gc-sub">€</span>
                      </span>
                    </label>
                  )}
                  {(campos.tipo === 'negativa' || campos.tipo === 'palavra') && (
                    <>
                      <label className="gc-campo">
                        <span className="ds-label">{campos.tipo === 'negativa' ? 'Palavra negativa' : 'Palavra-chave'}</span>
                        <input className="ds-input" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={80} required autoFocus />
                      </label>
                      {corresps}
                      {campos.tipo === 'negativa' && (
                        <label className="gc-campo">
                          <span className="ds-label">Onde</span>
                          <select className="ds-select" value={nivel} onChange={(e) => setNivel(e.target.value)}>
                            <option value="campanha">Na campanha inteira</option>
                            {grupos.length > 0 && <option value="grupo">Só num grupo de anúncios</option>}
                          </select>
                        </label>
                      )}
                      {(campos.tipo === 'palavra' || nivel === 'grupo') && grupos.length > 0 && (
                        <label className="gc-campo">
                          <span className="ds-label">Grupo de anúncios</span>
                          <select className="ds-select" value={grupo} onChange={(e) => setGrupo(e.target.value)}>
                            {grupos.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.nome}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                  <p className="gc-botoes" style={{ marginTop: 16 }}>
                    <button type="submit" className="ds-btn ds-btn--save">
                      Pré-visualizar
                    </button>
                    <button type="button" className="ds-btn ds-btn--ghost" onClick={fechar}>
                      Cancelar
                    </button>
                  </p>
                </form>
              )}

              {passo === 'a prever' && <p className="ds-note">A pedir à Google para validar, sem aplicar…</p>}

              {(passo === 'previsto' || passo === 'a aplicar') && previsao && (
                <>
                  <table className="ds-table">
                    <thead>
                      <tr>
                        <th />
                        <th>Agora</th>
                        <th>Depois</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previsao.linhas.map((l) => (
                        <tr key={l.campo}>
                          <td className="gc-sub">{l.campo}</td>
                          <td>{l.antes}</td>
                          <td>
                            <b>{l.depois}</b>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="ds-note">
                    A Google validou a alteração e ainda não a aplicou.{' '}
                    {previsao.teste ? 'É a conta de TESTE: nada toca na conta real.' : <b className="gc-mau">Atenção: é a conta REAL.</b>}
                  </p>
                  {previsao.avisos.map((a) => (
                    <p key={a} className="ds-note ds-note--warn">
                      {a}
                    </p>
                  ))}
                  {previsao.confirmarTambem && (
                    <label className="gc-escolha">
                      <input type="checkbox" checked={segunda} onChange={(e) => setSegunda(e.target.checked)} />
                      <span>
                        <b>{previsao.confirmarTambem}</b>
                      </span>
                    </label>
                  )}
                  <p className="gc-botoes" style={{ marginTop: 16 }}>
                    <button
                      type="button"
                      className="ds-btn ds-btn--save"
                      onClick={aplicarAgora}
                      disabled={passo === 'a aplicar' || (!!previsao.confirmarTambem && !segunda)}
                    >
                      {passo === 'a aplicar' ? 'A aplicar…' : 'Confirmar e aplicar'}
                    </button>
                    <button type="button" className="ds-btn ds-btn--ghost" onClick={fechar} disabled={passo === 'a aplicar'}>
                      Cancelar
                    </button>
                  </p>
                  <p className="gc-sub">A pré-visualização vale 10 minutos. Antes de aplicar, a app confirma que nada mudou entretanto.</p>
                </>
              )}

              {erro && <p className="ds-erro">{erro}</p>}
              {erro && passo === 'campos' && campos.tipo === 'nenhum' && (
                <p className="gc-botoes" style={{ marginTop: 16 }}>
                  <button type="button" className="ds-btn ds-btn--ghost" onClick={fechar}>
                    Fechar
                  </button>
                </p>
              )}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
