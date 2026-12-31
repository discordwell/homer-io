// Puts a test day into a workspace, to try the plan board with it.
// node --env-file=.env scripts/routes-bench/fill.mjs DAY.json OWNER_EMAIL [YYYY-MM-DD] [STOPS] [VANS]
// Open orders, unfinished routes and drivers of that workspace are replaced.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const postgres = createRequire(new URL('../../packages/api/package.json', import.meta.url))('postgres');

const [file, email, date = new Date(Date.now() + 864e5).toISOString().slice(0, 10), stops, vans] = process.argv.slice(2);
const { problem, points } = JSON.parse(readFileSync(file, 'utf8'));
const jobs = problem.jobs.slice(0, Number(stops ?? problem.jobs.length));
const crew = Number(vans ?? problem.vans.length);
const FIRST = 'Ada Ben Cleo Dario Elif Finn Greta Hugo Ines Jonas Kaya Leo Mira Noel Olga Paul Rosa Sami Tilda Umar Vera Wim Yara Zeno'.split(' ');
const LAST = 'Abel Brook Costa Dahl Ekin Field Grant Holm Ito Jansen Kerr Lund Moss Nagy Otto Price Quist Reyes Stone Tran'.split(' ');
const STREET = 'Alder Birch Cedar Dogwood Elm Fern Garden Hazel Iris Juniper Laurel Maple Nettle Olive Poplar'.split(' ');
const NOTES = ['Gate code 4411', 'Please ring twice', 'Dog in the yard', 'Call first', 'Back door, up the stairs'];

const sql = postgres(process.env.DATABASE_URL);
const [user] = await sql`select tenant_id from users where email = ${email}`;
if (!user) throw new Error(`No user ${email}`);
const tenant = user.tenant_id;
const [{ timezone }] = await sql`select timezone from tenants where id = ${tenant}`;
const at = (t) => sql`((${date}::date + make_interval(secs => ${t})) at time zone ${timezone})`;

await sql.begin(async (tx) => {
  await tx`delete from orders where tenant_id = ${tenant} and status in ('received', 'assigned', 'in_transit')`;
  await tx`delete from routes where tenant_id = ${tenant} and status in ('draft', 'planned', 'in_progress')`;
  await tx`delete from drivers where tenant_id = ${tenant}`;
  await tx`delete from vehicles where tenant_id = ${tenant}`;
  const depot = tx.json({ label: 'Shop', lng: points[0][0], lat: points[0][1] });
  await tx`update tenants set settings = settings || jsonb_build_object('depot', ${depot}::jsonb) - 'vanDays' where id = ${tenant}`;
  for (let i = 0; i < crew; i++) {
    const [v] = await tx`insert into vehicles (tenant_id, name, type, capacity_count) values (${tenant}, ${`Van ${i + 1}`}, 'van', ${problem.vans[0].capacity.count}) returning id`;
    await tx`insert into drivers (tenant_id, name, status, color, current_vehicle_id, current_lat, current_lng) values (${tenant}, ${`${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`}, 'available', ${i % 8}, ${v.id}, ${points[0][1]}, ${points[0][0]})`;
  }
  for (const [i, j] of jobs.entries()) {
    const [lng, lat] = points[j.place];
    const name = `${FIRST[(i * 5 + 3) % FIRST.length]} ${LAST[(i * 3 + Math.floor(i / 20)) % LAST.length]}`;
    const address = tx.json({ street: `${100 + ((i * 37) % 900)} ${STREET[i % STREET.length]} St`, city: 'San Francisco', state: 'CA', zip: '94110', country: 'US' });
    await tx`insert into orders (tenant_id, recipient_name, recipient_phone, delivery_address, delivery_lat, delivery_lng, package_count, service_duration_minutes, notes, priority, time_window_start, time_window_end)
      values (${tenant}, ${name}, ${`555-01${String(i % 100).padStart(2, '0')}`}, ${address}, ${lat}, ${lng}, ${j.load.count}, ${j.service / 60}, ${i % 6 === 0 ? NOTES[(i / 6) % NOTES.length] : null}, ${i % 17 === 0 ? 'urgent' : 'normal'},
        ${j.window ? at(j.window[0]) : null}, ${j.window ? at(j.window[1]) : null})`;
  }
});
console.log(`${date}: ${jobs.length} orders, ${crew} vans, start ${points[0]}`);
await sql.end();
