import type { Consumer } from "kafkajs";
import { config } from "../config";
import { createConsumer } from "../infra/kafka";
import {
  publishRealtime,
  seenRecently,
  subscribeRealtime,
  unsubscribeRealtime,
} from "../infra/redis";
import { generateId } from "../lib/ids";

export interface RealtimeEnvelope {
  id?: number;
  eventId: string;
  projectId: string;
  channel: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface HubClient {
  id: string;
  projectId: string;
  send: (data: string) => void;
  subscriptions: Set<string>;
}

function subscriptionMatches(subscription: string, channel: string): boolean {
  if (subscription.startsWith("collection:")) {
    return subscription === channel;
  }
  if (subscription.startsWith("path:") && channel.startsWith("path:")) {
    const subscribedPath = subscription.slice("path:".length);
    const eventPath = channel.slice("path:".length);
    if (subscribedPath === "/") return true;
    return eventPath === subscribedPath || eventPath.startsWith(`${subscribedPath}/`);
  }
  return false;
}

/**
 * In-process WebSocket fan-out registry.
 *
 * Cross-instance distribution goes through Redis Pub/Sub: every instance subscribes
 * to a project's Redis channel when it has local WebSocket clients for that project.
 * Kafka -> Realtime Event Service -> Redis -> WS Gateway (project.md section 5).
 */
class RealtimeHub {
  private clients = new Map<string, HubClient>();
  private listenPromises = new Map<string, Promise<void>>();

  private async ensureListening(projectId: string): Promise<void> {
    let pending = this.listenPromises.get(projectId);
    if (!pending) {
      pending = subscribeRealtime(projectId, (raw) => this.handleRedisMessage(projectId, raw)).catch(
        (error) => {
          this.listenPromises.delete(projectId);
          throw error;
        },
      );
      this.listenPromises.set(projectId, pending);
    }
    await pending;
  }

  private async releaseIfIdle(projectId: string): Promise<void> {
    for (const client of this.clients.values()) {
      if (client.projectId === projectId) return;
    }
    this.listenPromises.delete(projectId);
    try {
      await unsubscribeRealtime(projectId);
    } catch (error) {
      console.error(`[realtime] failed to unsubscribe project ${projectId}:`, error);
    }
  }

  async register(projectId: string, send: (data: string) => void): Promise<HubClient> {
    const client: HubClient = {
      id: generateId("ws", 12),
      projectId,
      send,
      subscriptions: new Set(),
    };
    this.clients.set(client.id, client);
    try {
      await this.ensureListening(projectId);
    } catch (error) {
      this.clients.delete(client.id);
      throw error;
    }
    return client;
  }

  unregister(clientId: string): void {
    const client = this.clients.get(clientId);
    if (!client) return;
    this.clients.delete(clientId);
    void this.releaseIfIdle(client.projectId);
  }

  subscribe(clientId: string, subscription: string): void {
    this.clients.get(clientId)?.subscriptions.add(subscription);
  }

  unsubscribe(clientId: string, subscription?: string): void {
    const client = this.clients.get(clientId);
    if (!client) return;
    if (subscription) client.subscriptions.delete(subscription);
    else client.subscriptions.clear();
  }

  /** Live in-process connection/subscription counts for a project (analytics). */
  getProjectStats(projectId: string): { connections: number; subscriptions: number } {
    let connections = 0;
    let subscriptions = 0;
    for (const client of this.clients.values()) {
      if (client.projectId !== projectId) continue;
      connections++;
      subscriptions += client.subscriptions.size;
    }
    return { connections, subscriptions };
  }

  sendTo(clientId: string, message: Record<string, unknown>): void {
    const client = this.clients.get(clientId);
    if (!client) return;
    try {
      client.send(JSON.stringify(message));
    } catch {
      // Socket is closing; close handler unregisters it.
    }
  }

  private handleRedisMessage(projectId: string, rawMessage: string): void {
    let envelope: RealtimeEnvelope;
    try {
      envelope = JSON.parse(rawMessage) as RealtimeEnvelope;
    } catch {
      return;
    }
    if (!envelope || envelope.projectId !== projectId) return;

    for (const client of this.clients.values()) {
      if (client.projectId !== projectId) continue;
      for (const subscription of client.subscriptions) {
        if (!subscriptionMatches(subscription, envelope.channel)) continue;
        try {
          client.send(
            JSON.stringify({
              type: "event",
              subscription,
              channel: envelope.channel,
              eventId: envelope.eventId,
              eventType: envelope.eventType,
              data: envelope.payload,
              createdAt: envelope.createdAt,
            }),
          );
        } catch {
          // Ignore broken sockets; close handler cleans them up.
        }
      }
    }
  }
}

export const realtimeHub = new RealtimeHub();

let consumer: Consumer | null = null;

/**
 * Kafka consumer: Outbox relay -> Kafka -> this consumer -> Redis Pub/Sub.
 * Each API instance uses its own consumer group id so every instance sees every event
 * (fan-out across instances); `seenRecently` guards against duplicate deliveries.
 */
export async function startRealtimeConsumer(): Promise<void> {
  const instanceId = process.env.INSTANCE_ID ?? `${process.pid}-${Date.now()}`;
  const groupId = `${config.kafkaConsumerGroup}-${instanceId}`;
  const c = createConsumer(groupId);

  await c.connect();
  await c.subscribe({ topic: config.kafkaTopic, fromBeginning: false });
  await c.run({
    eachMessage: async ({ message }) => {
      if (!message.value) return;
      let envelope: RealtimeEnvelope;
      try {
        envelope = JSON.parse(message.value.toString("utf8")) as RealtimeEnvelope;
      } catch {
        return;
      }
      if (!envelope?.eventId || !envelope?.projectId || !envelope?.channel) return;

      const fresh = await seenRecently(`event:${envelope.eventId}`, 300);
      if (!fresh) return;

      await publishRealtime(envelope.projectId, envelope);
    },
  });

  consumer = c;
  console.log(`[realtime] Kafka consumer started (group ${groupId}, topic ${config.kafkaTopic})`);
}

export async function stopRealtimeConsumer(): Promise<void> {
  if (!consumer) return;
  await consumer.disconnect().catch(() => {});
  consumer = null;
}
