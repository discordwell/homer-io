import { useState, type FormEvent } from 'react';
import { useSettingsStore } from '../../stores/settings.js';
import { useThemeStore } from '../../stores/theme.js';
import { useToast } from '../Toast.js';
import { FormField } from '../FormField.js';
import { Street } from '../tracking/Street.js';
import { shopStyle } from '../tracking/shop-colors.js';
import { sampleTracking, type SampleShop } from '../tracking/samples.js';
import '../tracking/tracking.css';
import './shop-card.css';

const COLORS = { Raspberry: '#B4235A', Orange: '#C4561A', Green: '#2E7D3B', Teal: '#0E7C66', Blue: '#1F5C99', Violet: '#6741A8', Charcoal: '#3B4148' };

const SAMPLE: Record<string, SampleShop> = { florist: 'flowers', furniture: 'furniture' };

/** The shop as its customers see it: name, phone and color on the tracking page. */
export function ShopCard() {
  const { orgSettings, updateSettings } = useSettingsStore();
  const { toast } = useToast();
  const theme = useThemeStore((s) => s.resolved);
  const saved = (orgSettings?.branding ?? {}) as { companyName?: string; phone?: string; primaryColor?: string };
  const [draft, setDraft] = useState<Partial<typeof saved>>({});
  const [saving, setSaving] = useState(false);
  const shop = { companyName: '', phone: '', primaryColor: COLORS.Blue, ...saved, ...draft };
  const [now] = useState(Date.now);
  const sample = sampleTracking(SAMPLE[orgSettings?.industry ?? ''] ?? 'pharmacy', 'one', now);
  const name = shop.companyName || 'Your shop';

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updateSettings({ branding: { ...saved, companyName: shop.companyName.trim() || undefined, phone: shop.phone.trim() || undefined, primaryColor: shop.primaryColor } });
      setDraft({});
      toast('Saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'That was not saved', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="shop-card">
      <h3>What your customers see</h3>
      <div className="tk shop-card-sky" style={shopStyle(shop.primaryColor, theme)}>
        <div className="tk-sky">
          <div className="tk-shop"><b>{name}</b>{shop.phone && <span className="tk-call">Call</span>}</div>
          <Street data={{ ...sample, shop: { ...sample.shop, name } }} height={180} />
        </div>
      </div>
      <form onSubmit={save}>
        <FormField label="Shop name" value={shop.companyName} onChange={(e) => setDraft({ ...draft, companyName: e.target.value })} />
        <FormField label="Phone number for customers" type="tel" value={shop.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
        <fieldset>
          <legend>Color</legend>
          {Object.entries(COLORS).map(([label, color]) => (
            <button key={color} type="button" aria-label={label} title={label} aria-pressed={shop.primaryColor.toUpperCase() === color}
              style={{ background: color }} onClick={() => setDraft({ ...draft, primaryColor: color })} />
          ))}
          <label title="Another color">
            <input type="color" aria-label="Another color" value={shop.primaryColor} onChange={(e) => setDraft({ ...draft, primaryColor: e.target.value })} />
          </label>
        </fieldset>
        <button type="submit" className="shop-card-save" disabled={saving || Object.keys(draft).length === 0}>{saving ? 'Saving' : 'Save'}</button>
      </form>
    </section>
  );
}
