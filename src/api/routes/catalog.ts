import { Router } from 'express';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { InvalidRequestError } from '../../inventory/reservations.js';
import { authenticate, requireRoles } from '../middleware/auth.js';
import {
  ProcessingServiceError,
  type FeedRankInput,
  type ProcessingClient,
  type RecommendationInput,
} from '../../processing/client.js';

const MAX_CATALOG_ROWS = 5000;
const MAX_CANDIDATES = 500;
const MAX_MINOR = Number.MAX_SAFE_INTEGER;
const MAX_BIGINT = 9_223_372_036_854_775_807n;

interface CatalogRow {
  productId: string;
  productName: string;
  description: string | null;
  category: string;
  sellerId: string;
  skuId: string;
  skuCode: string;
  attributes: Record<string, unknown>;
  priceMinor: string;
  currency: string;
  availableQuantity: number;
  createdAt: Date;
}

function parsePositiveInt(value: unknown, fallback: number, maximum: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new InvalidRequestError('Pagination and limit values must be positive integers within the allowed range');
  }
  return parsed;
}

function parseCurrency(value: unknown): string {
  const currency = value === undefined ? 'INR' : String(value).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new InvalidRequestError('currency must be a three-letter ISO currency code');
  }
  return currency;
}

function parseMinor(value: unknown, label: string): number {
  const raw = typeof value === 'number' ? String(value) : value;
  if (
    typeof raw !== 'string'
    || !/^[1-9]\d{0,15}$/.test(raw)
    || !Number.isSafeInteger(Number(raw))
    || Number(raw) > MAX_MINOR
  ) {
    throw new InvalidRequestError(label + ' must be a positive integer within the supported safe range');
  }
  return Number(raw);
}

function parseStringList(value: unknown, label: string, maximum: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maximum) {
    throw new InvalidRequestError(label + ' must be an array within the allowed size');
  }
  const normalized = value.map((entry) => {
    if (typeof entry !== 'string' || !entry.trim() || entry.trim().length > 80) {
      throw new InvalidRequestError(label + ' entries must be non-empty strings of at most 80 characters');
    }
    return entry.trim();
  });
  return [...new Set(normalized)];
}

function parseExcludedProductIds(value: unknown): string[] {
  const ids = parseStringList(value, 'excludedProductIds', 100);
  for (const id of ids) {
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > MAX_BIGINT) {
      throw new InvalidRequestError('excludedProductIds must contain positive product database IDs');
    }
  }
  return ids;
}

function relevanceScore(productName: string, query: string): number {
  if (!query) return 0;
  const name = productName.toLocaleLowerCase();
  const normalized = query.toLocaleLowerCase();
  if (name === normalized) return 100;
  if (name.startsWith(normalized)) return 85;
  if (name.includes(normalized)) return 70;
  return 0;
}

function ageInDays(createdAt: Date): number {
  const timestamp = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
  if (!Number.isFinite(timestamp)) return 3650;
  return Math.min(3650, Math.max(0, Math.floor((Date.now() - timestamp) / 86_400_000)));
}

interface CandidateSet {
  rowsByProductId: Map<string, CatalogRow>;
  feedCandidates: FeedRankInput['candidates'];
  recommendationCandidates: RecommendationInput['candidates'];
  candidateCount: number;
  truncated: boolean;
}

