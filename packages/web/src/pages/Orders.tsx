import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { CsvImportWizard } from '../components/CsvImportWizard.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';
import { OrderForm } from '../components/orders/OrderForm.js';
import { OrderPanel } from '../components/orders/OrderPanel.js';
import { PlacePin } from '../components/orders/PlacePin.js';
import { hasPlace, isOpen, type OrderRow } from '../components/orders/types.js';
import { orderStatusEnum, promiseWords, stateWord } from '../components/orders/words.js';
import '../components/orders/orders.css';
import { useToast } from '../components/Toast.js';
import { useOrdersChanged } from '../hooks/useOrdersChanged.js';
import { useAuthStore } from '../stores/auth.js';
import { useOrdersStore } from '../stores/orders.js';
import { useSettingsStore } from '../stores/settings.js';

type Open = { kind: 'order' | 'edit' | 'place'; order: OrderRow } | { kind: 'new' } | { kind: 'file' } | null;

export function OrdersPage() {
  const { orders, page, totalPages, total, loading, error, statusFilter, search, fetchOrders, deleteOrder, importCsv, setStatusFilter, setSearch } = useOrdersStore();
  const { toast } = useToast();
  const ownIndustry = useAuthStore((s) => s.user?.industry ?? null);
  const { orgSettings, fetchSettings } = useSettingsStore();
  const [open, setOpen] = useState<Open>(null);
  const [words, setWords] = useState(search);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => { void fetchOrders(1); }, [statusFilter, search, fetchOrders]);
  useEffect(() => { if (!orgSettings) void fetchSettings(); }, [orgSettings, fetchSettings]);
  useEffect(() => {
    const timer = setTimeout(() => { if (words.trim() !== search) setSearch(words.trim()); }, 250);
    return () => clearTimeout(timer);
  }, [words, search, setSearch]);
  useOrdersChanged(() => void fetchOrders(page));

  const [shown, setShown] = useState(orders);
  if (shown !== orders) { setShown(orders); setPicked(new Set([...picked].filter((id) => orders.some((o) => o.id === id)))); }

  const near = orders.find(hasPlace);
  const last = orders[0]?.deliveryAddress;
  const close = () => setOpen(null);
  async function attempt(work: () => Promise<unknown>, done: string) {
    try { await work(); toast(done, 'success'); } catch (err) { toast(err instanceof Error ? err.message : 'That did not work', 'error'); }
    await fetchOrders(page);
  }
  function saved(order: OrderRow) {
    if (isOpen(order) && !hasPlace(order)) setOpen({ kind: 'place', order });
    else { setOpen(null); toast('Saved', 'success'); }
    void fetchOrders(page);
  }
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });

  return (
    <div className="ord">
      <header className="ord-head">
        <h1>Orders<small>{total}</small></h1>
        <button type="button" className="ord-plain" onClick={() => setOpen({ kind: 'file' })}>From a file</button>
        <button type="button" className="ord-main" onClick={() => setOpen({ kind: 'new' })}>New order</button>
      </header>
      <div className="ord-bar">
        <div className="ord-tabs" role="group" aria-label="Show">
          {['', ...orderStatusEnum.options].map((s) => <button key={s} type="button" aria-pressed={statusFilter === s} onClick={() => setStatusFilter(s)}>{s ? stateWord(s) : 'All'}</button>)}
        </div>
        <input className="ord-find" type="search" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Find a name" aria-label="Find a name" />
      </div>

      {error ? <p className="ord-problem" role="alert">{error}</p>
        : loading && orders.length === 0 ? <LoadingSpinner />
        : orders.length === 0 ? (
          <div className="ord-list ord-none">
            <p>{search || statusFilter ? 'Nothing here.' : 'No orders yet.'}</p>
            {!search && !statusFilter && <button type="button" className="ord-main" onClick={() => setOpen({ kind: 'new' })}>New order</button>}
          </div>
        ) : (
          <ul className="ord-list">
            {orders.map((o) => (
              <li key={o.id} className="ord-row">
                <input type="checkbox" aria-label={`Pick ${o.recipientName}`} checked={picked.has(o.id)} onChange={() => toggle(o.id)} />
                <button type="button" onClick={() => setOpen({ kind: 'order', order: o })}>
                  <span className="ord-name">{o.recipientName}</span>
                  <span className={`ord-street ${isOpen(o) && !hasPlace(o) ? 'ord-missing' : ''}`}>{isOpen(o) && !hasPlace(o) ? 'Not on the map: ' : ''}{o.deliveryAddress.street}, {o.deliveryAddress.city}</span>
                  <span className="ord-promise">{promiseWords(o.timeWindowStart, o.timeWindowEnd)}</span>
                  <span className="ord-count">{o.packageCount === 1 ? '1 parcel' : `${o.packageCount} parcels`}</span>
                  <span className={`ord-state ${o.status}`}>{stateWord(o.status)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      {totalPages > 1 && (
        <nav className="ord-pages" aria-label="Pages">
          <button type="button" className="ord-plain" disabled={page <= 1} onClick={() => void fetchOrders(page - 1)}>Newer</button>
          {page} of {totalPages}
          <button type="button" className="ord-plain" disabled={page >= totalPages} onClick={() => void fetchOrders(page + 1)}>Older</button>
        </nav>
      )}
      {picked.size > 0 && (
        <div className="ord-many">
          {picked.size} picked
          <select aria-label="Mark them as" value="" onChange={(e) => {
            const status = e.target.value;
            void attempt(() => api.post('/orders/batch/status', { orderIds: [...picked], status }), `${picked.size} marked “${stateWord(status)}”`).then(() => setPicked(new Set()));
          }}>
            <option value="" disabled>Mark as</option>
            {orderStatusEnum.options.map((s) => <option key={s} value={s}>{stateWord(s)}</option>)}
          </select>
          <button type="button" className="ord-plain" onClick={() => setPicked(new Set())}>Done</button>
        </div>
      )}

      {open?.kind === 'order' && (
        <OrderPanel order={open.order} onClose={close} onEdit={() => setOpen({ kind: 'edit', order: open.order })} onPlace={() => setOpen({ kind: 'place', order: open.order })}
          onAgain={() => { close(); void attempt(() => api.post(`/orders/${open.order.id}/again`), 'Back with the orders to plan'); }}
          onDelete={() => { close(); void attempt(() => deleteOrder(open.order.id), 'Deleted'); }} />
      )}
      {(open?.kind === 'new' || open?.kind === 'edit') && (
        <OrderForm order={open.kind === 'edit' ? open.order : undefined} industry={orgSettings?.industry ?? ownIndustry}
          city={last && { city: last.city, state: last.state }} onClose={close} onSaved={saved} />
      )}
      {open?.kind === 'place' && (
        <PlacePin order={open.order} near={near && [Number(near.deliveryLng), Number(near.deliveryLat)]} onClose={close}
          onSaved={() => { close(); toast('On the map now', 'success'); void fetchOrders(page); }} />
      )}
      <CsvImportWizard open={open?.kind === 'file'} onClose={close} onImport={importCsv} />
    </div>
  );
}
