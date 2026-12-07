// Load .env for local runs; CI provides DATABASE_URL directly.
try {
  process.loadEnvFile('.env');
} catch {
  /* no .env file: rely on the environment */
}

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env or export it.');
  }
  return url;
}
