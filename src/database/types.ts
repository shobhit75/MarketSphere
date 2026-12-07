import type { ColumnType, Generated } from 'kysely';

// SQL migrations are the schema source of truth. These types cover the tables
// touched by application queries; database constraints remain authoritative.
// PostgreSQL bigint values are returned by node-postgres as strings.
type BigId = ColumnType<string, string | number, string | number>;
type NullableBigId = ColumnType<string | null, string | number | null | undefined, string | number | null>;
type BigIntAmount = ColumnType<string, string | number, string | number>;
type WithDefault<T> = ColumnType<T, T | undefined, T>;

export type AuthRole = 'customer' | 'seller' | 'support_agent' | 'operations_analyst' | 'finance_admin' | 'platform_admin';

export type ReservationStatus = 'active' | 'committed' | 'released' | 'expired';
export type StockMovementKind =
  | 'receipt'
  | 'reserve'
  | 'release'
  | 'commit'
  | 'adjustment'
  | 'return_restock';

export interface CustomersTable {
  id: Generated<string>;
  email: string;
  full_name: string;
  created_at: Generated<Date>;
}

export interface SellersTable {
  id: Generated<string>;
  legal_name: string;
  email: string;
  status: WithDefault<'pending' | 'active' | 'suspended'>;
  created_at: Generated<Date>;
}

export interface ProductsTable {
  id: Generated<string>;
  seller_id: BigId;
  name: string;
  description: string | null;
  category: string;
  status: WithDefault<'draft' | 'active' | 'archived'>;
  created_at: Generated<Date>;
}

export interface SkusTable {
  id: Generated<string>;
  product_id: BigId;
  seller_id: BigId;
  sku_code: string;
  attributes: ColumnType<Record<string, unknown>, Record<string, unknown> | undefined, Record<string, unknown>>;
  price_minor: BigIntAmount;
  currency: string;
  status: WithDefault<'active' | 'discontinued'>;
  created_at: Generated<Date>;
}

export interface WarehousesTable {
  id: Generated<string>;
  code: string;
  name: string;
  city: string | null;
  created_at: Generated<Date>;
}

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

export interface CartsTable {
  id: Generated<string>;
  customer_id: BigId;
  status: WithDefault<'active' | 'converted' | 'abandoned'>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CartItemsTable {
  cart_id: BigId;
  sku_id: BigId;
  quantity: number;
  added_at: Generated<Date>;
}

export interface OrdersTable {
  id: Generated<string>;
  customer_id: BigId;
  status: WithDefault<'pending' | 'confirmed' | 'paid' | 'cancelled' | 'fulfilled'>;
  currency: string;
  discount_minor: ColumnType<string, string | number | undefined, string | number>;
  total_minor: BigIntAmount;
  idempotency_key: string;
  checkout_cart_id: NullableBigId;
  created_at: Generated<Date>;
}

export interface OrderItemsTable {
  id: Generated<string>;
  order_id: BigId;
  sku_id: BigId;
  seller_id: BigId;
  warehouse_id: BigId;
  quantity: number;
  unit_price_minor: BigIntAmount;
  line_total_minor: Generated<string>;
}

export interface PaymentsTable {
  id: Generated<string>;
  order_id: BigId;
  return_id: NullableBigId;
  kind: 'charge' | 'refund';
  amount_minor: BigIntAmount;
  currency: string;
  status: WithDefault<'pending' | 'succeeded' | 'failed'>;
  provider_ref: ColumnType<string | null, string | null | undefined, string | null>;
  idempotency_key: string;
  created_at: Generated<Date>;
}

export interface PaymentWebhookEventsTable {
  id: Generated<string>;
  provider: string;
  event_id: string;
  payload_sha256: string;
  payment_id: BigId;
  received_at: Generated<Date>;
}

export interface CommissionRulesTable {
  id: Generated<string>;
  seller_id: NullableBigId;
  category: string | null;
  rate_bps: number;
  effective_from: Date;
  effective_to: Date | null;
}

export interface CommissionsTable {
  id: Generated<string>;
  seller_id: BigId;
  order_item_id: BigId;
  return_item_id: NullableBigId;
  kind: 'accrual' | 'reversal';
  base_minor: BigIntAmount;
  rate_bps: number;
  amount_minor: BigIntAmount;
  created_at: Generated<Date>;
}

export type ReturnStatus = 'requested' | 'approved' | 'received' | 'refunded' | 'rejected';

export interface ReturnsTable {
  id: Generated<string>;
  order_id: BigId;
  status: WithDefault<ReturnStatus>;
  reason: string | null;
  created_at: Generated<Date>;
}

export interface ReturnItemsTable {
  id: Generated<string>;
  return_id: BigId;
  order_item_id: BigId;
  quantity: number;
  restock: WithDefault<boolean>;
}

export interface AuthIdentitiesTable {
  subject: string;
  role: AuthRole;
  customer_id: BigId | null;
  seller_id: BigId | null;
  is_active: WithDefault<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Database {
  auth_identities: AuthIdentitiesTable;
  customers: CustomersTable;
  sellers: SellersTable;
  products: ProductsTable;
  skus: SkusTable;
  warehouses: WarehousesTable;
  inventory: InventoryTable;
  reservations: ReservationsTable;
  stock_movements: StockMovementsTable;
  carts: CartsTable;
  cart_items: CartItemsTable;
  orders: OrdersTable;
  order_items: OrderItemsTable;
  payments: PaymentsTable;
  payment_webhook_events: PaymentWebhookEventsTable;
  commission_rules: CommissionRulesTable;
  commissions: CommissionsTable;
  returns: ReturnsTable;
  return_items: ReturnItemsTable;
}
