export interface OrderRow {
  id: string;
  externalId: string | null;
  status: string;
  priority: string;
  recipientName: string;
  recipientPhone: string | null;
  recipientEmail: string | null;
  deliveryAddress: { street: string; city: string; state: string; zip: string; country: string };
  deliveryLat: string | null;
  deliveryLng: string | null;
  timeWindowStart: string | null;
  timeWindowEnd: string | null;
  packageCount: number;
  weight: string | null;
  volume: string | null;
  notes: string | null;
  routeId: string | null;
  stopSequence: number | null;
  createdAt: string;
}

export const isOpen = (o: Pick<OrderRow, 'status'>) => o.status === 'received' || o.status === 'assigned' || o.status === 'in_transit';
export const hasPlace = (o: Pick<OrderRow, 'deliveryLat' | 'deliveryLng'>) => o.deliveryLat !== null && o.deliveryLng !== null;
