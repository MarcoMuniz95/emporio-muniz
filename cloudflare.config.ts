import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'emporio-muniz',
    entrypoint,
    compatibilityDate: '2026-12-24',
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*', '/uploads/*'],
    },
    env: {
      DB: bindings.d1({
        id: 'cb6670ab-329c-4c7a-9f3a-027fb18d3cdb',
        name: 'emporio-muniz-db',
      }),
    },
  },
});
