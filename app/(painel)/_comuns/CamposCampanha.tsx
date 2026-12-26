'use client';

// Os campos das alterações de uma campanha (fase 4), dentro da janela do Alterar: o horário (um intervalo por dia, ou
// sempre) e as zonas (as que mostram e as excluídas, escolhidas pelo nome da lista da Google). Não importa nada que
// importe lib/db.ts: só o módulo puro dos critérios.

import { useEffect, useState } from 'react';
import { DIAS, NOME_DIA, NOME_TIPO_GEO, type Dia, type Intervalo } from '@/lib/sync/criterios';

// ---------- O horário ----------

export type LinhaDia = { dia: Dia; ligado: boolean; de: number; ate: number; varios: boolean };

/** As linhas do formulário a partir do horário de agora (sem horário: tudo desligado, com 8–20 sugerido). */
export function linhasDoHorario(intervalos: Intervalo[]): LinhaDia[] {
  return DIAS.map((dia) => {
    const doDia = intervalos.filter((i) => i.dia === dia).sort((a, b) => a.de - b.de);
    return doDia.length ? { dia, ligado: true, de: doDia[0].de, ate: doDia[0].ate, varios: doDia.length > 1 } : { dia, ligado: false, de: 8, ate: 20, varios: false };
  });
}

const HORAS = Array.from({ length: 25 }, (_, h) => h);
const hh = (h: number) => String(h).padStart(2, '0') + ':00';

