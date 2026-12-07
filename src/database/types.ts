import type { ColumnType, Generated } from 'kysely';

// Hand-written types for the tables the application code touches so far.
// The SQL migrations are the source of truth: a TypeScript type documents
// intent, it never replaces a database constraint.
// bigint columns come back from node-postgres as strings.
type BigId = ColumnType<string, string | number, string | number>;
type NullableBigId = ColumnType<string | null, string | number | null | undefined, string | number | null>;
type WithDefault<T> = ColumnType<T, T | undefined, T>;

export type ReservationStatus = 'active' | 'committed' | 'released' | 'expired';
export type StockMovementKind =
  | 'receipt'
  | 'reserve'
  | 'release'
  | 'commit'
  | 'adjustment'
  | 'return_restock';

export interface InventoryTable {
  sku_id: BigId;
  warehouse_id: BigId;
  on_hand: number;
  reserved: number;
  updated_at: Generated<Date>;
}

export interface ReservationsTable {
  id: Generated<string>;
  order_id: NullableBigId;
  sku_id: BigId;
  warehouse_id: BigId;
  quantity: number;
  status: WithDefault<ReservationStatus>;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  created_at: Generated<Date>;
}

export interface StockMovementsTable {
  id: Generated<string>;
  sku_id: BigId;
  warehouse_id: BigId;
  kind: StockMovementKind;
  delta_on_hand: WithDefault<number>;
  delta_reserved: WithDefault<number>;
  reservation_id: NullableBigId;
  order_id: NullableBigId;
  note: ColumnType<string | null, string | null | undefined, string | null>;
  idempotency_key: string;
  created_at: Generated<Date>;
}

export interface Database {
  inventory: InventoryTable;
  reservations: ReservationsTable;
  stock_movements: StockMovementsTable;
}
