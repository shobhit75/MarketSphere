from datetime import datetime, timezone

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(
    title="MarketSphere Processing Service",
    version="0.1.0",
    description=(
        "Bounded processing service for deterministic pricing/feed calculations "
        "and product recommendations. PostgreSQL business records remain owned by Express."
    ),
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
