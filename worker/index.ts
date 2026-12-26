// O worker (contentor yb-gads-worker, deploy/comgo/docker-compose.yml): a sincronização com a Google de hora a hora
// (lib/sync/sincronizar.ts), a vigia das conversões a cada 15 minutos (lib/vigia) e o envio dos alertas por email e
// push (lib/avisos/avisar.ts), e de 6 em 6 horas o retorno real (fase 3, lib/negocio/negocio.ts). A mesma imagem da app, com outro
// comando: corre à parte para a app não ter trabalho de fundo, e para os alertas continuarem se a app encravar.
//
// npm run worker          no PC, com o .env.local (a BD local; a conta Google Ads real, só leitura)
// npm run worker -- --uma uma volta e sai (sincroniza se for a altura, e vigia)
// npm run worker -- --uma --longa   força a leitura dos últimos 30 dias
// npm run worker -- --uma --negocio força o retorno (as leads do dashboard de leads, os clientes e os serviços)
// npm run worker -- --uma --piloto  força uma volta do piloto (a IA; em sombra, se estiver desligado)
// npm run worker -- --uma --conversoes [--validar] [--limite=5]   o envio dos clientes à Google (fase 5), já
//
// Depois de cada volta do retorno, o envio das conversões "Cliente Yourbox" (fase 5, lib/conversoes): sempre a
// pré-visualização, e o envio a sério só com CONVERSOES_ENVIO=ligado. De hora a hora, o estado dos pedidos enviados.
//
// E uma vez por dia, à hora das Definições, o piloto automático (lib/piloto/piloto.ts): a IA lê os resultados, propõe
// ou aplica as alterações conforme o modo, e manda o relatório.

import { fechar } from '@/lib/db';
import { estadoConta } from '@/lib/gads/conta';
import { comTrinco, estadoSync, garantirIndices, sincronizar, type TipoSync } from '@/lib/sync/sincronizar';
import { actualizarNegocio, configLeads, estadoNegocio } from '@/lib/negocio/negocio';
import { avisarAlertas } from '@/lib/avisos/avisar';
import { garantirIndicesAvisos } from '@/lib/avisos/servidor';
import { vigiar } from '@/lib/vigia/vigiar';
import { correrPilotoJa, talvezPiloto } from '@/lib/piloto/piloto';
import { iaConfigurada } from '@/lib/piloto/ia';
import { accaoClientes } from '@/lib/conversoes/datamanager';
import { enviarClientes, envioLigado, garantirIndicesConversoes, verificarPedidos } from '@/lib/conversoes/enviar';
import { garantirIndicesPiloto } from '@/lib/piloto/relatorios';
import type { DocRelatorio } from '@/lib/piloto/relatorios';

const SYNC_MS = Math.max(15, Number(process.env.GADS_SYNC_MIN) || 60) * 60_000;
const VIGIA_MS = 15 * 60_000;
const NEGOCIO_MS = 6 * 3600_000;
const log = (...x: unknown[]) => console.log(new Date().toISOString(), '[worker]', ...x);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

let ultimaVigia = 0;

async function talvezSincronizar(forcar?: TipoSync) {
  const e = await estadoSync();
  // A última tentativa fica na BD: um reinício do contentor não volta a gastar operações.
  if (!forcar && e?.ultimaTentativa && Date.now() - e.ultimaTentativa.getTime() < SYNC_MS) return false;
  const r = await sincronizar(forcar);
  if (!r) {
    log('sincronização já a correr noutro lado');
    return false;
  }
  log(
    'sincronização ' + r.tipo + (r.ok ? ' ok' : ' COM FALHAS') + ', ' + r.operacoes + ' operações, ' + (r.fim.getTime() - r.inicio.getTime()) + ' ms:',
    r.partes.map((p) => p.nome + '=' + (p.ok ? p.linhas : 'ERRO ' + p.erro)).join(' | '),
  );
  return true;
}

async function talvezVigiar(forcar: boolean) {
  if (!forcar && Date.now() - ultimaVigia < VIGIA_MS) return;
  ultimaVigia = Date.now();
  const r = await vigiar();
  log('vigia: ' + r.condicoes.length + ' condições, ' + r.novos.length + ' novas, ' + r.fechados.length + ' fechadas; csv ' + r.csv);
  for (const a of r.novos) log('  ABERTO [' + a.nivel + '] ' + a.titulo);
  for (const a of r.fechados) log('  fechado ' + a.titulo);
  // O envio falha à parte: os alertas ficam abertos no ecrã e com avisadoEm a null, e vão na próxima volta.
  try {
    const e = await avisarAlertas();
    if (e.estado !== 'nada') log('avisos: ' + e.estado + (e.alertas ? ' (' + e.alertas + ' alertas)' : '') + (e.resultado ? '; email ' + e.resultado.email + ', push ' + JSON.stringify(e.resultado.push) : ''));
  } catch (x) {
    log('avisos falharam:', msg(x));
  }
}

async function talvezNegocio(forcar: boolean) {
  if (!configLeads()) return;
  const e = await estadoNegocio();
  if (!forcar && e?.ultimaTentativa && Date.now() - e.ultimaTentativa.getTime() < NEGOCIO_MS) return;
  try {
    const r = await comTrinco('negocio', 10 * 60_000, () => actualizarNegocio());
    if (!r) return log('retorno já a correr noutro lado');
    log('retorno ok: ' + r.recebidas + ' leads do dashboard, ' + r.leads + ' no último ano, ' + r.comClique + ' com clique, ' + r.clientes + ' clientes com serviços');
  } catch (x) {
    log('retorno falhou:', msg(x));
    return;
  }
  await conversoes();
}

