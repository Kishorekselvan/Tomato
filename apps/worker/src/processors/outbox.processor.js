import { processOutboxBatch } from '../../../api/src/infrastructure/events/outbox.service.js';

export async function processOutboxTick() {
  return processOutboxBatch();
}
