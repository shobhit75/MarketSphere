import os
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .feed import FeedRankInput, FeedRankResult, rank_feed
from .pricing import PriceQuoteInput, PriceQuoteResult, calculate_quote
from .recommendations import RecommendationInput, RecommendationResult, recommend

app = FastAPI(
    title="MarketSphere Processing Service",
    version="0.1.0",
    description=(
        "Bounded processing service for deterministic pricing/feed calculations "
        "and product recommendations. PostgreSQL business records remain owned by Express."
    ),
)

allowed_origins = [
    origin.strip()
    for origin in os.getenv("FRONTEND_ORIGIN", "http://localhost:3000").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class HealthResponse(BaseModel):
    status: str
    service: str
    timestamp: str


def health_payload() -> HealthResponse:
    return HealthResponse(
        status="ok",
        service="marketsphere-processing",
        timestamp=datetime.now(timezone.utc).isoformat(),
    )


@app.get("/health/live", response_model=HealthResponse, tags=["health"])
async def live() -> HealthResponse:
    return health_payload()


@app.get("/health/ready", response_model=HealthResponse, tags=["health"])
async def ready() -> HealthResponse:
    # This service is stateless at scaffold stage; readiness has no database dependency.
    return health_payload()


@app.post("/pricing/quote", response_model=PriceQuoteResult, tags=["pricing"])
async def price_quote(request: PriceQuoteInput) -> PriceQuoteResult:
    try:
        return calculate_quote(request)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/feed/rank", response_model=FeedRankResult, tags=["feed"])
async def rank_product_feed(request: FeedRankInput) -> FeedRankResult:
    return rank_feed(request)


@app.post("/recommendations/rank", response_model=RecommendationResult, tags=["recommendations"])
async def rank_recommendations(request: RecommendationInput) -> RecommendationResult:
    return recommend(request)
