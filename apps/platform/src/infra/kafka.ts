import { Kafka, logLevel, type Consumer, type Producer } from "kafkajs";
import { config } from "../config";

/**
 * Bun 1.4 has no built-in Kafka client, so KafkaJS is the only third-party
 * dependency for messaging (SQL and Redis use Bun.sql / Bun's RedisClient).
 */
export const kafka = new Kafka({
  clientId: config.kafkaClientId,
  brokers: [...config.kafkaBrokers],
  logLevel: logLevel.ERROR,
  retry: { retries: 8, initialRetryTime: 200, maxRetryTime: 5_000 },
});

let producerPromise: Promise<Producer> | null = null;

export function getProducer(): Promise<Producer> {
  producerPromise ??= (async () => {
    const producer = kafka.producer({
      allowAutoTopicCreation: true,
      idempotent: false,
    });
    await producer.connect();
    return producer;
  })();
  return producerPromise;
}

export function createConsumer(groupId: string = config.kafkaConsumerGroup): Consumer {
  return kafka.consumer({
    groupId,
    sessionTimeout: 30_000,
    allowAutoTopicCreation: true,
  });
}

export async function ensureKafkaTopic(): Promise<void> {
  const admin = kafka.admin();
  try {
    await admin.connect();
    const topics = await admin.listTopics();
    if (!topics.includes(config.kafkaTopic)) {
      await admin.createTopics({
        waitForLeaders: true,
        topics: [{ topic: config.kafkaTopic, numPartitions: 3, replicationFactor: 1 }],
      });
    }
  } finally {
    await admin.disconnect().catch(() => {});
  }
}

export async function pingKafka(): Promise<boolean> {
  const admin = kafka.admin();
  try {
    await admin.connect();
    await admin.describeCluster();
    return true;
  } catch {
    return false;
  } finally {
    await admin.disconnect().catch(() => {});
  }
}