export function CamposHorario({
  sempre,
  setSempre,
  linhas,
  setLinhas,
}: {
  sempre: boolean;
  setSempre: (v: boolean) => void;
  linhas: LinhaDia[];
  setLinhas: (v: LinhaDia[]) => void;
}) {
  const mudar = (i: number, m: Partial<LinhaDia>) => setLinhas(linhas.map((l, j) => (j === i ? { ...l, ...m, varios: false } : l)));
  return (
    <>
      <label className="gc-escolha">
        <input type="checkbox" checked={sempre} onChange={(e) => setSempre(e.target.checked)} />
        <span>Sempre: todos os dias, a toda a hora (sem horário)</span>
      </label>
      {!sempre && (
        <table className="ds-table gc-tabela-horario">
          <tbody>
            {linhas.map((l, i) => (
              <tr key={l.dia}>
                <td>
                  <label className="gc-escolha">
                    <input type="checkbox" checked={l.ligado} onChange={(e) => mudar(i, { ligado: e.target.checked })} />
                    <span>{NOME_DIA[l.dia]}</span>
                  </label>
                </td>
                <td>
                  <select className="ds-select" value={l.de} disabled={!l.ligado} onChange={(e) => mudar(i, { de: Number(e.target.value) })} aria-label={'Início, ' + NOME_DIA[l.dia]}>
                    {HORAS.slice(0, 24).map((h) => (
                      <option key={h} value={h}>
                        {hh(h)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select className="ds-select" value={l.ate} disabled={!l.ligado} onChange={(e) => mudar(i, { ate: Number(e.target.value) })} aria-label={'Fim, ' + NOME_DIA[l.dia]}>
                    {HORAS.slice(1).map((h) => (
                      <option key={h} value={h}>
                        {hh(h)}
                      </option>
                    ))}
                  </select>
                  {l.varios && <div className="gc-sub">Tinha vários intervalos: fica só este.</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---------- As zonas ----------

export type Zona = { id: string; nome: string };
type ZonaGoogle = { id: string; nome: string; completo: string; tipo: string };

function Fichas({ zonas, tirar, vazio }: { zonas: Zona[]; tirar: (id: string) => void; vazio: string }) {
  return zonas.length ? (
    <span className="gc-fichas">
      {zonas.map((z) => (
        <span key={z.id} className="ds-tag ds-tag--muted gc-ficha">
          {z.nome}
          <button type="button" className="gc-ficha-tirar" onClick={() => tirar(z.id)} aria-label={'Tirar ' + z.nome}>
            ×
          </button>
        </span>
      ))}
    </span>
  ) : (
    <span className="gc-sub">{vazio}</span>
  );
}

const rotulo = (z: ZonaGoogle) => z.nome + ' (' + (NOME_TIPO_GEO[z.tipo] ?? z.tipo) + ')' + (z.completo !== z.nome ? ' · ' + z.completo : '');

export function CamposZonas({
  incluir,
  setIncluir,
  excluir,
  setExcluir,
}: {
  incluir: Zona[];
  setIncluir: (v: Zona[]) => void;
  excluir: Zona[];
  setExcluir: (v: Zona[]) => void;
}) {
  const [lista, setLista] = useState<ZonaGoogle[] | null>(null);
  const [erro, setErro] = useState('');
  const [procura, setProcura] = useState('');

  useEffect(() => {
    let vivo = true;
    fetch('/api/geo')
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { zonas?: ZonaGoogle[]; error?: string };
        if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
        if (vivo) setLista(d.zonas ?? []);
      })
      .catch((e) => vivo && setErro(e instanceof Error ? e.message : String(e)));
    return () => {
      vivo = false;
    };
  }, []);

  const escolhida = lista?.find((z) => rotulo(z) === procura) ?? null;
  const ja = new Set([...incluir, ...excluir].map((z) => z.id));
  function juntar(onde: 'incluir' | 'excluir') {
    if (!escolhida || ja.has(escolhida.id)) return;
    const z = { id: escolhida.id, nome: escolhida.nome + ' (' + (NOME_TIPO_GEO[escolhida.tipo] ?? escolhida.tipo) + ')' };
    if (onde === 'incluir') setIncluir([...incluir, z]);
    else setExcluir([...excluir, z]);
    setProcura('');
  }

  return (
    <>
      <div className="gc-campo">
        <span className="ds-label">Mostra em</span>
        <Fichas zonas={incluir} tirar={(id) => setIncluir(incluir.filter((z) => z.id !== id))} vazio="Nenhuma: a campanha mostrava-se no mundo inteiro." />
      </div>
      <div className="gc-campo">
        <span className="ds-label">Exclui</span>
        <Fichas zonas={excluir} tirar={(id) => setExcluir(excluir.filter((z) => z.id !== id))} vazio="Nenhuma." />
      </div>
      <label className="gc-campo">
        <span className="ds-label">Juntar uma zona</span>
        {erro ? (
          <span className="ds-erro">A lista das zonas não abriu: {erro}</span>
        ) : !lista ? (
          <span className="gc-sub">A abrir a lista das zonas…</span>
        ) : !lista.length ? (
          <span className="gc-sub">A lista das zonas ainda não foi lida (chega com a próxima sincronização).</span>
        ) : (
          <>
            <input className="ds-input" list="gc-zonas-google" value={procura} onChange={(e) => setProcura(e.target.value)} placeholder="Escreva: Lisbon, Porto, Braga…" />
            <datalist id="gc-zonas-google">
              {lista.map((z) => (
                <option key={z.id} value={rotulo(z)} />
              ))}
            </datalist>
            <span className="gc-campo-linha" style={{ marginTop: 6 }}>
              <button type="button" className="ds-btn ds-btn--ghost gc-btn-pequeno" disabled={!escolhida || ja.has(escolhida.id)} onClick={() => juntar('incluir')}>
                Mostrar aqui
              </button>
              <button type="button" className="ds-btn ds-btn--ghost gc-btn-pequeno" disabled={!escolhida || ja.has(escolhida.id)} onClick={() => juntar('excluir')}>
                Excluir
              </button>
            </span>
            <small className="gc-sub">Os nomes são os da Google, em inglês e sem acentos (Lisbon, Braganca District).</small>
          </>
        )}
      </label>
    </>
  );
}

// ── Um anúncio novo (fase 4): os títulos e as descrições, um por linha, com a contagem de caracteres. ──

export type TextosAnuncio = { titulos: string; descricoes: string; url: string; caminho1: string; caminho2: string };

/** As linhas de um campo de texto (sem as vazias). */
export const linhasDe = (t: string) =>
  t
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

function Contagem({ texto, max, minLinhas, maxLinhas }: { texto: string; max: number; minLinhas: number; maxLinhas: number }) {
  const ls = linhasDe(texto);
  const longas = ls.filter((l) => [...l].length > max);
  const fora = ls.length < minLinhas || ls.length > maxLinhas;
  return (
    <small className={longas.length || fora ? 'ds-erro' : 'gc-sub'}>
      {ls.length} de {minLinhas} a {maxLinhas}
      {longas.length > 0 && ' · passam dos ' + max + ' caracteres: ' + longas.map((l) => '«' + l + '» (' + [...l].length + ')').join(', ')}
    </small>
  );
}

export function CamposAnuncio({ t, setT }: { t: TextosAnuncio; setT: (t: TextosAnuncio) => void }) {
  return (
    <>
      <label className="gc-campo">
        <span className="ds-label">Títulos, um por linha (até 30 caracteres cada; 10 a 15 dão um anúncio forte)</span>
        <textarea className="ds-input" rows={10} value={t.titulos} onChange={(e) => setT({ ...t, titulos: e.target.value })} required autoFocus />
        <Contagem texto={t.titulos} max={30} minLinhas={3} maxLinhas={15} />
      </label>
      <label className="gc-campo">
        <span className="ds-label">Descrições, uma por linha (até 90 caracteres cada)</span>
        <textarea className="ds-input" rows={4} value={t.descricoes} onChange={(e) => setT({ ...t, descricoes: e.target.value })} required />
        <Contagem texto={t.descricoes} max={90} minLinhas={2} maxLinhas={4} />
      </label>
      <label className="gc-campo">
        <span className="ds-label">Endereço final</span>
        <input className="ds-input" type="url" value={t.url} onChange={(e) => setT({ ...t, url: e.target.value })} required />
      </label>
      <span className="gc-campo-linha">
        <label className="gc-campo">
          <span className="ds-label">Caminho 1</span>
          <input className="ds-input" maxLength={15} value={t.caminho1} onChange={(e) => setT({ ...t, caminho1: e.target.value })} />
        </label>
        <label className="gc-campo">
          <span className="ds-label">Caminho 2</span>
          <input className="ds-input" maxLength={15} value={t.caminho2} onChange={(e) => setT({ ...t, caminho2: e.target.value })} />
        </label>
      </span>
      <small className="gc-sub">Os caminhos são o que aparece depois do domínio no anúncio (até 15 caracteres, sem espaços). Podem ficar vazios.</small>
    </>
  );
}
