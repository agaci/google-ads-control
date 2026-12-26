// Arranca a app (porta 3401) ou o worker ligados à CONTA DE TESTE da Google (fase 2), com uma BD própria
// (yb_gads_teste), sem tocar na configuração da conta real (.env.local, porta 3400).
//
//   npm run teste:dev       a app em http://localhost:3401
//   npm run teste:worker    uma volta do worker (sincroniza a conta de teste e vigia)
//   npm run teste:preparar  cria na conta de teste as campanhas para experimentar (scripts/preparar-teste.ts)
//   npm run teste:ensaio    passa cada alteração pelo caminho completo da app, e desfaz (scripts/ensaio-escrita.ts)
//   npm run teste:piloto    o piloto com uma IA fingida, no modo sozinho, e desfaz (scripts/ensaio-piloto.ts)
//
// Lê o .env.local e por cima o .env.teste.local (fora do git), que tem de ter o GADS_CLIENTE_ID da conta de teste
// (docs/fase2-alteracoes.md). As variáveis já definidas no ambiente ganham às dos ficheiros (o Next faz o mesmo).

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

function lerEnv(ficheiro) {
  if (!existsSync(ficheiro)) return {};
  return Object.fromEntries(
    readFileSync(ficheiro, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
}

if (!existsSync('.env.teste.local')) {
  console.error('Falta o .env.teste.local com o GADS_CLIENTE_ID da conta de teste (docs/fase2-alteracoes.md, passo 6).');
  process.exit(1);
}
const teste = lerEnv('.env.teste.local');
if (!(teste.GADS_CLIENTE_ID ?? '').replace(/\D/g, '').match(/^\d{10}$/)) {
  console.error('O .env.teste.local tem de ter GADS_CLIENTE_ID com os 10 algarismos da conta de teste.');
  process.exit(1);
}
const env = { ...lerEnv('.env.local'), MONGO_BD_GADS: 'yb_gads_teste', URL_APP: 'http://localhost:3401', ...teste, ...process.env };
// A conta de teste nunca precisa disto; se alguém o puser, a guarda continua a recusar contas reais.
delete env.PERMITIR_ESCRITA_REAL;

const modo = process.argv[2];
const [cmd, args] =
  modo === 'worker'
    ? ['node', ['--enable-source-maps', '.worker/worker.mjs', '--uma', ...process.argv.slice(3)]]
    : modo === 'preparar' || modo === 'ensaio' || modo === 'piloto'
    ? ['node', ['--enable-source-maps', '.worker/' + { preparar: 'preparar-teste', ensaio: 'ensaio-escrita', piloto: 'ensaio-piloto' }[modo] + '.mjs']]
    : ['npx', ['next', 'dev', '-p', '3401']];
console.log('Conta de teste ' + env.GADS_CLIENTE_ID + ', BD ' + env.MONGO_BD_GADS + (modo !== 'dev' && modo ? '' : ', http://localhost:3401'));
const p = spawn(cmd, args, { env, stdio: 'inherit', shell: process.platform === 'win32' });
p.on('exit', (c) => process.exit(c ?? 0));
