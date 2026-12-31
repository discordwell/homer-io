// Tries every "van X is stuck on the way to stop N, nobody opens at Y" and keeps the one that makes the best day:
// two or three promises in danger, a repair that works, a second visit that fits. Run after build-days.mjs:
// npx tsx scripts/demo/pick-story.mts
import { readFileSync, writeFileSync } from 'node:fs';
import { timePlan } from '../../packages/shared/dist/planning/index.js';
import { clockText, firstPlan, playDay, type Story } from '../../packages/web/src/demo/day.js';
import { problemOf } from '../../packages/web/src/demo/day-data.js';

/** Shops promise what they can just keep: every promise ends within a quarter of an hour of the planned time. */
function tighten(data) {
  const at = new Map(timePlan(problemOf(data), firstPlan(data)).flatMap((v) => v.stops).map((s) => [s.jobId, s.start / 60]));
  return { ...data, orders: data.orders.map((o) => {
    if (!o.window) return o;
    const to = Math.min(o.window[1], Math.ceil((at.get(o.id)! + 6) / 15) * 15);
    return { ...o, window: [Math.min(o.window[0], to - 60), to] };
  }) };
}

for (const kind of ['flowers', 'furniture', 'pharmacy']) {
  const file = process.env.OUT ? `${process.env.OUT}/${kind}.json` : new URL(`../../packages/web/src/demo/days/${kind}.json`, import.meta.url);
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  // Promises are cut to size once; a second run only looks for another story.
  const data = raw.story ? raw : tighten(raw);
  const plan = firstPlan(data);
  const served = data.vans.filter((v) => plan.routes[v.id].length > 3);
  const open = data.orders.filter((o) => !o.gift && !o.note && !o.sign && (o.size ?? 1) <= 2);
  let best: { story: Story; score: number; note: string } | null = null;
  for (const v of served) for (let stop = 1; stop < plan.routes[v.id].length - 1; stop++) for (const m of kind === 'furniture' ? [27, 38, 50, 65] : [22, 27, 32, 38]) {
    const base = playDay(data, {}, { van: v.id, stop, lasts: m * 60, absent: '' });
    const [late] = base.decisions;
    const none = late.options.find((o) => o.id === 'text')!.late;
    const top = late.options[0];
    const when = (late.from - base.chapters[2].t) / (base.ends - base.chapters[2].t);
    // The customer it is driving to cannot be helped, so nobody may be waiting there on a promise.
    if (late.options.every((o) => o.late > 0) || none === 0 || top.late > 1 || top.late >= none || when < 0.15 || when > (kind === 'furniture' ? 0.65 : 0.55)) continue;
    const quick = [0, 10, 22, 20][none] ?? 5;
    const repair = -8 * top.late + (top.id === 'meet' ? 14 : 4) + late.options.length * 2 - Math.max(0, top.extra - 15) / 3;
    for (const o of open) {
      const story = { van: v.id, stop, lasts: m * 60, absent: o.id };
      const line = base.lines.find((l) => l.segments.some((s) => s.job === o.id))!;
      const seg = line.segments.find((s) => s.kind === 'stop' && s.job === o.id)!;
      const share = (seg.from - base.chapters[2].t) / (base.ends - base.chapters[2].t);
      if ((line.van === v.id && kind !== 'furniture') || seg.from < late.until + 5 * 60 || share > 0.85) continue;
      const day = playDay(data, {}, story);
      const home = day.decisions[1];
      if (!home) continue;
      const again = home.options[0].extra;
      const score = quick + repair - Math.abs(again - 8) / 2 - Math.abs(share - 0.55) * 10;
      if (!best || score > best.score) best = { story, score, note: `${clockText(late.from)} ${late.title}: ${late.options.map((x) => `${x.label} (${x.cost})`).join(' / ')} | ${clockText(home.from)} ${home.title}: ${home.options.map((x) => `${x.label} (${x.cost})`).join(' / ')} | ends ${clockText(day.ends)}` };
    }
  }
  if (!best) { console.log(kind, 'no good story'); continue; }
  writeFileSync(file, JSON.stringify({ ...data, story: best.story }));
  console.log(kind, best.score.toFixed(1), best.note);
}
