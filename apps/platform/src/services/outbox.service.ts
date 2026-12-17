import { config } from "../config";
import { appSql, type Tx } from "../db/client";
import { newEventId } from "../lib/ids";
import { getProducer } from "../infra/kafka";

export interface OutboxInsert {
  projectId: string;
  /** Realtime routing channel: `collection:<name>` or `path:/some/path`. */
  topic: string;
  eventType: string;
  payload: Record<string, unknown>;
}

/**
 * Inserts an outbox row on the *same transaction* handle as the data mutation.
 * This is the only safe way to emit events: either both commit or neither does.
 */
export async function insertOutboxEvent(tx: Tx, event: OutboxInsert): Promise<void> {
  const eventId = newEventId();
  await tx`
    insert into platform.outbox_events (event_id, project_id, topic, event_type, payload)
    values (${eventId}, ${event.projectId}, ${event.topic}, ${event.eventType}, ${tx.json(event.payload)})
  `;
}

export interface RelayHandle {
  stop(): void;
}

const RELAY_INTERVAL_MS = 250;
const RELAY_BATCH_SIZE = 100;

async function relayBatch(): Promise<number> {
  let published = 0;

  await appSql.begin(async (tx) => {
    // Lock a batch of unpublished events; SKIP LOCKED lets several relay instances
    // run concurrently without publishing the same row twice (at-least-once overall).
    const rows = await tx`
      select id, event_id, project_id, topic, event_type, payload, created_at
      from platform.outbox_events
      where published_at is null
      order by id asc
      limit ${RELAY_BATCH_SIZE}
      for update skip locked
    `;
    if (rows.length === 0) return;

    const producer = await getProducer();
    const messages = rows.map((row: any) => ({
      key: String(row.project_id),
      value: JSON.stringify({
        id: Number(row.id),
        eventId: String(row.event_id),
        projectId: String(row.project_id),
        channel: String(row.topic),
        eventType: String(row.event_type),
        payload: row.payload,
        createdAt: new Date(row.created_at).toISOString(),
      }),
    }));

    // Publish to Kafka while holding the row locks. If the broker is unavailable the
    // transaction rolls back and the same outbox rows are retried on the next tick.
    await producer.send({
      topic: config.kafkaTopic,
      messages,
    });

    const ids = rows.map((row: any) => Number(row.id));
    await tx`
      update platform.outbox_events
      set published_at = now(), attempts = attempts + 1, last_error = null
      where id = any(${tx.array(ids, "int8")})
    `;
    published = ids.length;
  });

  return published;
}

/**
 * Starts the outbox relay loop (Kafka producer side).
 * In a split-microservice deployment this would run as a dedicated "event-service" process.
 */
export function startOutboxRelay(): RelayHandle {
  let running = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let consecutiveErrors = 0;

  const tick = async () => {
    if (!running) return;
    try {
      const count = await relayBatch();
      consecutiveErrors = 0;
      if (count > 0) console.log(`[outbox] published ${count} event(s) to ${config.kafkaTopic}`);
    } catch (error) {
      consecutiveErrors++;
      if (consecutiveErrors <= 3 || consecutiveErrors % 20 === 0) {
        console.error("[outbox] relay error:", error instanceof Error ? error.message : error);
      }
    } finally {
      if (running) timer = setTimeout(tick, RELAY_INTERVAL_MS);
    }
  };

  void tick();

  return {
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
