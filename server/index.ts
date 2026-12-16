import 'dotenv/config';
import http from 'node:http';
import next from 'next';
import { createApp } from './app';
import { startJobs } from './jobs';
import { loadEnv } from './env';
import type { DataLayer } from './services/data';
import { createLogger } from './lib/logger';
import { createGoogleServices } from './services/google';

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.logLevel, !env.isProduction && process.stdout.isTTY);

  // A promise nobody waited for must not take the whole app down (Node stops on one by default): it is logged.
  process.on('unhandledRejection', (err) => {
    logger.error({ err }, 'a background step failed and nothing was waiting for it');
  });
  // A real crash is logged before the server stops; the host starts it again.
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'the server stopped on an unexpected error');
    process.exit(1);
  });

  const { google, auth } = await createGoogleServices(env);
  const api = createApp({ env, google, logger, auth });

  const jobs = startJobs(api.locals.data as DataLayer, google, logger);
  const nextApp = next({ dev: !env.isProduction, dir: process.cwd() });
  const handle = nextApp.getRequestHandler();
  await nextApp.prepare();
  api.all('/{*splat}', (req, res) => handle(req, res));

  const server = http.createServer(api);
  server.listen(env.port, () => {
    logger.info(
      { port: env.port, mode: env.googleMode },
      `Personal Manager is running at ${env.appUrl}`,
    );
  });

  const stop = () => {
    jobs.stop();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
