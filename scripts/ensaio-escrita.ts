// Ensaio da escrita na CONTA DE TESTE: passa cada alteração pelo caminho completo da app (lib/escrita/executar.ts:
// guarda → pré-visualização com validateOnly → registo → aplicar, com o estado relido → BD local actualizada) e desfaz
// o que se pode desfazer. Também prova que uma pré-visualização é recusada se a conta mudar entretanto.
//
//   npm run teste:ensaio
//
// Corre pelo scripts/teste.mjs (a conta do .env.teste.local, a BD yb_gads_teste). Precisa das campanhas do
// npm run teste:preparar e de uma sincronização (npm run teste:worker). Cada alteração gasta 4 operações da quota.

import { comPrazo, dbGads, fechar } from '@/lib/db';
import { aplicar, prever } from '@/lib/escrita/executar';
import { estadoEscrita } from '@/lib/escrita/guarda';
import type { Pedido } from '@/lib/escrita/accoes';
import type { DocCampanha } from '@/lib/sync/consultas';
import type { DocAnuncio, DocGrupo, DocPalavra } from '@/lib/sync/estrutura';

const QUEM = { id: 'ensaio-escrita', nome: 'Ensaio automático', email: '' };
let ok = 0;
let falhas = 0;
const log = (...x: unknown[]) => console.log('[ensaio]', ...x);

async function passo(nome: string, p: Pedido) {
  try {
    const prev = await prever(p, QUEM);
    const r = await aplicar(prev.id, QUEM, !!prev.confirmarTambem);
    ok++;
    log('ok    ' + nome + ': ' + r.titulo + (prev.linhas.length ? ' (' + prev.linhas.map((l) => l.campo + ' ' + l.antes + ' → ' + l.depois).join('; ') + ')' : ''));
  } catch (e) {
    falhas++;
    log('FALHA ' + nome + ': ' + (e instanceof Error ? e.message : e));
  }
}

async function principal() {
  const e = await estadoEscrita(true);
  if (!e.teste) throw new Error('Parado: a conta ' + e.conta + ' não é de teste (' + e.motivo + ')');
  log('conta de teste ' + e.conta);

  const db = await dbGads();
  const campanhas = await db.collection<DocCampanha>('campanhas').find({ nome: /^Teste - / }, comPrazo()).toArray();
  const urgente = campanhas.find((c) => c.nome === 'Teste - URGENTE');
  const empresas = campanhas.find((c) => c.nome === 'Teste - EMPRESAS');
  if (!urgente || !empresas) throw new Error('Faltam as campanhas de teste: npm run teste:preparar e npm run teste:worker.');
  const grupos = await db.collection<DocGrupo>('grupos').find({ campanha: { $in: [urgente._id, empresas._id] } }, comPrazo()).toArray();
  const envio = grupos.find((g) => g.nome === 'Envio urgente');
  const precos = grupos.find((g) => g.nome === 'Preços');
  if (!envio || !precos) throw new Error('Faltam os grupos de teste na BD: npm run teste:worker.');
  const palavra = await db.collection<DocPalavra>('palavras').findOne({ grupo: envio._id, negativa: false }, comPrazo());
  const anuncio = await db.collection<DocAnuncio>('anuncios').findOne({ _id: { $regex: '^' + precos._id + '~' } }, comPrazo());
  if (!palavra || !anuncio) throw new Error('Faltam a palavra ou o anúncio de teste na BD: npm run teste:worker.');

  const orc = urgente.orcamentoDia;
  const estadoEmpresas = empresas.estado === 'ENABLED' ? 'ENABLED' : 'PAUSED';
  const outro = (s: string) => (s === 'ENABLED' ? 'PAUSED' : 'ENABLED');

  await passo('campanha', { accao: 'estado', tipo: 'campanha', id: empresas._id, estado: outro(estadoEmpresas) });
  await passo('campanha (desfazer)', { accao: 'estado', tipo: 'campanha', id: empresas._id, estado: estadoEmpresas });
  await passo('orçamento', { accao: 'orcamento', campanha: urgente._id, euros: orc + 5 });
  await passo('orçamento (desfazer)', { accao: 'orcamento', campanha: urgente._id, euros: orc });
  await passo('grupo', { accao: 'estado', tipo: 'grupo', id: precos._id, estado: 'PAUSED' });
  await passo('grupo (desfazer)', { accao: 'estado', tipo: 'grupo', id: precos._id, estado: 'ENABLED' });
  await passo('palavra', { accao: 'estado', tipo: 'palavra', id: palavra._id, estado: 'PAUSED' });
  await passo('palavra (desfazer)', { accao: 'estado', tipo: 'palavra', id: palavra._id, estado: 'ENABLED' });
  await passo('anúncio', { accao: 'estado', tipo: 'anuncio', id: anuncio._id, estado: 'PAUSED' });
  await passo('anúncio (desfazer)', { accao: 'estado', tipo: 'anuncio', id: anuncio._id, estado: 'ENABLED' });

  // As que não se desfazem pela app (fica uma de cada; numa segunda volta, a app recusa-as por já existirem).
  await passo('negativa', { accao: 'negativa', texto: 'gratis', correspondencia: 'PHRASE', nivel: 'campanha', campanha: urgente._id });
  await passo('palavra nova', { accao: 'palavra', texto: 'estafeta lisboa', correspondencia: 'EXACT', grupo: envio._id, campanha: urgente._id });

  // O conflito: pré-visualiza, outra alteração muda a mesma coisa, e a primeira tem de ser recusada.
  try {
    const a = await prever({ accao: 'orcamento', campanha: urgente._id, euros: orc + 1 }, QUEM);
    await passo('conflito: a outra alteração', { accao: 'orcamento', campanha: urgente._id, euros: orc + 2 });
    try {
      await aplicar(a.id, QUEM, true);
      falhas++;
      log('FALHA conflito: a primeira pré-visualização foi aplicada com a conta mudada');
    } catch (x) {
      ok++;
      log('ok    conflito recusado: ' + (x instanceof Error ? x.message : x));
    }
  } finally {
    await passo('conflito (desfazer)', { accao: 'orcamento', campanha: urgente._id, euros: orc });
  }

  log(ok + ' ok, ' + falhas + ' falhas.');
  if (falhas) process.exitCode = 1;
}

try {
  await principal();
} catch (e) {
  console.error('[ensaio] parado:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await fechar();
}
