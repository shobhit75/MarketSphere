export interface PriceQuoteInput {
  currency: string;
  lines: Array<{ sku_id: string; unit_price_minor: number; quantity: number }>;
  discount_bps: number;
  shipping_minor: number;
}

export interface PriceQuoteResult {
  quote_id: string;
  currency: string;
  lines: Array<{
    sku_id: string;
    quantity: number;
    unit_price_minor: number;
    subtotal_minor: number;
    discount_minor: number;
    total_minor: number;
  }>;
  subtotal_minor: number;
  discount_minor: number;
  shipping_minor: number;
  total_minor: number;
}

export interface FeedRankInput {
  candidates: Array<{
    product_id: string;
    category: string;
    price_minor: number;
    available_quantity: number;
    relevance_score: number;
    popularity_score: number;
    age_days: number;
  }>;
  include_out_of_stock: boolean;
  limit: number;
}

export interface FeedRankResult {
  returned: number;
  ranking_version: string;
  items: Array<{
    product_id: string;
    category: string;
    price_minor: number;
    available_quantity: number;
    score_bps: number;
    rank: number;
  }>;
}

export interface RecommendationInput {
  candidates: Array<{
    product_id: string;
    category: string;
    price_minor: number;
    available_quantity: number;
    popularity_score: number;
  }>;
  preferred_categories: string[];
  recently_viewed_categories: string[];
  excluded_product_ids: string[];
  max_price_minor?: number;
  limit: number;
}

export interface RecommendationResult {
  returned: number;
  fallback_used: boolean;
  ranking_version: string;
  items: Array<{
    product_id: string;
    category: string;
    price_minor: number;
    available_quantity: number;
    score_bps: number;
    rank: number;
    reason: string;
  }>;
}

export interface ProcessingClient {
  quote(input: PriceQuoteInput): Promise<PriceQuoteResult>;
  rankFeed(input: FeedRankInput): Promise<FeedRankResult>;
  recommend(input: RecommendationInput): Promise<RecommendationResult>;
}

export class ProcessingServiceError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: 422 | 502 | 504,
    message: string,
  ) {
    super(message);
    this.name = 'ProcessingServiceError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isQuoteResult(value: unknown): value is PriceQuoteResult {
  return isRecord(value)
    && typeof value.quote_id === 'string'
    && typeof value.currency === 'string'
    && Array.isArray(value.lines)
    && typeof value.total_minor === 'number';
}

function isFeedResult(value: unknown): value is FeedRankResult {
  return isRecord(value)
    && typeof value.returned === 'number'
    && typeof value.ranking_version === 'string'
    && Array.isArray(value.items);
}

function isRecommendationResult(value: unknown): value is RecommendationResult {
  return isRecord(value)
    && typeof value.returned === 'number'
    && typeof value.fallback_used === 'boolean'
    && typeof value.ranking_version === 'string'
    && Array.isArray(value.items);
}

export function createProcessingClient(options: {
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
} = {}): ProcessingClient {
  const baseUrl = (options.baseUrl ?? process.env.PROCESSING_SERVICE_URL ?? 'http://127.0.0.1:8000')
    .replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? Number(process.env.PROCESSING_TIMEOUT_MS ?? 1500);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new Error('PROCESSING_SERVICE_URL must be a valid HTTP(S) URL');
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('PROCESSING_SERVICE_URL must use HTTP or HTTPS');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new Error('PROCESSING_TIMEOUT_MS must be an integer between 1 and 30000');
  }

  async function post<T>(
    path: string,
    input: unknown,
    validate: (value: unknown) => value is T,
  ): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(baseUrl + path, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(input),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new ProcessingServiceError(
          'PROCESSING_UPSTREAM_ERROR',
          502,
          'The processing service could not complete the request.',
        );
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new ProcessingServiceError(
          'PROCESSING_INVALID_RESPONSE',
          502,
          'The processing service returned an invalid response.',
        );
      }

      if (!validate(payload)) {
        throw new ProcessingServiceError(
          'PROCESSING_INVALID_RESPONSE',
          502,
          'The processing service returned an invalid response.',
        );
      }
      return payload;
    } catch (error) {
      if (error instanceof ProcessingServiceError) throw error;
      if (controller.signal.aborted) {
        throw new ProcessingServiceError(
          'PROCESSING_TIMEOUT',
          504,
          'The processing service did not respond before the request timed out.',
        );
      }
      throw new ProcessingServiceError(
        'PROCESSING_UNAVAILABLE',
        502,
        'The processing service is temporarily unavailable.',
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    quote: (input) => post('/pricing/quote', input, isQuoteResult),
    rankFeed: (input) => post('/feed/rank', input, isFeedResult),
    recommend: (input) => post('/recommendations/rank', input, isRecommendationResult),
  };
}
