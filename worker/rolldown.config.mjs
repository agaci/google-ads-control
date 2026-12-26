// Junta o worker num ficheiro pronto a correr (.worker/worker.mjs), e os dois scripts da conta de teste
// (.worker/preparar-teste.mjs, ensaio-escrita.mjs e ensaio-piloto.mjs), com os caminhos @/ do tsconfig resolvidos. O driver
// do Mongo e o nodemailer ficam de fora: vêm do node_modules.

import { existsSync } from 'node:fs';
import { defineConfig } from 'rolldown';

// Os scripts da conta de teste só existem no PC: a imagem do Docker não leva a pasta scripts (.dockerignore).
const ensaios = { 'preparar-teste': 'scripts/preparar-teste.ts', 'ensaio-escrita': 'scripts/ensaio-escrita.ts', 'ensaio-piloto': 'scripts/ensaio-piloto.ts' };

export default defineConfig({
  input: { worker: 'worker/index.ts', ...Object.fromEntries(Object.entries(ensaios).filter(([, f]) => existsSync(f))) },
  platform: 'node',
  external: [/^mongodb(\/|$)/, /^nodemailer(\/|$)/, /^node:/],
  tsconfig: 'tsconfig.json',
  output: { dir: '.worker', format: 'esm', sourcemap: true, entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
});
