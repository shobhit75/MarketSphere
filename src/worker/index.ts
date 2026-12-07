import "dotenv/config";
import { Worker } from "bullmq";
import Redis from "ioredis";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

const worker = new Worker(
  "marketsphere-jobs",
  async (job) => {
    // Fail unknown jobs rather than acknowledging work that has no handler.
    throw new Error("No processor is registered for job type: " + job.name);
  },
  { connection, concurrency: 5 },
);

worker.on("ready", () => {
  console.log(JSON.stringify({ level: "info", event: "worker_ready", queue: "marketsphere-jobs" }));
});

worker.on("failed", (job, error) => {
  console.error(
    JSON.stringify({
      level: "error",
      event: "job_failed",
      jobId: job?.id,
      jobName: job?.name,
      errorName: error.name,
    }),
  );
});

worker.on("error", (error) => {
  console.error(JSON.stringify({ level: "error", event: "worker_error", errorName: error.name }));
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: "info", event: "worker_shutdown_started", signal }));
  await worker.close();
  await connection.quit();
  console.log(JSON.stringify({ level: "info", event: "worker_shutdown_complete" }));
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
