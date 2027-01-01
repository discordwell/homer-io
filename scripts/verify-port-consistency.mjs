#!/usr/bin/env node
// The port of the API in production stands in three files. When they disagree, a deploy ends in 502s,
// or the site's requests reach another program on the same server. Exit 1 then.
// The PORT in .env.example is for development and may differ.
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const find = (file, pattern) => {
  const found = read(file).match(pattern);
  if (!found) throw new Error(`No port found in ${file}`);
  return { file, port: Number(found[1]) };
};

const ports = [
  find('infra/ecosystem.config.cjs', /^\s*PORT:\s*(\d+)/m),
  find('infra/Caddyfile', /^homer\.discordwell\.com \{[\s\S]*?reverse_proxy 127\.0\.0\.1:(\d+)/m),
  find('infra/repair-production.sh', /http:\/\/127\.0\.0\.1:(\d+)\/health/),
];
const agree = new Set(ports.map((p) => p.port)).size === 1;
console[agree ? 'log' : 'error'](`${agree ? 'OK' : 'FAIL'}: ${ports.map((p) => `${p.file} ${p.port}`).join(', ')}`);
process.exit(agree ? 0 : 1);
