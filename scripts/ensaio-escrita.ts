// Ensaio da escrita na CONTA DE TESTE: passa cada alteração pelo caminho completo da app (lib/escrita/executar.ts:
// guarda → pré-visualização com validateOnly → registo → aplicar, com o estado relido → BD local actualizada) e desfaz
// o que se pode desfazer. Também prova que uma pré-visualização é recusada se a conta mudar entretanto. As palavras que
// cria levam um carimbo (ensaio <número>), para se poder repetir: no fim, removem-se.
//
//   npm run teste:ensaio
//
// Corre pelo scripts/teste.mjs (a conta do .env.teste.local, a BD yb_gads_teste). Precisa das campanhas do
// npm run teste:preparar e de uma sincronização (npm run teste:worker). Cada alteração gasta cerca de 5 operações.

import { comPrazo, dbGads, fechar } from '@/lib/db';
import { aplicar, prever } from '@/lib/escrita/executar';
import { estadoEscrita, exigirEscrita } from '@/lib/escrita/guarda';
import { mutar } from '@/lib/gads/api';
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

  // A negativa não se desfaz pela app: fica na conta de teste, com o carimbo.
  const carimbo = 'ensaio ' + Date.now().toString(36).replace(/\d/g, '').slice(-5);
  await passo('negativa', { accao: 'negativa', texto: carimbo + ' gratis', correspondencia: 'PHRASE', nivel: 'campanha', campanha: urgente._id });

  // Um anúncio novo (fase 4), no grupo do anúncio de ensaio, com o carimbo num título. Fica pausado no fim (a app não
  // remove anúncios), para o grupo não chegar aos 3 activos.
  const titulos = [carimbo, 'Entregas urgentes hoje', 'Estafetas em todo o país', 'Peça já o seu orçamento', 'Recolha no mesmo dia', 'Preço fechado', 'Transporte de encomendas', 'Envio rápido e seguro'];
  await passo('anúncio novo', {
    accao: 'anuncio',
    grupo: precos._id,
    campanha: empresas._id,
    titulos,
    descricoes: ['Recolha e entrega no mesmo dia, com preço fechado antes de confirmar.', 'Estafetas e carrinhas para empresas e particulares.'],
    url: anuncio.urls[0] || 'https://www.yourbox.pt/',
    caminho1: 'ensaio',
    caminho2: '',
  });
  const novo = await db.collection<DocAnuncio>('anuncios').findOne({ grupo: precos._id, 'titulos.texto': carimbo }, comPrazo());
  if (!novo) {
    falhas++;
    log('FALHA o anúncio novo não ficou na BD local');
  } else {
    ok++;
    log('ok    o anúncio novo está na BD local (' + novo._id + ', ' + novo.titulos.length + ' títulos, estado ' + novo.estado + ')');
    await passo('anúncio novo (pausar)', { accao: 'estado', tipo: 'anuncio', id: novo._id, estado: 'PAUSED' });
  }

  // As palavras-chave (fase 4): criar, CPC, correspondência, remover.
  await passo('palavra nova', { accao: 'palavra', texto: carimbo, correspondencia: 'EXACT', grupo: envio._id, campanha: urgente._id });
  const achar = (m: string) => db.collection<DocPalavra>('palavras').findOne({ grupo: envio._id, texto: carimbo, correspondencia: m, estado: { $ne: 'REMOVED' } }, comPrazo());
  const exacta = await achar('EXACT');
  if (!exacta) {
    falhas++;
    log('FALHA a palavra nova não ficou na BD local');
  } else {
    await passo('CPC', { accao: 'cpc', id: exacta._id, euros: 1.35 });
    await passo('CPC (voltar ao do grupo)', { accao: 'cpc', id: exacta._id, euros: null });
    await passo('correspondência', { accao: 'correspondencia', id: exacta._id, correspondencia: 'PHRASE' });
    const frase = await achar('PHRASE');
    if (!frase) {
      falhas++;
      log('FALHA a palavra em frase não ficou na BD local');
    } else {
      await passo('remover (a nova)', { accao: 'remover', tipo: 'palavra', id: frase._id });
    }
    await passo('remover (a de antes)', { accao: 'remover', tipo: 'palavra', id: exacta._id });
    // As removidas saem da BD local logo (a Google já não as devolve).
    const restos = await db.collection<DocPalavra>('palavras').countDocuments({ grupo: envio._id, texto: { $regex: '^ensaio ' } }, comPrazo());
    if (restos) {
      falhas++;
      log('FALHA ficaram na BD local ' + restos + ' palavras do ensaio já removidas');
    } else {
      ok++;
      log('ok    as removidas saíram da BD local');
    }
  }

  // As campanhas (fase 4): horário, zonas, a quem mostra.
  const semana = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((dia) => ({ dia: dia as 'MONDAY', de: 8, ate: 22 }));
  await passo('horário', { accao: 'horario', campanha: urgente._id, sempre: false, intervalos: semana });
  await passo('horário (mais o sábado)', { accao: 'horario', campanha: urgente._id, sempre: false, intervalos: [...semana, { dia: 'SATURDAY', de: 10, ate: 14 }] });
  await passo('horário (desfazer: sempre)', { accao: 'horario', campanha: urgente._id, sempre: true, intervalos: [] });
  // Lisboa e Porto, e Setúbal excluída; depois sem a excluída. Numa conta de teste a campanha fica com Lisboa e Porto
  // (a app não deixa voltar a "sem zonas", que é o mundo inteiro).
  await passo('zonas', { accao: 'zonas', campanha: urgente._id, incluir: ['20874', '20876'], excluir: ['20878'] });
  await passo('zonas (sem a excluída)', { accao: 'zonas', campanha: urgente._id, incluir: ['20874', '20876'], excluir: [] });
  await passo('a quem mostra', { accao: 'presenca', campanha: urgente._id, presenca: urgente.presenca === 'PRESENCE' ? 'PRESENCE_OR_INTEREST' : 'PRESENCE' });
  await passo('a quem mostra (desfazer)', { accao: 'presenca', campanha: urgente._id, presenca: urgente.presenca === 'PRESENCE' ? 'PRESENCE' : 'PRESENCE_OR_INTEREST' });

  // Remover um grupo e uma campanha: criam-se aqui só para isso (pela guarda, como tudo), e removem-se pela app.
  try {
    await exigirEscrita();
    const g = await mutar('adGroups', [{ create: { name: carimbo + ' (grupo)', campaign: 'customers/' + e.conta + '/campaigns/' + empresas._id, status: 'PAUSED', type: 'SEARCH_STANDARD' } }], false);
    const grupoId = (g.results?.[0]?.resourceName ?? '').split('/').pop() ?? '';
    await passo('remover grupo', { accao: 'remover', tipo: 'grupo', id: grupoId });
    const o = await mutar('campaignBudgets', [{ create: { name: carimbo + ' (orçamento)', amountMicros: '1000000', deliveryMethod: 'STANDARD', explicitlyShared: false } }], false);
    const c = await mutar(
      'campaigns',
      [
        {
          create: {
            name: carimbo + ' (campanha)',
            status: 'PAUSED',
            advertisingChannelType: 'SEARCH',
            campaignBudget: o.results?.[0]?.resourceName,
            manualCpc: {},
            networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
            containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
          },
        },
      ],
      false,
    );
    const campanhaId = (c.results?.[0]?.resourceName ?? '').split('/').pop() ?? '';
    await passo('remover campanha', { accao: 'remover', tipo: 'campanha', id: campanhaId });
  } catch (x) {
    falhas++;
    log('FALHA a preparar o grupo e a campanha para remover: ' + (x instanceof Error ? x.message : x));
  }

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
