import { bootstrapDatabase, createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3001;

bootstrapDatabase({ seedDemo: true });
const app = createApp();

app.listen(PORT, () => {
  console.log(`[Empório Muniz API] Servidor ativo em http://localhost:${PORT}`);
});
