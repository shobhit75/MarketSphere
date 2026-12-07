export type Role = "customer" | "seller";

export interface ServiceHealth {
  status: "ok";
  service: string;
  timestamp: string;
}
