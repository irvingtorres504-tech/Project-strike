import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { openStore } from './store.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
// Both apps/server/src (development) and apps/server/dist (production) sit next to the client build.
const clientDir = path.resolve(process.env.CLIENT_DIR || path.join(here, '../../client/dist'));

const store = await openStore(config.databaseUrl);
// The bundled server always serves the built client. In development Vite does that instead.
const bundled = path.basename(here) === 'dist';
const app = createApp(config, store, config.production || bundled ? clientDir : null);

app.http.listen(config.port, '0.0.0.0', () => {
  console.log(`[server] Project Strike listening on port ${config.port} (${config.production ? 'production' : 'development'}, ${store.kind} store)`);
});

let closing = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    console.log(`[server] ${signal} received, shutting down`);
    setTimeout(() => process.exit(0), 5000).unref();
    void app.close().then(() => process.exit(0));
  });
}
