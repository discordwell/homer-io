/** Tells one listener which workspace somebody is looking at. Demo workspaces stand still until then. */
type Listener = (tenantId: string) => Promise<void> | undefined;

let listener: Listener | null = null;

export function onVisit(next: Listener): void {
  listener = next;
}

export async function visit(tenantId: string): Promise<void> {
  await listener?.(tenantId);
}
