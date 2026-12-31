import type { Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rows = vi.fn();
const saved = vi.fn();
const sendSms = vi.fn(async () => ({ success: true, providerId: 'p1' }));

vi.mock('../lib/db.js', () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => rows() }) }) }),
    update: () => ({ set: (values: unknown) => { saved(values); return { where: async () => {} }; } }),
  },
}));
vi.mock('./providers/sms.js', () => ({ sendSms }));
vi.mock('./providers/email.js', () => ({ sendEmail: vi.fn() }));

const { processCustomerNotification } = await import('./customer-notification.js');
const job = { data: { tenantId: 't', orderId: 'o', trigger: 'delivered', logId: 'l', templateId: 'x' } } as Job;
const entry = { id: 'l', channel: 'sms', recipient: '(415) 555-0123', body: 'Hello' };

/** A demo workspace is full of invented people. On a server with Twilio keys they were sent real messages. */
describe('customer messages of a demo workspace', () => {
  beforeEach(() => { rows.mockReset(); saved.mockReset(); sendSms.mockClear(); });

  it('are logged as sent and go to nobody', async () => {
    rows.mockReturnValueOnce([entry]).mockReturnValueOnce([{ isDemo: true }]);
    await processCustomerNotification(job as never);
    expect(sendSms).not.toHaveBeenCalled();
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ status: 'sent' }));
  });

  it('of a real shop go out', async () => {
    rows.mockReturnValueOnce([entry]).mockReturnValueOnce([{ isDemo: false }]);
    await processCustomerNotification(job as never);
    expect(sendSms).toHaveBeenCalledOnce();
  });
});
