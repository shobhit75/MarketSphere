"use client";

import { useEffect, useState } from "react";
import type { ServiceHealth } from "@marketsphere/contracts";

type State = "checking" | "online" | "offline";

const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
const processingBase = process.env.NEXT_PUBLIC_PROCESSING_BASE_URL ?? "http://localhost:8000";

const services = [
  { name: "Express API", url: apiBase + "/health/live" },
  { name: "FastAPI processing", url: processingBase + "/health/live" },
];

export function ServiceStatus() {
  const [states, setStates] = useState<Record<string, State>>({
    "Express API": "checking",
    "FastAPI processing": "checking",
  });

  useEffect(() => {
    let active = true;

    void Promise.all(
      services.map(async (service) => {
        try {
          const response = await fetch(service.url, { cache: "no-store" });
          if (!response.ok) throw new Error("Health check failed");
          const body = (await response.json()) as ServiceHealth;
          if (body.status !== "ok") throw new Error("Service is not healthy");
          return [service.name, "online"] as const;
        } catch {
          return [service.name, "offline"] as const;
        }
      }),
    ).then((results) => {
      if (active) setStates(Object.fromEntries(results));
    });

    return () => {
      active = false;
    };
  }, []);

  return (
    <ul className="health-list">
      {services.map((service) => (
        <li key={service.name}>
          <span>{service.name}</span>
          <strong className={"status status-" + states[service.name]}>
            {states[service.name]}
          </strong>
        </li>
      ))}
    </ul>
  );
}
