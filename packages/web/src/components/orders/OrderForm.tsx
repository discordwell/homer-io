import { useState, type FormEvent, type ReactNode } from 'react';
import { api, BillingError } from '../../api/client.js';
import { Modal } from '../Modal.js';
import type { OrderRow } from './types.js';
import './orders.css';

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

const blank = {
  name: '', phone: '', email: '', street: '', city: '', state: '', zip: '', day: '', from: '', until: '', parcels: 1, note: '',
  urgent: false, signature: false, photo: false,
  gift: false, showSender: false, senderName: '', senderPhone: '', senderEmail: '', card: '',
  cold: false, controlled: false, schedule: '', birth: '', prescriber: '', npi: '',
  zone: 'ambient', swap: true, swapNote: '', crew: 2, assembly: false, haulAway: false,
};
type Fields = typeof blank;

function fieldsOf(o: OrderRow): Fields {
  const { street, city, state, zip } = o.deliveryAddress;
  const [from, to] = [o.timeWindowStart && new Date(o.timeWindowStart), o.timeWindowEnd && new Date(o.timeWindowEnd)];
  return {
    ...blank, name: o.recipientName, phone: o.recipientPhone ?? '', email: o.recipientEmail ?? '', street, city, state, zip,
    day: to ? dayOf(to) : '', from: from ? timeOf(from) : '', until: to ? timeOf(to) : '', parcels: o.packageCount, note: o.notes ?? '',
  };
}

