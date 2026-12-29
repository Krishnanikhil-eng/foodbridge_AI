from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve both repo-root .env and backend/.env so settings load regardless of cwd.
# Later files in the tuple take precedence (backend/.env overrides root .env).
_BACKEND_DIR = Path(__file__).resolve().parent.parent
_ROOT_DIR = _BACKEND_DIR.parent


class Settings(BaseSettings):
    app_name: str = "FoodBridge AI Backend"
    environment: str = "development"
    frontend_url: str = "http://localhost:3000"

    supabase_url: str = ""
    supabase_key: str = ""

    # Local Ollama settings (retained for optional local use)
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"

    # Gemini API settings (primary for personalized nutrition & meal plan generation)
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"

    # Groq API settings (primary for fast recipe suggestions & food assistant)
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"

    # Provider routing & reliability
    ai_nutrition_provider: str = "gemini"
    ai_assistant_provider: str = "groq"
    ai_fallback_enabled: bool = True
    ai_timeout_seconds: float = 30.0

    model_config = SettingsConfigDict(
        env_file=(str(_ROOT_DIR / ".env"), str(_BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
