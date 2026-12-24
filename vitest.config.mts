import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./', import.meta.url)) } },
  // Sem a cache de módulos em disco do vitest 5: na yourbox-next, a primeira execução depois de mudar código falhava.
  test: { include: ['tests/unit/**/*.test.ts'], fsModuleCache: false },
});
