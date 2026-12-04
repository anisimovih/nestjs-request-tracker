import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

// Every run pushes the schema into a brand-new SQLite file, so no reset is ever needed.
export default function setup(project: TestProject): void {
  const dir = mkdtempSync(path.join(tmpdir(), 'nestjs-request-tracker-'));
  const databaseUrl = `file:${path.join(dir, 'test.db')}`;
  const schema = path.join(import.meta.dirname, 'schema.prisma');
  execSync(`npx prisma db push --schema "${schema}"`, {
    stdio: 'pipe',
    env: { ...process.env, TRACKER_TEST_DATABASE_URL: databaseUrl },
  });
  project.provide('databaseUrl', databaseUrl);

  // The schema shipped to users must stay valid on its own.
  const shipped = readFileSync(path.join(import.meta.dirname, '../../schema/request-tracker.prisma'), 'utf8');
  const standalone = path.join(dir, 'shipped.prisma');
  writeFileSync(standalone, `datasource db {\n  provider = "sqlite"\n  url      = "file:./unused.db"\n}\n\n${shipped}`);
  execSync(`npx prisma validate --schema "${standalone}"`, { stdio: 'pipe' });
}
