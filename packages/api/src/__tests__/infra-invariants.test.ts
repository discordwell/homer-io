/**
 * Infra invariants — guards Findings H14 / H15 / H16 / H17.
 *
 * These tests read repo-root files (turbo.json, per-package package.json,
 * the deploy workflow, ecosystem/Caddy/.env.example) and assert the
 * operational invariants that can silently regress and break deploys.
 *
 * If any of these fail, a previous fix has been undone.
 */

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../../..');

function readJSON<T = unknown>(rel: string): T {
  return JSON.parse(readFileSync(resolve(repoRoot, rel), 'utf8')) as T;
}
function readText(rel: string): string {
  return readFileSync(resolve(repoRoot, rel), 'utf8');
}

interface PkgJson {
  name?: string;
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
}
interface TurboJson {
  tasks: Record<string, { inputs?: string[]; dependsOn?: string[]; outputs?: string[]; cache?: boolean }>;
}

describe('Finding H14: infra port consistency', () => {
  it('the process, the web server and the health check of a deploy name one port', () => {
    execFileSync(process.execPath, [resolve(repoRoot, 'scripts/verify-port-consistency.mjs')], { stdio: 'pipe' });
  });
});

describe('Finding H15: mobile test script does not invoke jest (jest not installed)', () => {
  it('packages/mobile scripts.test does not call jest directly', () => {
    const pkg = readJSON<PkgJson>('packages/mobile/package.json');
    const testScript = pkg.scripts?.test ?? '';
    // Jest is not a dep. Either stub out or install jest+jest-expo first.
    const hasJestDep =
      !!pkg.devDependencies?.jest || !!pkg.dependencies?.jest ||
      !!pkg.devDependencies?.['jest-expo'] || !!pkg.dependencies?.['jest-expo'];
    if (/\bjest\b/.test(testScript) && !testScript.startsWith('echo')) {
      expect(hasJestDep, 'mobile test invokes jest but jest is not in deps').toBe(true);
    }
  });
});

describe('Finding H16: CI has lint/typecheck', () => {
  it('turbo.json declares lint and typecheck tasks', () => {
    const turbo = readJSON<TurboJson>('turbo.json');
    expect(turbo.tasks.lint, 'turbo.json missing lint task').toBeDefined();
    expect(turbo.tasks.typecheck, 'turbo.json missing typecheck task').toBeDefined();
    // lint and typecheck should have inputs so they cache properly
    expect(turbo.tasks.lint.inputs?.length).toBeGreaterThan(0);
    expect(turbo.tasks.typecheck.inputs?.length).toBeGreaterThan(0);
  });

  it('every TS workspace has lint + typecheck scripts', () => {
    const workspaces = ['api', 'shared', 'web', 'worker', 'cli', 'mobile'];
    for (const ws of workspaces) {
      const pkg = readJSON<PkgJson>(`packages/${ws}/package.json`);
      expect(pkg.scripts?.lint, `packages/${ws} missing lint script`).toBeDefined();
      expect(pkg.scripts?.typecheck, `packages/${ws} missing typecheck script`).toBeDefined();
    }
  });
});

describe('Finding H17: deploy uses migrate:run, not push --force', () => {
  it('deploy workflow does not invoke drizzle-kit push', () => {
    const yml = readText('.github/workflows/deploy.yml');
    // Strip comment lines so historical references in commentary don't
    // false-positive. We only care about executable lines.
    const executable = yml
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
    expect(executable).not.toMatch(/drizzle-kit\s+push/);
  });

  it('deploy workflow runs the committed migrations', () => {
    expect(readText('.github/workflows/deploy.yml')).toMatch(/node .*dist\/lib\/db\/migrate\.js/);
  });

  it('api package has db:migrate:run script', () => {
    const pkg = readJSON<PkgJson>('packages/api/package.json');
    expect(pkg.scripts?.['db:migrate:run']).toBeDefined();
  });
});
