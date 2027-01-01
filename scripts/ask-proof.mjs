#!/usr/bin/env node
// Asks everything Ask has a prepared answer for in a new demo workspace, in a browser, says yes where it is asked,
// and looks in the database and on the page whether it happened. Needs the running program and no key:
//   BASE=http://localhost:3001 WIDTH=390 SHOTS=/tmp/ask node --env-file=.env scripts/ask-proof.mjs
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const postgres = createRequire(new URL('../packages/api/package.json', import.meta.url))('postgres');
const base = process.env.BASE ?? 'http://localhost:3001';
const width = Number(process.env.WIDTH ?? 1440);
const sql = postgres(process.env.DATABASE_URL, { max: 2 });
const first = (name) => name.split(' ')[0];

let failed = 0;
function check(what, ok, seen = '') {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok ? '' : `: ${JSON.stringify(seen)}`}`);
}

const email = `proof-${Date.now()}@flowershop.test`;
const answer = await fetch(`${base}/api/auth/demo-session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
if (!answer.ok) throw new Error(`No demo workspace: ${answer.status} ${await answer.text()}`);
const { user, accessToken, refreshToken } = await answer.json();
const tenant = user.tenantId;

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, isMobile: width < 600, hasTouch: width < 600 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript((auth) => localStorage.setItem('homer-auth', JSON.stringify({ state: auth, version: 0 })), { user, accessToken, refreshToken, isAuthenticated: true });
await page.goto(`${base}/dashboard`);
await page.locator('.today-vans').waitFor();
await page.locator('.topnav-ask').click();

