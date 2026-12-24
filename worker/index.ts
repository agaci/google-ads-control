// O worker (contentor yb-gads-worker, deploy/comgo/docker-compose.yml): a sincronização com a Google de hora a hora
// (lib/sync/sincronizar.ts), a vigia das conversões a cada 15 minutos (lib/vigia) e o envio dos alertas por email e
// push (lib/avisos/avisar.ts). A mesma imagem da app, com outro
// comando: corre à parte para a app não ter trabalho de fundo, e para os alertas continuarem se a app encravar.
//
// npm run worker          no PC, com o .env.local (a BD local; a conta Google Ads real, só leitura)
// npm run worker -- --uma uma volta e sai (sincroniza se for a altura, e vigia)
// npm run worker -- --uma --longa   força a leitura dos últimos 30 dias

import { fechar } from '@/lib/db';
import { estadoConta } from '@/lib/gads/conta';
import { estadoSync, garantirIndices, sincronizar, type TipoSync } from '@/lib/sync/sincronizar';
import { avisarAlertas } from '@/lib/avisos/avisar';
import { garantirIndicesAvisos } from '@/lib/avisos/servidor';
import { vigiar } from '@/lib/vigia/vigiar';

const SYNC_MS = Math.max(15, Number(process.env.GADS_SYNC_MIN) || 60) * 60_000;
const VIGIA_MS = 15 * 60_000;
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

async function volta(forcar?: TipoSync) {
  const conta = estadoConta();
  if (!conta.ok) {
    log('sem conta de serviço (' + conta.motivo + '); só a vigia');
  } else {
    try {
      const fez = await talvezSincronizar(forcar);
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
    await volta(forcar);
  } catch (e) {
    log('falhou:', e instanceof Error ? e.stack : e);
    process.exitCode = 1;
  } finally {
    await fechar();
  }
} else {
  log('a arrancar: sincronização de ' + SYNC_MS / 60_000 + ' em ' + SYNC_MS / 60_000 + ' min, vigia de 15 em 15 min');
  await Promise.all([garantirIndices(), garantirIndicesAvisos()]).catch((e) => log('índices por fazer (' + msg(e) + ')'));
  ciclo();
  setInterval(ciclo, 60_000);
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => process.exit(0));
}
