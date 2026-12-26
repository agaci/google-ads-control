// Junta o worker num ficheiro pronto a correr (.worker/worker.mjs), e os dois scripts da conta de teste
// (.worker/preparar-teste.mjs, ensaio-escrita.mjs e ensaio-piloto.mjs), com os caminhos @/ do tsconfig resolvidos. O driver
// do Mongo e o nodemailer ficam de fora: vêm do node_modules.

import { defineConfig } from 'rolldown';

export default defineConfig({
  input: { worker: 'worker/index.ts', 'preparar-teste': 'scripts/preparar-teste.ts', 'ensaio-escrita': 'scripts/ensaio-escrita.ts', 'ensaio-piloto': 'scripts/ensaio-piloto.ts' },
  platform: 'node',
  external: [/^mongodb(\/|$)/, /^nodemailer(\/|$)/, /^node:/],
  tsconfig: 'tsconfig.json',
  output: { dir: '.worker', format: 'esm', sourcemap: true, entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
});
