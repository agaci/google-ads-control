// Ensaio do piloto na CONTA DE TESTE, sem gastar na IA: uma IA fingida devolve sete propostas conhecidas, e o piloto passa-as
// pelo caminho todo (os dados de hoje, as regras, o modo sozinho a aplicar pela escrita normal, o relatório, o email).
// Depois aprova uma proposta como uma pessoa (a pré-visualização com a origem), confirma que o relatório a marca, e
// desfaz o que se pode desfazer.
//
//   npm run teste:piloto
//
// Corre pelo scripts/teste.mjs (a conta do .env.teste.local, a BD yb_gads_teste). Precisa das campanhas do
// npm run teste:preparar e de uma sincronização (npm run teste:worker).

import { ObjectId } from 'mongodb';
import { comPrazo, dbGads, fechar } from '@/lib/db';
import { aplicar, prever } from '@/lib/escrita/executar';
import { estadoEscrita } from '@/lib/escrita/guarda';
import type { Pedido } from '@/lib/escrita/accoes';
import { zonasEHorarios } from '@/lib/leitura';
import { correrPilotoJa } from '@/lib/piloto/piloto';
import { garantirIndicesPiloto, propostaPorTratar, type DocRelatorio, type EstadoProposta } from '@/lib/piloto/relatorios';
import type { RespostaIA } from '@/lib/piloto/ia';
import type { DocCampanha } from '@/lib/sync/consultas';
import type { DocGrupo, DocPalavra } from '@/lib/sync/estrutura';

const QUEM = { id: 'ensaio-piloto', nome: 'Ensaio do piloto', email: '' };
let ok = 0;
let falhas = 0;
const log = (...x: unknown[]) => console.log('[ensaio-piloto]', ...x);
const verificar = (nome: string, certo: boolean, detalhe = '') => {
  if (certo) ok++;
  else falhas++;
  log((certo ? 'ok    ' : 'FALHA ') + nome + (detalhe ? ': ' + detalhe : ''));
};

const NULOS = { tipo: null, id: null, estado: null, campanha: null, grupo: null, euros: null, texto: null, correspondencia: null, nivel: null, sempre: null, intervalos: null, incluir: null, excluir: null, presenca: null };

async function desfazer(nome: string, p: Pedido) {
  try {
    const prev = await prever(p, QUEM);
    await aplicar(prev.id, QUEM, !!prev.confirmarTambem);
    log('ok    desfeito: ' + nome);
  } catch (e) {
    falhas++;
    log('FALHA a desfazer ' + nome + ': ' + (e instanceof Error ? e.message : e));
  }
}