function buildCandidateSet(rows: CatalogRow[], query: string): CandidateSet {
  // A product is represented by its cheapest in-stock SKU (or cheapest SKU
  // when all variants are out of stock), so prices and inventory stay aligned.
  const ordered = [...rows].sort((left, right) => {
    const stockOrder = Number(right.availableQuantity > 0) - Number(left.availableQuantity > 0);
    if (stockOrder !== 0) return stockOrder;
    const leftPrice = BigInt(left.priceMinor);
    const rightPrice = BigInt(right.priceMinor);
    if (leftPrice !== rightPrice) return leftPrice < rightPrice ? -1 : 1;
    const leftSku = BigInt(left.skuId);
    const rightSku = BigInt(right.skuId);
    return leftSku < rightSku ? -1 : leftSku > rightSku ? 1 : 0;
  });

  const rowsByProductId = new Map<string, CatalogRow>();
  for (const row of ordered) {
    if (!rowsByProductId.has(row.productId)) rowsByProductId.set(row.productId, row);
  }

  const selected = [...rowsByProductId.entries()].slice(0, MAX_CANDIDATES);
  const feedCandidates: FeedRankInput['candidates'] = [];
  const recommendationCandidates: RecommendationInput['candidates'] = [];
  const cappedRows = new Map<string, CatalogRow>();

  for (const [productId, row] of selected) {
    const priceMinor = Number(row.priceMinor);
    if (!Number.isSafeInteger(priceMinor) || priceMinor < 1) {
      throw new ProcessingServiceError(
        'PROCESSING_INPUT_OUT_OF_RANGE',
        422,
        'A catalog price is outside the supported processing range.',
      );
    }

    cappedRows.set(productId, row);
    feedCandidates.push({
      product_id: productId,
      category: row.category,
      price_minor: priceMinor,
      available_quantity: row.availableQuantity,
      relevance_score: relevanceScore(row.productName, query),
      // Popularity events are not yet collected; do not fabricate a score.
      popularity_score: 0,
      age_days: ageInDays(row.createdAt),
    });
    recommendationCandidates.push({
      product_id: productId,
      category: row.category,
      price_minor: priceMinor,
      available_quantity: row.availableQuantity,
      popularity_score: 0,
    });
  }

  return {
    rowsByProductId: cappedRows,
    feedCandidates,
    recommendationCandidates,
    candidateCount: rowsByProductId.size,
    truncated: rowsByProductId.size > MAX_CANDIDATES || rows.length >= MAX_CATALOG_ROWS,
  };
}

function rankedProduct(row: CatalogRow) {
  return {
    id: row.productId,
    name: row.productName,
    description: row.description,
    category: row.category,
    sellerId: row.sellerId,
    sku: {
      id: row.skuId,
      code: row.skuCode,
      priceMinor: row.priceMinor,
      currency: row.currency.trim(),
      availableQuantity: row.availableQuantity,
      attributes: row.attributes ?? {},
    },
  };
}

const productQuery = (db: Kysely<Database>) =>
  db
    .selectFrom('products')
    .innerJoin('sellers', 'sellers.id', 'products.seller_id')
    .innerJoin('skus', 'skus.product_id', 'products.id')
    .leftJoin('inventory', 'inventory.sku_id', 'skus.id')
    .select([
      'products.id as productId',
      'products.name as productName',
      'products.description as description',
      'products.category as category',
      'products.seller_id as sellerId',
      'products.created_at as createdAt',
      'skus.id as skuId',
      'skus.sku_code as skuCode',
      'skus.attributes as attributes',
      'skus.price_minor as priceMinor',
      'skus.currency as currency',
      sql<number>`coalesce(sum(inventory.on_hand - inventory.reserved), 0)::integer`.as('availableQuantity'),
    ])
    .where('products.status', '=', 'active')
    .where('sellers.status', '=', 'active')
    .where('skus.status', '=', 'active')
    .groupBy([
      'products.id',
      'products.name',
      'products.description',
      'products.category',
      'products.seller_id',
      'products.created_at',
      'skus.id',
      'skus.sku_code',
      'skus.attributes',
      'skus.price_minor',
      'skus.currency',
    ]);

