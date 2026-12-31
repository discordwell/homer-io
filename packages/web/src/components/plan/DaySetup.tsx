import { useMemo, useState } from 'react';
import type { DaySetupInput } from '@homer-io/shared';
import type { DayBoard } from '@homer-io/shared/planning';
import { MapView, type LngLat, type MapPlace } from '../map/index.js';
import { Modal } from '../Modal.js';

const written = (t: number) => `${String(Math.floor(t / 3600) % 24).padStart(2, '0')}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}`;

/** Where vans start and end, and the working hours. */
export function DaySetup({ day, onSave, onClose }: { day: DayBoard; onSave: (setup: DaySetupInput) => void; onClose: () => void }) {
  const [label, setLabel] = useState(day.start.guessed ? '' : day.start.label);
  const [at, setAt] = useState<LngLat>(day.start.at);
  const [from, setFrom] = useState(written(day.workday[0]));
  const [to, setTo] = useState(written(day.workday[1]));
  const hoursChanged = from !== written(day.workday[0]) || to !== written(day.workday[1]);
  const places = useMemo((): MapPlace[] => [{ id: 'start', kind: 'depot', at, label: label || undefined }], [at, label]);

  return (
    <Modal open onClose={onClose} title="Start and hours">
      <form className="pb-form" onSubmit={(e) => {
        e.preventDefault();
        onSave({ depot: { label: label.trim() || 'Start', lng: at[0], lat: at[1] }, ...(hoursChanged ? { workday: { from, to } } : {}) });
      }}>
        <label>Vans start at<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Shop, or its address" maxLength={120} /></label>
        <div className="pb-form-map">
          <MapView places={places} center={at} zoom={13} fitKey="start" maxFitZoom={14} onMapClick={setAt} />
          <span>Tap the place on the map</span>
        </div>
        <div className="pb-form-hours">
          <label>Work from<input type="time" value={from} onChange={(e) => setFrom(e.target.value)} required /></label>
          <label>until<input type="time" value={to} onChange={(e) => setTo(e.target.value)} required /></label>
        </div>
        <button type="submit" className="pb-main">Save</button>
      </form>
    </Modal>
  );
}
