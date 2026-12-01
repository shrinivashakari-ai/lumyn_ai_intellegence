#E:\Gcon\lutron\Lutron_backend_app\app\database\session.py
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from dotenv import load_dotenv
import os
from app.utils.local_only import normalize_loopback_host

load_dotenv('environment.env')  # LUTRON_NUITKA_ENV
try:
    from app.utils.paths import get_base_dir
    _env_path = os.path.join(get_base_dir(), 'environment.env')
    if os.path.isfile(_env_path):
        load_dotenv(_env_path, override=True)
except Exception:
    pass

DATABASE_URL = os.getenv("DATABASE_HOST_URL")
# SQLAlchemy 2.1 switched the default PostgreSQL driver to psycopg 3; this project ships psycopg2.
if DATABASE_URL and DATABASE_URL.startswith(("postgresql://", "postgres://")):
    DATABASE_URL = "postgresql+psycopg2://" + DATABASE_URL.split("://", 1)[1]
if not DATABASE_URL:
    raise RuntimeError("DATABASE_HOST_URL must configure the local Lumyn PostgreSQL database.")
_database_url = make_url(DATABASE_URL)
if _database_url.get_backend_name() != "postgresql":
    raise RuntimeError("DATABASE_HOST_URL must use PostgreSQL.")
if any(_database_url.query.get(key) for key in ("host", "hostaddr", "service")):
    raise RuntimeError("DATABASE_HOST_URL cannot override the local PostgreSQL host.")
_database_url = _database_url.set(
    host=normalize_loopback_host(_database_url.host, "DATABASE_HOST_URL")
)
DATABASE_URL = _database_url.render_as_string(hide_password=False)


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_size=_env_int("DB_POOL_SIZE", 20),
    max_overflow=_env_int("DB_MAX_OVERFLOW", 40),
    pool_timeout=_env_int("DB_POOL_TIMEOUT", 60),
    pool_recycle=_env_int("DB_POOL_RECYCLE", 1800),
    connect_args={
        "connect_timeout": _env_int("DB_CONNECT_TIMEOUT", 10),
        # Per statement, not per job. Stops a dead PostgreSQL session from
        # holding a scheduler slot until the next restart.
        "options": f"-c statement_timeout={_env_int('DB_STATEMENT_TIMEOUT_MS', 30000)}",
    },
)
SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)
Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