export function catalogRouter(
  db: Kysely<Database>,
  processing: ProcessingClient,
): Router {
  const router = Router();

  router.get('/feed', async (req, res) => {
    const limit = parsePositiveInt(req.query.limit, 20, 100);
    const currency = parseCurrency(req.query.currency);
    const queryText = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const category = typeof req.query.category === 'string'
      ? req.query.category.trim().slice(0, 80)
      : '';

    let query = productQuery(db).where('skus.currency', '=', currency);
    if (category) query = query.where('products.category', '=', category);

    const rows = await query
      .orderBy('products.id')
      .orderBy('skus.price_minor')
      .limit(MAX_CATALOG_ROWS)
      .execute() as CatalogRow[];

    const candidates = buildCandidateSet(rows, queryText);
    if (candidates.feedCandidates.length === 0) {
      res.status(200).json({
        data: {
          currency,
          returned: 0,
          rankingVersion: 'weighted-v1',
          candidateCount: 0,
          truncated: false,
          items: [],
        },
      });
      return;
    }

    const ranked = await processing.rankFeed({
      candidates: candidates.feedCandidates,
      include_out_of_stock: false,
      limit,
    });

    const items = ranked.items.map((item) => {
      const row = candidates.rowsByProductId.get(item.product_id);
      if (!row) {
        throw new ProcessingServiceError(
          'PROCESSING_INVALID_RESPONSE',
          502,
          'The processing service returned an unknown catalog product.',
        );
      }
      return {
        rank: item.rank,
        scoreBps: item.score_bps,
        product: rankedProduct(row),
      };
    });

    res.status(200).json({
      data: {
        currency,
        returned: items.length,
        rankingVersion: ranked.ranking_version,
        candidateCount: candidates.candidateCount,
        truncated: candidates.truncated,
        items,
      },
    });
  });

  router.post('/recommendations', authenticate(db), requireRoles('customer'), async (req, res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? req.body as Record<string, unknown>
      : {};
    const limit = parsePositiveInt(body.limit, 20, 100);
    const currency = parseCurrency(body.currency);
    const preferredCategories = parseStringList(body.preferredCategories, 'preferredCategories', 20);
    const recentlyViewedCategories = parseStringList(body.recentlyViewedCategories, 'recentlyViewedCategories', 20);
    const excludedProductIds = parseExcludedProductIds(body.excludedProductIds);
    const maxPriceMinor = body.maxPriceMinor === undefined || body.maxPriceMinor === null
      ? undefined
      : parseMinor(body.maxPriceMinor, 'maxPriceMinor');

    const rows = await productQuery(db)
      .where('skus.currency', '=', currency)
      .orderBy('products.id')
      .orderBy('skus.price_minor')
      .limit(MAX_CATALOG_ROWS)
      .execute() as CatalogRow[];

    const candidates = buildCandidateSet(rows, '');
    if (candidates.recommendationCandidates.length === 0) {
      res.status(200).json({
        data: {
          currency,
          returned: 0,
          fallbackUsed: false,
          rankingVersion: 'category-affinity-v1',
          candidateCount: 0,
          truncated: false,
          items: [],
        },
      });
      return;
    }

    const ranked = await processing.recommend({
      candidates: candidates.recommendationCandidates,
      preferred_categories: preferredCategories,
      recently_viewed_categories: recentlyViewedCategories,
      excluded_product_ids: excludedProductIds,
      ...(maxPriceMinor === undefined ? {} : { max_price_minor: maxPriceMinor }),
      limit,
    });

    const items = ranked.items.map((item) => {
      const row = candidates.rowsByProductId.get(item.product_id);
      if (!row) {
        throw new ProcessingServiceError(
          'PROCESSING_INVALID_RESPONSE',
          502,
          'The processing service returned an unknown catalog product.',
        );
      }
      return {
        rank: item.rank,
        scoreBps: item.score_bps,
        reason: item.reason,
        product: rankedProduct(row),
      };
    });

    res.status(200).json({
      data: {
        currency,
        returned: items.length,
        fallbackUsed: ranked.fallback_used,
        rankingVersion: ranked.ranking_version,
        candidateCount: candidates.candidateCount,
        truncated: candidates.truncated,
        items,
      },
    });
  });

  router.get('/products', async (req, res) => {
    const limit = parsePositiveInt(req.query.limit, 20, 100);
    const page = parsePositiveInt(req.query.page, 1, 1_000_000);
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 80) : '';

    let query = productQuery(db);
    if (search) query = query.where('products.name', 'ilike', '%' + search + '%');
    if (category) query = query.where('products.category', '=', category);

    const rows = await query
      .orderBy('products.id')
      .orderBy('skus.id')
      .limit(limit)
      .offset((page - 1) * limit)
      .execute();

    res.status(200).json({
      data: rows,
      pagination: { page, limit, returned: rows.length },
    });
  });

  router.get('/products/:productId', async (req, res) => {
    if (!/^[1-9]\d{0,18}$/.test(req.params.productId)) {
      throw new InvalidRequestError('productId must be a positive database ID');
    }
    const rows = await productQuery(db)
      .where('products.id', '=', req.params.productId)
      .orderBy('skus.id')
      .execute();

    if (rows.length === 0) {
      res.status(404).json({
        error: {
          code: 'PRODUCT_NOT_FOUND',
          message: 'Product was not found.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }
    res.status(200).json({ data: rows });
  });

  return router;
}
