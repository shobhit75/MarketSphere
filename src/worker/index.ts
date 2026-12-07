import "dotenv/config";
import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { createDb } from "../database/connection.js";
import { expireDueReservations } from "../inventory/reservation-expiry.js";

const queueName = "marketsphere-jobs";
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const expiryIntervalMs = 30_000;
const expiryBatchSize = 100;

const db = createDb();
const queueConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
const workerConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
const queue = new Queue(queueName, { connection: queueConnection });

const worker = new Worker(
  queueName,
  async (job) => {
    if (job.name === "expire-reservations") {
      const result = await expireDueReservations(db, expiryBatchSize);
      console.log(JSON.stringify({
        level: "info",
        event: "reservation_expiry_batch_complete",
        jobId: job.id,
        ...result,
      }));
      return result;
    }

    // Unknown jobs must fail visibly instead of being acknowledged and lost.
    throw new Error("No processor is registered for job type: " + job.name);
  },
  { connection: workerConnection, concurrency: 1 },
);

worker.on("ready", () => {
  console.log(JSON.stringify({ level: "info", event: "worker_ready", queue: queueName }));
});

worker.on("failed", (job, error) => {
  console.error(JSON.stringify({
    level: "error",
    event: "job_failed",
    jobId: job?.id,
    jobName: job?.name,
    errorName: error.name,
  }));
});

worker.on("error", (error) => {
  console.error(JSON.stringify({ level: "error", event: "worker_error", errorName: error.name }));
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: "info", event: "worker_shutdown_started", signal }));

  try {
    // Worker.close waits for active jobs to finish before the DB connection closes.
    await worker.close();
    await queue.close();
    await db.destroy();
    await Promise.all([workerConnection.quit(), queueConnection.quit()]);
    console.log(JSON.stringify({ level: "info", event: "worker_shutdown_complete" }));
  } catch (error) {
    console.error(JSON.stringify({
      level: "error",
      event: "worker_shutdown_failed",
      errorName: error instanceof Error ? error.name : "UnknownError",
    }));
    process.exitCode = 1;
  }
}

async function start() {
  // One scan shortly after startup avoids leaving expired holds until the first
  // scheduled interval. Repeated worker restarts are harmless because release
  // uses a conditional state transition and a unique ledger idempotency key.
  await queue.add("expire-reservations", {}, {
    jobId: "reservation-expiry-startup-" + process.pid,
    attempts: 5,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: 100,
    removeOnFail: 1_000,
  });

  // BullMQ de-duplicates this repeatable schedule by its repeat configuration.
  await queue.add("expire-reservations", {}, {
    repeat: { every: expiryIntervalMs },
    attempts: 5,
    backoff: { type: "exponential", delay: 1_000 },
    removeOnComplete: 100,
    removeOnFail: 1_000,
  });

  console.log(JSON.stringify({
    level: "info",
    event: "reservation_expiry_schedule_registered",
    intervalMs: expiryIntervalMs,
    batchSize: expiryBatchSize,
  }));
}

void start().catch(async (error: unknown) => {
  console.error(JSON.stringify({
    level: "error",
    event: "worker_start_failed",
    errorName: error instanceof Error ? error.name : "UnknownError",
  }));
  process.exitCode = 1;
  await shutdown("STARTUP_FAILURE");
});

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