/** Adds an order, or corrects one. What every order needs comes first, the rest is one tap away. */
export function OrderForm({ order, industry, city, onClose, onSaved }: {
  order?: OrderRow; industry: string | null;
  /** Where the last order went; the next one is usually near. */
  city?: { city: string; state: string };
  onClose: () => void; onSaved: (order: OrderRow) => void;
}) {
  const [f, setF] = useState<Fields>(() => (order ? fieldsOf(order) : { ...blank, ...city, gift: industry === 'florist', cold: false }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (part: Partial<Fields>) => setF((v) => ({ ...v, ...part }));
  const today = new Date();
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);

  function body() {
    const common = {
      recipientName: f.name.trim(), deliveryAddress: { street: f.street.trim(), city: f.city.trim(), state: f.state.trim(), zip: f.zip.trim(), country: order?.deliveryAddress.country ?? 'US' },
      packageCount: f.parcels,
    };
    // Without a "from" the promise is only an end: any time that day until then.
    const window = f.day && f.until ? { start: new Date(`${f.day}T${f.from || '00:00'}`).toISOString(), end: new Date(`${f.day}T${f.until}`).toISOString() } : null;
    if (order) return { ...common, recipientPhone: f.phone || null, recipientEmail: f.email || null, notes: f.note || null, timeWindow: window };
    return {
      ...common, recipientPhone: f.phone || undefined, recipientEmail: f.email || undefined, notes: f.note || undefined, timeWindow: window ?? undefined,
      priority: f.urgent ? 'urgent' : 'normal', requiresSignature: f.signature, requiresPhoto: f.photo,
      ...(f.gift && { isGift: true, showSender: f.showSender, senderName: f.senderName || undefined, senderPhone: f.senderPhone || undefined, senderEmail: f.senderEmail || undefined, giftMessage: f.card || undefined }),
      ...(industry === 'pharmacy' && { isColdChain: f.cold, isControlledSubstance: f.controlled, controlledSchedule: (f.controlled && f.schedule) || undefined, patientDob: f.birth || undefined, prescriberName: f.prescriber || undefined, prescriberNpi: f.npi || undefined }),
      ...(industry === 'grocery' && { temperatureZone: f.zone, substitutionAllowed: f.swap, substitutionNotes: f.swapNote || undefined }),
      ...(industry === 'furniture' && { crewSize: f.crew, assemblyRequired: f.assembly, haulAway: f.haulAway }),
    };
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (f.from && f.until && f.from >= f.until) { setProblem('The promised time ends before it starts.'); return; }
    setBusy(true);
    setProblem('');
    try {
      onSaved(order ? await api.patch<OrderRow>(`/orders/${order.id}`, body()) : await api.post<OrderRow>('/orders', body()));
    } catch (err) {
      if (!(err instanceof BillingError)) setProblem(err instanceof Error ? err.message : 'That did not work. Please try again.');
      setBusy(false);
    }
  }

  const text = (key: 'name' | 'phone' | 'email' | 'street' | 'city' | 'state' | 'zip' | 'senderName' | 'senderPhone' | 'senderEmail' | 'prescriber' | 'npi' | 'swapNote', label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}><input value={f[key]} onChange={(e) => set({ [key]: e.target.value })} {...more} /></Field>
  );
  const check = (key: 'urgent' | 'signature' | 'photo' | 'gift' | 'showSender' | 'cold' | 'controlled' | 'swap' | 'assembly' | 'haulAway', label: string) => (
    <label className="ord-check"><input type="checkbox" checked={f[key]} onChange={(e) => set({ [key]: e.target.checked })} />{label}</label>
  );

  return (
    <Modal open onClose={onClose} title={order ? order.recipientName : 'New order'} size="md">
      <form className="ord-form" onSubmit={(e) => void submit(e)}>
        <div className="ord-two">{text('name', 'Name', { required: true, autoFocus: !order, maxLength: 255 })}{text('phone', 'Phone', { type: 'tel', maxLength: 20 })}</div>
        {text('street', 'Street', { required: true })}
        <div className="ord-three">{text('city', 'City', { required: true })}{text('state', 'State', { required: true })}{text('zip', 'ZIP', { required: true, inputMode: 'numeric' })}</div>

        <fieldset>
          <legend>Promised</legend>
          <div className="ord-days">
            {([['', 'Any time'], [dayOf(today), 'Today'], [dayOf(tomorrow), 'Tomorrow']] as const).map(([day, label]) => (
              <button key={label} type="button" aria-pressed={f.day === day} onClick={() => set({ day, until: day ? f.until || '17:00' : '' })}>{label}</button>
            ))}
            <input type="date" aria-label="Another day" value={f.day} min={dayOf(today)} onChange={(e) => set({ day: e.target.value, until: f.until || '17:00' })} />
          </div>
          {f.day && (
            <div className="ord-two">
              <Field label="From"><input type="time" value={f.from} onChange={(e) => set({ from: e.target.value })} /></Field>
              <Field label="Until"><input type="time" value={f.until} required onChange={(e) => set({ until: e.target.value })} /></Field>
            </div>
          )}
        </fieldset>

        <div className="ord-parcels">
          <Field label="Parcels"><input type="number" min={1} max={999} value={f.parcels} onChange={(e) => set({ parcels: Math.max(1, Number(e.target.value) || 1) })} /></Field>
          <Field label="Note for the driver"><input value={f.note} maxLength={1000} placeholder="Gate code, bell, where to leave it" onChange={(e) => set({ note: e.target.value })} /></Field>
        </div>

        {!order && (
          <>
            <div className="ord-checks">{check('gift', 'A gift')}{check('photo', 'Photo at the door')}{check('signature', 'Signature')}{check('urgent', 'Urgent')}</div>
            {f.gift && (
              <div className="ord-more">
                <div className="ord-two">{text('senderName', 'From')}{text('senderPhone', 'Phone of the sender', { type: 'tel' })}</div>
                {text('senderEmail', 'Email of the sender, for the photo', { type: 'email' })}
                <Field label="Card"><textarea rows={3} maxLength={2000} value={f.card} onChange={(e) => set({ card: e.target.value })} /></Field>
                {check('showSender', 'Say who it is from before it arrives')}
              </div>
            )}
            {industry === 'pharmacy' && (
              <div className="ord-more">
                <div className="ord-checks">{check('cold', 'Keep cold')}{check('controlled', 'Controlled')}</div>
                {f.controlled && <Field label="Schedule"><select value={f.schedule} required onChange={(e) => set({ schedule: e.target.value })}><option value="" />{['II', 'III', 'IV', 'V'].map((s) => <option key={s}>{s}</option>)}</select></Field>}
                <div className="ord-three"><Field label="Date of birth"><input type="date" value={f.birth} onChange={(e) => set({ birth: e.target.value })} /></Field>{text('prescriber', 'Prescriber')}{text('npi', 'NPI')}</div>
              </div>
            )}
            {industry === 'grocery' && (
              <div className="ord-more">
                <Field label="Keep"><select value={f.zone} onChange={(e) => set({ zone: e.target.value })}><option value="ambient">At room temperature</option><option value="refrigerated">Cold</option><option value="frozen">Frozen</option></select></Field>
                {check('swap', 'Replace what is out of stock')}
                {f.swap && text('swapNote', 'Replace with')}
              </div>
            )}
            {industry === 'furniture' && (
              <div className="ord-more">
                <Field label="People to carry"><input type="number" min={1} max={4} value={f.crew} onChange={(e) => set({ crew: Number(e.target.value) || 1 })} /></Field>
                <div className="ord-checks">{check('assembly', 'Put it together')}{check('haulAway', 'Take the old one')}</div>
              </div>
            )}
            {text('email', 'Email', { type: 'email' })}
          </>
        )}

        {problem && <p className="ord-problem" role="alert">{problem}</p>}
        <footer><button type="button" className="ord-plain" onClick={onClose}>Cancel</button><button type="submit" className="ord-main" disabled={busy}>{busy ? 'Saving' : order ? 'Save' : 'Add order'}</button></footer>
      </form>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="ord-field"><span>{label}</span>{children}</label>;
}
