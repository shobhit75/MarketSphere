import "dotenv/config";
import { createApp } from "./app.js";
import { createDb } from "../database/connection.js";

const port = Number(process.env.API_PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("API_PORT must be a valid TCP port");
}

const db = createDb();
const app = createApp(db);
const server = app.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ level: "info", event: "api_started", port }));
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: "info", event: "api_shutdown_started", signal }));

  server.close(async (error) => {
    try {
      await db.destroy();
      if (error) {
        console.error(JSON.stringify({ level: "error", event: "api_shutdown_failed" }));
        process.exitCode = 1;
      } else {
        console.log(JSON.stringify({ level: "info", event: "api_shutdown_complete" }));
      }
    } catch {
      process.exitCode = 1;
    }
  });
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
