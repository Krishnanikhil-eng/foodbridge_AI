from typing import Literal, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.config import settings
from app.database import get_supabase_client
from app.routers.diet_plans import router as diet_plans_router
from app.routers.grocery import router as grocery_router
from app.services.ai_service import AIProviderError, get_ai_service

app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    description="FoodBridge AI - Backend API Foundation",
)

app.include_router(diet_plans_router)
app.include_router(grocery_router)

# CORS middleware for frontend communication
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        settings.frontend_url,
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AITestRequest(BaseModel):
    provider: Optional[Literal["gemini", "groq"]] = None
    task: Literal["nutrition", "assistant"] = "assistant"
    prompt: str = Field(
        default="Reply in one short sentence confirming you are reachable.",
        min_length=1,
        max_length=1000,
    )
    allow_fallback: bool = True


@app.get("/")
def root():
    return {
        "message": "Welcome to FoodBridge AI API",
        "docs": "/docs",
        "health": "/health",
    }


@app.get("/health")
def health_check():
    supabase_configured = get_supabase_client() is not None
    return {
        "status": "healthy",
        "service": "FoodBridge AI Backend",
        "environment": settings.environment,
        "database": "configured" if supabase_configured else "not_configured",
    }


@app.get("/ai/status")
def ai_status():
    """Report AI provider configuration status without exposing any API keys."""
    return get_ai_service().get_status()


@app.post("/ai/test")
async def ai_test(payload: AITestRequest):
    """Test Gemini, Groq, or task-routed AI generation with fallback support."""
    service = get_ai_service()
    try:
        if payload.provider:
            result = await service.generate_with_provider(
                payload.provider,
                prompt=payload.prompt,
                allow_fallback=payload.allow_fallback,
            )
        elif payload.task == "nutrition":
            result = await service.generate_nutrition(prompt=payload.prompt)
        else:
            result = await service.generate_assistant(prompt=payload.prompt)
    except AIProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

    return {
        "status": "ok",
        "provider": result.provider,
        "model": result.model,
        "used_fallback": result.used_fallback,
        "fallback_from": result.fallback_from,
        "latency_ms": result.latency_ms,
        "response": result.text,
    }
