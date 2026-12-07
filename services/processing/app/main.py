import os
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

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