async function conversoes(o: { validar?: boolean; limite?: number } = {}) {
  if (!accaoClientes()) return;
  try {
    const r = await comTrinco('conversoes', 10 * 60_000, () => enviarClientes(o));
    if (!r) return log('conversões já a correr noutro lado');
    log('conversões (' + r.estado + '): ' + r.novas + ' clientes novos, ' + r.ajustes + ' ajustes, ' + r.valor + ' €' + (r.pedidos.length ? '; pedidos ' + r.pedidos.join(', ') : ''));
  } catch (x) {
    log('conversões falharam:', msg(x));
  }
}

let ultimaVerificacao = 0;
async function talvezVerificar() {
  if (!accaoClientes() || Date.now() - ultimaVerificacao < 3600_000) return;
  ultimaVerificacao = Date.now();
  try {
    const r = await verificarPedidos();
    if (r.verificados) log('conversões: ' + r.verificados + ' pedidos verificados, ' + r.recusadas + ' recusadas');
  } catch (x) {
    log('verificação das conversões falhou:', msg(x));
  }
}

function logPiloto(r: DocRelatorio | null | 'nada') {
  if (r === 'nada') return;
  if (!r) return log('piloto já a correr noutro lado');
  const conta = (e: string) => r.propostas.filter((p) => p.estado === e).length;
  log(
    'piloto ok (' + r.modo + '): ' + r.propostas.length + ' propostas, ' + conta('aplicada') + ' aplicadas, ' + conta('por aprovar') + ' por aprovar, ' +
      conta('sombra') + ' em sombra, ' + conta('recusada') + ' recusadas, ' + conta('falhou') + ' falharam; ' + r.ia.modelo + ' ' + r.ia.entrada + '+' + r.ia.saida +
      ' tokens (' + r.ia.custoUsd + ' USD); email ' + r.email,
  );
  for (const p of r.propostas) log('  [' + p.estado + '] ' + p.titulo + (p.motivo || p.erro ? ' (' + (p.erro ?? p.motivo) + ')' : ''));
}

async function talvezDoPiloto() {
  try {
    logPiloto(await talvezPiloto());
  } catch (x) {
    log('piloto falhou:', msg(x));
  }
}

async function volta(forcar?: TipoSync, negocio = false) {
  const conta = estadoConta();
  if (!conta.ok) {
    log('sem conta de serviço (' + conta.motivo + '); só a vigia');
  } else {
    try {
      const fez = await talvezSincronizar(forcar);
      await talvezNegocio(negocio);
      await talvezDoPiloto();
      await talvezVerificar();
      if (fez) return talvezVigiar(true);
    } catch (e) {
      log('sincronização falhou:', msg(e));
    }
  }
  await talvezVigiar(false);
}

let aCorrer = false;
async function ciclo() {
  if (aCorrer) return;
  aCorrer = true;
  try {
    await volta();
  } catch (e) {
    log('volta falhou:', e instanceof Error ? e.stack : e);
  } finally {
    aCorrer = false;
  }
}

const args = process.argv.slice(2);
if (args.includes('--uma')) {
  const forcar: TipoSync | undefined = args.includes('--longa') ? 'longa' : args.includes('--inicial') ? 'inicial' : undefined;
  try {
    await garantirIndices();
    await garantirIndicesAvisos();
    await garantirIndicesPiloto();
    await garantirIndicesConversoes();
    if (args.includes('--conversoes')) {
      const limite = Number(args.find((a) => a.startsWith('--limite='))?.slice(9));
      await conversoes({ validar: args.includes('--validar'), ...(Number.isFinite(limite) ? { limite } : {}) });
      ultimaVerificacao = 0;
      await talvezVerificar();
    } else if (args.includes('--piloto')) {
      try {
        logPiloto(await correrPilotoJa('worker --piloto'));
      } catch (x) {
        log('piloto falhou:', msg(x));
        process.exitCode = 1;
      }
    } else await volta(forcar, args.includes('--negocio'));
  } catch (e) {
    log('falhou:', e instanceof Error ? e.stack : e);
    process.exitCode = 1;
  } finally {
    await fechar();
  }
} else {
  log('a arrancar: sincronização de ' + SYNC_MS / 60_000 + ' em ' + SYNC_MS / 60_000 + ' min, vigia de 15 em 15 min, ' + (configLeads() ? 'retorno de 6 em 6 h' : 'retorno desligado (falta o GADS_LEADS_TOKEN)') + ', ' + (iaConfigurada() ? 'piloto com IA' : 'piloto sem IA (falta a ANTHROPIC_API_KEY)') + ', ' + (!accaoClientes() ? 'conversões dos clientes desligadas' : envioLigado() ? 'conversões dos clientes a enviar' : 'conversões dos clientes em ensaio (só a pré-visualização)'));
  await Promise.all([garantirIndices(), garantirIndicesAvisos(), garantirIndicesPiloto(), garantirIndicesConversoes()]).catch((e) => log('índices por fazer (' + msg(e) + ')'));
  ciclo();
  setInterval(ciclo, 60_000);
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => process.exit(0));
}
