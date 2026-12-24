import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000 }).trim();
}

/** A fresh, loopback-only database for this run. Never migrate a URL inherited from .env. */
async function runIntegration() {
  const host =
    process.env.DOCKER_HOST || docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
  assert.match(host, /^(unix|npipe):/, 'Integration tests require a local Docker engine.');
  const password = randomUUID();
  const id = docker(
    'run',
    '--rm',
    '--detach',
    '--tmpfs',
    '/var/lib/postgresql/data:rw',
    '--publish',
    '127.0.0.1::5432',
    '--env',
    'POSTGRES_USER=review',
    '--env',
    'POSTGRES_DB=rb2f_market_check',
    '--env',
    'POSTGRES_PASSWORD=' + password,
    'postgres:16-alpine'
  );
  assert.match(id, /^[0-9a-f]{64}$/);
  try {
    const binding = docker('port', id, '5432/tcp');
    assert.match(binding, /^127\.0\.0\.1:\d+$/);
    for (let attempt = 0; ; attempt++) {
      try {
        docker('exec', id, 'pg_isready', '-q', '-h', '127.0.0.1', '-U', 'review', '-d', 'rb2f_market_check');
        break;
      } catch (error) {
        if (attempt >= 60) throw error;
        await sleep(500);
      }
    }

    for (const script of [
      './src/db/migrate.ts',
      './scripts/check-marketplaces.ts',
      './scripts/check-gcs-dsr.ts',
    ]) {
      execFileSync(process.execPath, [script], {
        stdio: 'inherit',
        timeout: 120_000,
        env: {
          ...process.env,
          DATABASE_URL: 'postgres://review:' + password + '@' + binding + '/rb2f_market_check',
          DB_SOCKET_PATH: '',
          NODE_ENV: 'test',
          GCS_CREDENTIALS_FILE: 'offline-fixtures',
          GCS_BUCKET: 'offline-fixtures',
          GCS_FLIPKART_FOLDER: 'flipkart',
          GCS_MYNTRA_FOLDER: 'myntra',
          SYNC_COOLDOWN_SEC: '0',
        },
      });
    }
  } finally {
    docker('stop', '--time', '3', id);
  }
}

await runIntegration();
