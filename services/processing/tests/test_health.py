from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_liveness_returns_service_identity() -> None:
    response = client.get("/health/live")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["service"] == "marketsphere-processing"


def test_readiness_is_available_without_database() -> None:
    response = client.get("/health/ready")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
