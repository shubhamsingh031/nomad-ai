"""
NOMAD AI — Database Connection & Session Management (Phase 4)
Configures the SQLAlchemy engine, session factory, and Declarative Base for PostgreSQL.
"""

import os
from collections.abc import Generator

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

# Load environment variables from backend/.env
load_dotenv()

raw_database_url = os.getenv("DATABASE_URL")

if not raw_database_url:
    raise RuntimeError(
        "DATABASE_URL is not set. Please check your E:\\nomad-ai\\backend\\.env file."
    )

# Ensure SQLAlchemy uses the psycopg (v3) driver even if a cloud URL starts with postgresql://
if raw_database_url.startswith("postgresql://"):
    DATABASE_URL = raw_database_url.replace("postgresql://", "postgresql+psycopg://", 1)
else:
    DATABASE_URL = raw_database_url

# ---------------------------------------------------------------------------
# 1. SQLALCHEMY ENGINE
# ---------------------------------------------------------------------------
# pool_pre_ping=True tests each connection before using it, preventing errors
# when cloud PostgreSQL providers (like Neon) pause idle databases.
engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
)

# ---------------------------------------------------------------------------
# 2. SESSION FACTORY
# ---------------------------------------------------------------------------
# Each incoming API request will get its own isolated Session from SessionLocal.
SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)


# ---------------------------------------------------------------------------
# 3. DECLARATIVE BASE (Parent class for all database tables in models.py)
# ---------------------------------------------------------------------------
class Base(DeclarativeBase):
    pass


# ---------------------------------------------------------------------------
# 4. FASTAPI DEPENDENCY
# ---------------------------------------------------------------------------
def get_db() -> Generator[Session, None, None]:
    """
    Provides a database session to a FastAPI endpoint and guarantees
    the session is closed once the request finishes.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
