import { useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { MapView, type LngLat } from '../map/index.js';
import { Modal } from '../Modal.js';
import { hasPlace, type OrderRow } from './types.js';
import './orders.css';

/** For an address no map knows: correct it, or put the pin where the door is. */
export function PlacePin({ order, near, onClose, onSaved }: { order: OrderRow; near?: LngLat; onClose: () => void; onSaved: () => void }) {
  const [address, setAddress] = useState(order.deliveryAddress);
  const [pin, setPin] = useState<LngLat | null>(hasPlace(order) ? [Number(order.deliveryLng), Number(order.deliveryLat)] : null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const changed = (['street', 'city', 'state', 'zip'] as const).some((k) => address[k] !== order.deliveryAddress[k]);
  const places = useMemo(() => (pin ? [{ id: 'door', kind: 'home' as const, at: pin }] : []), [pin]);

  async function save(body: object) {
    setBusy(true);
    setProblem('');
    try {
      const saved = await api.patch<OrderRow>(`/orders/${order.id}`, body);
      if (hasPlace(saved)) { onSaved(); return; }
      setProblem('Still not found. Tap the place on the map.');
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'That did not work. Please try again.');
    }
    setBusy(false);
  }

  return (
    <Modal open onClose={onClose} title={`Where is ${order.recipientName}?`} size="lg">
      <div className="ord-pin">
        <form onSubmit={(e) => { e.preventDefault(); void save({ deliveryAddress: address }); }}>
          <input aria-label="Street" value={address.street} onChange={(e) => setAddress({ ...address, street: e.target.value })} required />
          <input aria-label="City" value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} required />
          <input aria-label="State" value={address.state} onChange={(e) => setAddress({ ...address, state: e.target.value })} required />
          <input aria-label="ZIP" value={address.zip} onChange={(e) => setAddress({ ...address, zip: e.target.value })} required inputMode="numeric" />
          <button type="submit" className="ord-plain" disabled={busy || !changed}>Find it</button>
        </form>
        <div className="ord-pin-map"><MapView center={pin ?? near} zoom={12} places={places} onMapClick={setPin} /></div>
        <footer>
          <p role={problem ? 'alert' : undefined}>{problem || (pin ? 'Tap again to move the pin.' : 'Tap the place on the map.')}</p>
          <button type="button" className="ord-main" disabled={busy || !pin}
            onClick={() => pin && void save({ ...(changed && { deliveryAddress: address }), place: { lat: pin[1], lng: pin[0] } })}>{busy ? 'Saving' : 'Save the pin'}</button>
        </footer>
      </div>
    </Modal>
  );
}
