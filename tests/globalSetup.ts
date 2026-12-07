import { runner } from 'node-pg-migrate';
import { databaseUrl } from './env';

// Apply every pending migration once before the test run. Tests therefore run
// against the real schema produced by the real migration files.
export async function setup(): Promise<void> {
  await runner({
    databaseUrl: databaseUrl(),
    dir: 'migrations',
    direction: 'up',
    migrationsTable: 'pgmigrations',
    log: () => {},
  });
}