let shot = 0;
const turn = page.locator('.talk-turn').last();
const text = async () => (await turn.innerText()).replaceAll('\u00a0', ' ');
const settle = async () => {
  await page.waitForFunction(() => !document.querySelector('.talk [data-busy]'));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}-${width}-${String(shot++).padStart(2, '0')}.png` });
};
async function ask(question) {
  console.log(`\n${question}`);
  const before = await page.locator('.talk-turn').count();
  await page.getByPlaceholder('Ask, or say what to do').fill(question);
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => document.querySelectorAll('.talk-turn').length > n, before);
  await settle();
  return text();
}
/** Taps the button that does it. */
async function yes() {
  const card = turn.locator('.talk-card');
  if (!await card.count()) return check('asks first', false, await text());
  console.log(`  [${(await card.innerText()).replace(/\n+/g, ' | ')}]`);
  await card.locator('.yes').click();
  await turn.locator('.talk-result').waitFor();
  await settle();
  console.log(`  ${(await turn.locator('.talk-result, .talk-answer').allInnerTexts()).join(' ').replace(/\n/g, ' ')}`);
}
/** The page behind the panel says so by itself, without a reload. */
const pageSays = (what, test, arg) => page.waitForFunction(test, arg, { timeout: 8000 }).then(() => check(what, true), () => check(what, false, 'not on the page'));
const today = () => page.locator('.today').innerText();

const openStops = (name) => sql`select o.id, o.recipient_name as name, o.route_id, o.stop_sequence as n, o.status from orders o join routes r on r.id = o.route_id join drivers d on d.id = r.driver_id
  where o.tenant_id = ${tenant} and d.name like ${`${name} %`} and r.status in ('planned', 'in_progress') and o.status in ('assigned', 'in_transit') order by o.stop_sequence`;

try {
  const day = await ask('How is the day going?');
  check('counts what is delivered', /\d+ delivered, \d+ to go/.test(day), day);
  check('says once that the answers are prepared', await page.getByText('prepared answers').count() === 1);

  const late = (await page.locator('.need').first().locator('strong').innerText()).trim();
  const who = await ask('Who is late, and what now?');
  check(`names ${late}, as the page does`, who.includes(late), who);
  await yes();
  const [helped] = await sql`select count(*)::int as n from activity_log where tenant_id = ${tenant} and action = 'ai_mutation_confirmed'`;
  check('the yes is written down', helped.n === 1, helped);

  const where = await ask('Where is Rosa?');
  check('says where Rosa is', /^.*Rosa (is|has)/m.test(where), where);
  if (width > 1100) await pageSays('the map shows Rosa', () => location.search.includes('van=') && document.querySelector('.round h1')?.textContent.startsWith('Rosa'));

  const amira = await openStops('Amira');
  const waits = amira.at(-1);
  const when = await ask(`When does ${waits.name} get it?`);
  check('says when and from whom', when.includes(`${waits.name} gets it at`) && when.includes('Amira'), when);

  await ask('Tell Amira’s customers it gets later');
  await yes();
  const texts = await sql`select body from customer_notifications_log where tenant_id = ${tenant} and trigger = 'running_late' and order_id in ${sql(amira.map((o) => o.id))}`;
  const left = await openStops('Amira');
  check(`${left.length} customers of Amira have a message`, texts.length >= left.length && texts.every((t) => /comes a little later, at about \d/.test(t.body)), texts);

  const missed = await sql`select id, recipient_name as name from orders where tenant_id = ${tenant} and status = 'failed' and completed_at > now() - interval '12 hours' order by completed_at desc`;
  await ask('Try again at the customer who was not home');
  await yes();
  const again = await sql`select status, route_id from orders where id in ${sql(missed.map((m) => m.id))}`;
  check('they wait for a plan again', again.some((o) => o.status === 'received' && o.route_id === null), again);

  const before = await openStops('Theo');
  await ask('Theo is sick, who takes the stops?');
  await yes();
  const ids = before.map((o) => o.id);
  const taken = await sql`select d.name, o.status from orders o left join routes r on r.id = o.route_id left join drivers d on d.id = r.driver_id where o.id in ${sql(ids)}`;
  check('every stop has another driver', (await openStops('Theo')).length === 0 && taken.every((o) => o.name && (first(o.name) !== 'Theo' || o.status === 'delivered')), taken);
  await pageSays('Theo is not on the road on the page', () => ![...document.querySelectorAll('.today-vans strong')].some((e) => e.textContent === 'Theo'));
  check('Theo is off today', (await ask('Where is Theo?')).includes('off today'));

  console.log('\nUndo');
  await page.locator('.talk-undo').last().click();
  await page.locator('.talk-result[data-undone]').waitFor();
  const back = await openStops('Theo');
  const ended = await sql`select id from orders where id in ${sql(ids)} and status in ('delivered', 'failed')`;
  check('Theo has every stop back, in the old order', JSON.stringify(back) === JSON.stringify(before.filter((o) => !ended.some((e) => e.id === o.id))), { back, before });
  await pageSays('Theo is on the road on the page', () => [...document.querySelectorAll('.today-vans strong')].some((e) => e.textContent === 'Theo'));

  await ask('Plan the open orders');
  await yes();
  const open = await sql`select count(*)::int as n from orders where tenant_id = ${tenant} and status = 'received' and route_id is null`;
  check('no order waits for a plan', open[0].n === 0, open);
  await pageSays('the page has the routes ready', () => /routes? ready/.test(document.querySelector('.today').innerText));

  await ask('Send it out');
  await yes();
  const drafts = await sql`select count(*)::int as n from routes where tenant_id = ${tenant} and status = 'draft'`;
  check('no draft is left', drafts[0].n === 0, drafts);
  const leaving = (await sql`select d.name from routes r join drivers d on d.id = r.driver_id where r.tenant_id = ${tenant} and r.status in ('planned', 'in_progress')`).map((d) => first(d.name));
  await pageSays(`${[...new Set(leaving)].join(', ')} are on the road on the page`, (names) => names.every((n) => [...document.querySelectorAll('.today-vans strong')].some((e) => e.textContent === n)), leaving);

  const lost = await ask('What is the meaning of life?');
  check('offers three things it can do', (lost.match(/“/g) ?? []).length === 3, lost);
  check('no error in the browser', errors.length === 0, errors);
  check('Today still has its headline', (await today()).length > 100);
} catch (err) {
  failed += 1;
  console.error(`  ✗ ${err.message}\n${await text().catch(() => '')}`);
} finally {
  await browser.close();
  await sql.end();
}
console.log(failed ? `\n${failed} failed` : '\nAll of it happened');
process.exit(failed ? 1 : 0);
