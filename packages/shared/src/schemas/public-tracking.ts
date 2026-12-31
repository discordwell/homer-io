import { z } from 'zod';

const time = z.string().datetime();
const lngLat = z.tuple([z.number(), z.number()]);
const span = z.object({ from: time, to: time });

/** Where the van is. `exact` is false while it stands near another customer's home: then `at` is only the neighborhood. */
const vanSchema = z.object({ at: lngLat, exact: z.boolean() });

/**
 * One delivery is in one of these states, and each has its own picture and
 * words on the page. Only the states on the road carry the van.
 */
export const trackingStateSchema = z.discriminatedUnion('is', [
  z.object({ is: z.literal('received') }),
  z.object({ is: z.literal('planned'), day: time, window: span.nullable() }),
  z.object({ is: z.literal('on_way'), stopsBefore: z.number().int().positive(), window: span.nullable(), van: vanSchema.nullable() }),
  z.object({ is: z.literal('next'), eta: time.nullable(), van: vanSchema.nullable(), way: z.array(lngLat).nullable() }),
  z.object({ is: z.literal('arriving'), van: vanSchema.nullable() }),
  z.object({
    is: z.literal('delivered'),
    at: time.nullable(),
    /** First name of the person who took it. */
    takenBy: z.string().nullable(),
    /** Where the driver left it when nobody took it. */
    left: z.enum(['door', 'neighbor']).nullable(),
    photos: z.array(z.string()),
  }),
  z.object({ is: z.literal('missed'), at: time.nullable(), why: z.enum(['not_home', 'no_access', 'wrong_address', 'other']) }),
  z.object({ is: z.literal('cancelled') }),
]);
export type TrackingState = z.infer<typeof trackingStateSchema>;

/** What the page calls the thing. A gift stays "gift" until it is delivered, a pharmacy's parcel is always "package". */
export const trackingThingSchema = z.enum(['flowers', 'gift', 'furniture', 'food', 'groceries', 'package']);
export type TrackingThing = z.infer<typeof trackingThingSchema>;

export const deliveryPlaceSchema = z.enum(['door', 'neighbor', 'again']);
export type DeliveryPlace = z.infer<typeof deliveryPlaceSchema>;

/** What the customer has to have ready. */
export const trackingTodoSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sign') }),
  z.object({ kind: z.literal('id') }),
  z.object({ kind: z.literal('pay'), amount: z.string().nullable() }),
  z.object({ kind: z.literal('make_room'), people: z.number().int(), assembly: z.boolean() }),
  z.object({ kind: z.literal('old_piece') }),
]);
export type TrackingTodo = z.infer<typeof trackingTodoSchema>;

export const trackingDataSchema = z.object({
  orderId: z.string(),
  /** The server's clock, so that a wrong phone clock does not bend the countdown. */
  now: time,
  timezone: z.string(),
  shop: z.object({
    name: z.string(),
    color: z.string().nullable(),
    phone: z.string().nullable(),
    logoUrl: z.string().nullable(),
  }),
  thing: trackingThingSchema,
  /** First names only. */
  recipient: z.string(),
  driver: z.string().nullable(),
  street: z.string().nullable(),
  home: lngLat.nullable(),
  state: trackingStateSchema,
  /** Set when it will come, or came to nobody, after the promised time. */
  late: z.object({ promisedBy: time }).nullable(),
  /** `from` stays empty before delivery unless the sender allowed it; `message` opens at delivery. */
  gift: z.object({ from: z.string().nullable(), message: z.string().nullable() }).nullable(),
  todo: z.array(trackingTodoSchema),
  wish: z.object({ place: deliveryPlaceSchema.nullable(), note: z.string().nullable() }),
  /** Places the customer may choose now. Empty when somebody has to be there. */
  places: z.array(deliveryPlaceSchema),
  canWrite: z.boolean(),
  thanks: z.string().nullable(),
});
export type TrackingData = z.infer<typeof trackingDataSchema>;

const line = (max: number) => z.string().max(max).transform((s) => s.replace(/\s+/g, ' ').trim());

/** The customer's words to the driver. An empty note or place takes the earlier one back. */
export const trackingWishSchema = z.object({
  place: deliveryPlaceSchema.nullable(),
  note: line(200),
});
export type TrackingWish = z.infer<typeof trackingWishSchema>;

export const trackingThanksSchema = z.object({ text: line(300).pipe(z.string().min(1)) });
