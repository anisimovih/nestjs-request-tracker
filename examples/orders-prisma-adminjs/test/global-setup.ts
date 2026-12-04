import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

// Fresh SQLite file per run: schema is pushed to an empty database, nothing is ever reset.
export default function setup(project: TestProject): void {
  const dir = mkdtempSync(path.join(tmpdir(), 'orders-example-'));
  const databaseUrl = `file:${path.join(dir, 'test.db')}`;
  execSync('npx prisma db push --skip-generate', { stdio: 'pipe', env: { ...process.env, DATABASE_URL: databaseUrl } });
  project.provide('databaseUrl', databaseUrl);
}
