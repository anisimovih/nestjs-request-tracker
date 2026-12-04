import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    coverage: { include: ['src/**/*.ts'], exclude: ['src/**/index.ts', 'src/**/*.spec.ts'] },
    projects: [
      { extends: true, test: { name: 'unit', include: ['src/**/*.spec.ts'] } },
      { extends: true, test: { name: 'e2e', include: ['test/request-tracker.e2e-spec.ts'] } },
      {
        extends: true,
        test: {
          name: 'prisma',
          include: ['test/prisma.e2e-spec.ts'],
          globalSetup: ['test/prisma/global-setup.ts'],
        },
      },
    ],
  },
});
