import { bootstrapDatabase, startNodeServer } from './nodeServer.js';

const PORT = Number(process.env.PORT) || 3001;

async function main() {
  await bootstrapDatabase({ seedDemo: true });
  startNodeServer(PORT);
  console.log(`[Empório Muniz API] Servidor local ativo em http://localhost:${PORT}`);
}

main().catch((err) => {
  console.error('[Empório Muniz API] Falha ao iniciar servidor:', err);
  process.exit(1);
});
