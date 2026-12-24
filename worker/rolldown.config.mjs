// Junta o worker num ficheiro pronto a correr (.worker/worker.mjs), com os caminhos @/ do tsconfig resolvidos. O driver
// do Mongo e o nodemailer ficam de fora: vêm do node_modules.

import { defineConfig } from 'rolldown';

export default defineConfig({
  input: { worker: 'worker/index.ts' },
  platform: 'node',
  external: [/^mongodb(\/|$)/, /^nodemailer(\/|$)/, /^node:/],
  tsconfig: 'tsconfig.json',
  output: { dir: '.worker', format: 'esm', sourcemap: true, entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
});
