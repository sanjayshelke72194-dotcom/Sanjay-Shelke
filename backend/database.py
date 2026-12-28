import logging
import os
from pathlib import Path
from typing import Generator

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker

logger = logging.getLogger("lenscare.database")

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(dotenv_path=BASE_DIR / ".env")

DEFAULT_SQLITE_PATH = (BASE_DIR / "lenscare.db").resolve()
DEFAULT_SQLITE_URL = f"sqlite:///{DEFAULT_SQLITE_PATH.as_posix()}"

# Use persistent PostgreSQL when DATABASE_URL is configured (Render / Neon / Supabase).
# Fall back to local absolute SQLite path only when DATABASE_URL is unset or empty.
RAW_DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip()

if not RAW_DATABASE_URL or RAW_DATABASE_URL == "sqlite:///./lenscare.db":
    DATABASE_URL = DEFAULT_SQLITE_URL
elif RAW_DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = RAW_DATABASE_URL.replace("postgres://", "postgresql://", 1)
else:
    DATABASE_URL = RAW_DATABASE_URL

IS_SQLITE = DATABASE_URL.startswith("sqlite")
IS_POSTGRES = DATABASE_URL.startswith("postgresql")
DB_BACKEND = "sqlite" if IS_SQLITE else ("postgresql" if IS_POSTGRES else "other")

engine_kwargs: dict = {"pool_pre_ping": True}
if IS_SQLITE:
    engine_kwargs["connect_args"] = {"check_same_thread": False}
elif IS_POSTGRES:
    # Keep pooled connections healthy across idle periods on hosted Postgres (Neon/Render/Supabase)
    engine_kwargs["pool_recycle"] = 300
    engine_kwargs["pool_size"] = 5
    engine_kwargs["max_overflow"] = 10

engine = create_engine(DATABASE_URL, **engine_kwargs)

if IS_SQLITE:
    logger.info("Database backend: SQLite (%s)", DEFAULT_SQLITE_PATH)
else:
    logger.info("Database backend: %s (persistent DATABASE_URL configured)", DB_BACKEND)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency that yields a database session and closes it safely."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
