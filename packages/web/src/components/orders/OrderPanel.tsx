import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { hashAddressBrowser } from '../../utils/address-hash.js';
import { MapView } from '../map/index.js';
import { Modal } from '../Modal.js';
import { hasPlace, isOpen, type OrderRow } from './types.js';
import { promiseWords, stateWord } from './words.js';
import './orders.css';

interface DoorHistory {
  totalDeliveries: number;
  successfulDeliveries: number;
  avgServiceTimeSeconds: number | null;
  accessInstructions: string | null;
  parkingNotes: string | null;
}

/** Everything about one order, and what can be done with it. */
export function OrderPanel({ order, onClose, onEdit, onPlace, onAgain, onDelete }: {
  order: OrderRow; onClose: () => void; onEdit: () => void; onPlace: () => void; onAgain: () => void; onDelete: () => void;
}) {
  const [door, setDoor] = useState<DoorHistory | null>(null);
  const [sure, setSure] = useState(false);
  const { street, city, state, zip } = order.deliveryAddress;
  useEffect(() => {
    let live = true;
    void hashAddressBrowser(order.deliveryAddress).then((hash) => api.get<DoorHistory>(`/intelligence/address/${hash}`)).then((d) => { if (live) setDoor(d); }, () => {});
    return () => { live = false; };
  }, [order.deliveryAddress]);
  const places = useMemo(() => (hasPlace(order) ? [{ id: 'door', kind: 'home' as const, at: [Number(order.deliveryLng), Number(order.deliveryLat)] as [number, number] }] : []), [order]);
  const facts: [string, React.ReactNode][] = [
    ['Promised', promiseWords(order.timeWindowStart, order.timeWindowEnd)],
    ['Parcels', order.packageCount],
    ...(order.recipientPhone ? [['Phone', <a key="p" href={`tel:${order.recipientPhone}`}>{order.recipientPhone}</a>] as [string, React.ReactNode]] : []),
    ...(order.notes ? [['Note', order.notes] as [string, React.ReactNode]] : []),
    ...(door && door.totalDeliveries > 0 ? [['This door', `${door.successfulDeliveries} of ${door.totalDeliveries} delivered${door.avgServiceTimeSeconds ? `, about ${Math.round(door.avgServiceTimeSeconds / 60)} min each` : ''}`] as [string, React.ReactNode]] : []),
    ...(door?.accessInstructions ? [['Way in', door.accessInstructions] as [string, React.ReactNode]] : []),
    ...(door?.parkingNotes ? [['Parking', door.parkingNotes] as [string, React.ReactNode]] : []),
  ];

  return (
    <Modal open onClose={onClose} title={order.recipientName} size="md">
      <div className="ord-panel">
        <p className="ord-where">{street}, {city}, {state} {zip}<span className={`ord-state ${order.status}`}>{stateWord(order.status)}</span></p>
        {hasPlace(order)
          ? <div className="ord-panel-map"><MapView places={places} maxFitZoom={14} controls={false} interactive={false} /></div>
          : isOpen(order) && <button type="button" className="ord-lost" onClick={onPlace}>This address is not on the map, so it cannot be planned. <b>Set the place</b></button>}
        <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <footer>
          {sure
            ? <><span>Delete this order for good?</span><button type="button" className="ord-plain" onClick={() => setSure(false)}>Keep it</button><button type="button" className="ord-main danger" onClick={onDelete}>Delete</button></>
            : <>
              <button type="button" className="ord-plain" onClick={() => setSure(true)}>Delete</button>
              <a className="ord-plain" href={`/track/${order.id}`} target="_blank" rel="noreferrer">Customer's page</a>
              {(order.status === 'failed' || order.status === 'returned') && <button type="button" className="ord-main" onClick={onAgain}>Deliver again</button>}
              {isOpen(order) && <button type="button" className="ord-main" onClick={onEdit}>Change</button>}
            </>}
        </footer>
      </div>
    </Modal>
  );
}