async function principal() {
  const e = await estadoEscrita(true);
  if (!e.teste) throw new Error('Parado: a conta ' + e.conta + ' não é de teste (' + e.motivo + ')');
  log('conta de teste ' + e.conta);
  await garantirIndicesPiloto();

  const db = await dbGads();
  const urgente = await db.collection<DocCampanha>('campanhas').findOne({ nome: 'Teste - URGENTE' }, comPrazo());
  if (!urgente) throw new Error('Falta a campanha de teste: npm run teste:preparar e npm run teste:worker.');
  const envio = await db.collection<DocGrupo>('grupos').findOne({ campanha: urgente._id, nome: 'Envio urgente' }, comPrazo());
  if (!envio) throw new Error('Falta o grupo de teste na BD: npm run teste:worker.');
  const palavra = await db.collection<DocPalavra>('palavras').findOne({ grupo: envio._id, negativa: false, estado: 'ENABLED' }, comPrazo());
  if (!palavra) throw new Error('Falta uma palavra activa no grupo de teste: npm run teste:worker.');
  const horarioAntes = (await zonasEHorarios()).get(urgente._id)?.horario ?? [];
  const orc = urgente.orcamentoDia;
  const carimbo = 'ensaio piloto ' + Date.now().toString(36).replace(/\d/g, '').slice(-5);

  const resposta: RespostaIA = {
    resumo: 'Ensaio do piloto (resposta fingida, sem IA).',
    situacao: 'Nada a analisar: é um ensaio.',
    vigiar: ['nada'],
    propostas: [
      { pedido: { ...NULOS, accao: 'estado', tipo: 'palavra', id: palavra._id, estado: 'PAUSED' }, porque: 'ensaio: pausar uma palavra', esperado: 'fica pausada', prioridade: 'alta' },
      { pedido: { ...NULOS, accao: 'negativa', texto: carimbo, correspondencia: 'PHRASE', nivel: 'campanha', campanha: urgente._id }, porque: 'ensaio: uma negativa', esperado: 'fica na campanha', prioridade: 'alta' },
      { pedido: { ...NULOS, accao: 'orcamento', campanha: urgente._id, euros: Math.round(orc * 1.1 * 100) / 100 }, porque: 'ensaio: +10 % no orçamento', esperado: 'sobe 10 %', prioridade: 'media' },
      {
        pedido: { ...NULOS, accao: 'horario', campanha: urgente._id, sempre: false, intervalos: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((dia) => ({ dia, de: 8, ate: 20 })) },
        porque: 'ensaio: um horário (pede aprovação)',
        esperado: 'fica por aprovar',
        prioridade: 'media',
      },
      {
        pedido: { ...NULOS, accao: 'anuncio', grupo: envio._id, campanha: urgente._id, titulos: [carimbo, 'Entregas urgentes hoje', 'Estafetas em todo o país'], descricoes: ['Recolha e entrega no mesmo dia.', 'Preço fechado antes de confirmar.'], url: 'https://www.yourbox.pt/' },
        porque: 'ensaio: um anúncio novo (pede sempre aprovação)',
        esperado: 'fica por aprovar',
        prioridade: 'baixa',
      },
      { pedido: { ...NULOS, accao: 'remover', tipo: 'campanha', id: urgente._id }, porque: 'ensaio: remover uma campanha (o piloto não faz)', esperado: 'recusada', prioridade: 'baixa' },
      { pedido: { ...NULOS, accao: 'estado', tipo: 'palavra', id: envio._id + '~1', estado: 'PAUSED' }, porque: 'ensaio: uma palavra que não existe', esperado: 'recusada', prioridade: 'baixa' },
    ],
  };

  const r = await correrPilotoJa(QUEM.nome, {
    config: { modo: 'sozinho', maxAlteracoesDia: 30, maxMudancaPct: 20, tectoMensal: 50_000 },
    analisador: async () => ({ resposta, modelo: 'ensaio (sem IA)', entrada: 0, saida: 0, custoUsd: 0, ms: 0 }),
  });
  if (!r) throw new Error('O piloto está a correr noutro lado.');
  for (const p of r.propostas) log('       [' + p.estado + '] ' + p.titulo + (p.motivo || p.erro ? ' (' + (p.erro ?? p.motivo) + ')' : ''));

  const conversoes = r.numeros.conversoesAEntrar;
  const esperado: EstadoProposta[] = ['aplicada', 'aplicada', conversoes ? 'aplicada' : 'recusada', 'por aprovar', 'por aprovar', 'recusada', 'recusada'];
  r.propostas.forEach((p, i) => verificar('proposta ' + (i + 1) + ' (' + p.titulo + ')', p.estado === esperado[i], p.estado + ', esperado ' + esperado[i]));
  if (!conversoes) log('       (a conta de teste tem alertas críticos das conversões: o orçamento não sobe, como deve ser)');

  const guardado = await db.collection<DocRelatorio>('relatorios').findOne({ _id: r._id }, comPrazo());
  verificar('o relatório ficou guardado', !!guardado, guardado ? guardado.propostas.length + ' propostas, email ' + guardado.email : '');
  const pausada = await db.collection<DocPalavra>('palavras').findOne({ _id: palavra._id }, comPrazo());
  verificar('a palavra ficou pausada na BD local', pausada?.estado === 'PAUSED', pausada?.estado);
  const doPiloto = await db.collection('escritas').countDocuments({ 'quem.id': 'piloto', feitoEm: { $gte: r.em } });
  verificar('as alterações ficaram no registo em nome do piloto', doPiloto === esperado.filter((x) => x === 'aplicada').length, doPiloto + ' no registo');

  // A aprovação de uma pessoa: o horário, com a origem.
  const horario = r.propostas[3];
  if (horario.pedido) {
    try {
      const prev = await prever(horario.pedido, QUEM, { relatorio: r._id.toHexString(), indice: 3 });
      await aplicar(prev.id, QUEM, !!prev.confirmarTambem);
      const depois = await db.collection<DocRelatorio>('relatorios').findOne({ _id: new ObjectId(r._id) }, comPrazo());
      verificar('a proposta aprovada ficou aplicada no relatório', depois?.propostas[3].estado === 'aplicada', depois?.propostas[3].estado + ', por ' + depois?.propostas[3].tratadoPor);
    } catch (x) {
      verificar('aprovar o horário', false, x instanceof Error ? x.message : String(x));
    }
    // Uma proposta já tratada, ou um pedido diferente do da proposta, não se ligam.
    const origem = { relatorio: r._id.toHexString(), indice: 3 };
    verificar('uma proposta já tratada não se volta a ligar', (await propostaPorTratar(origem, horario.pedido)) === null);
    const outra = r.propostas.findIndex((p) => p.estado === 'por aprovar');
    verificar('outro pedido não se liga à proposta', outra < 0 || (await propostaPorTratar({ ...origem, indice: outra }, { accao: 'horario', campanha: urgente._id, sempre: true, intervalos: [] })) === null);
  }

  log('a desfazer…');
  await desfazer('palavra', { accao: 'estado', tipo: 'palavra', id: palavra._id, estado: 'ENABLED' });
  if (conversoes) await desfazer('orçamento', { accao: 'orcamento', campanha: urgente._id, euros: orc });
  await desfazer(
    'horário',
    horarioAntes.length ? { accao: 'horario', campanha: urgente._id, sempre: false, intervalos: horarioAntes } : { accao: 'horario', campanha: urgente._id, sempre: true, intervalos: [] },
  );
  log('a negativa "' + carimbo + '" fica na conta de teste (a app não remove negativas).');
  log('fim: ' + ok + ' certas, ' + falhas + ' falhas');
  if (falhas) process.exitCode = 1;
}

try {
  await principal();
} catch (e) {
  console.error('[ensaio-piloto] parado:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await fechar();
}
