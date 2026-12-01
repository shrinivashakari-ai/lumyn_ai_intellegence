from __future__ import annotations

import ctypes
import json
import logging
import math
import os
import re
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from app.utils.paths import get_base_dir

MAX_DOCUMENT_BYTES = 2 * 1024 * 1024
MAX_DOCUMENTS_PER_USER = 100
MAX_TOTAL_DOCUMENT_BYTES_PER_USER = 20 * 1024 * 1024
MAX_QUERY_LENGTH = 1000
MAX_RESULTS = 5
MAX_QUERY_TOKENS = 50
DEFAULT_CONVERSATION_PAGE_SIZE = 50


def _json_default(value: Any) -> str:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")
DEFAULT_MESSAGE_PAGE_SIZE = 100
MAX_HISTORY_PAGE_SIZE = 100
_TOKEN_PATTERN = re.compile(r"[^\W_]{2,}", re.UNICODE)
logger = logging.getLogger("lumyn.intelligence.storage")


def _database_path() -> Path:
    configured_path = os.getenv("INTELLIGENCE_RAG_DB_PATH", "").strip()
    if configured_path:
        if os.name == "nt" and configured_path.startswith(("\\\\", "//")):
            raise RuntimeError("INTELLIGENCE_RAG_DB_PATH must be on local storage.")
        path = Path(configured_path).expanduser()
        if not path.is_absolute():
            path = Path(get_base_dir()) / path
    else:
        path = Path(get_base_dir()) / "local_data" / "intelligence_rag.sqlite3"

    path = path.resolve()
    if os.name == "nt" and str(path).startswith("\\\\"):
        raise RuntimeError("The local document index cannot use a network path.")
    if os.name == "nt":
        drive = path.drive
        get_drive_type = ctypes.windll.kernel32.GetDriveTypeW
        get_drive_type.argtypes = [ctypes.c_wchar_p]
        get_drive_type.restype = ctypes.c_uint
        if not drive or get_drive_type(f"{drive}\\") not in {2, 3, 6}:
            raise RuntimeError("The local document index must use a local drive.")
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(_database_path(), timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS intelligence_documents (
            id TEXT PRIMARY KEY,
            owner_user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_intelligence_documents_owner
        ON intelligence_documents (owner_user_id, created_at)
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS intelligence_conversations (
            id TEXT PRIMARY KEY,
            owner_user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_intelligence_conversations_owner
        ON intelligence_conversations (owner_user_id, updated_at)
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS intelligence_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id TEXT NOT NULL REFERENCES intelligence_conversations(id)
                ON DELETE CASCADE,
            owner_user_id INTEGER NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
            content TEXT NOT NULL,
            metadata_json TEXT,
            created_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_intelligence_messages_owner_conversation
        ON intelligence_messages (owner_user_id, conversation_id, id)
        """
    )
    return connection


@contextmanager
def _connection() -> Iterator[sqlite3.Connection]:
    connection = _connect()
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def _tokens(value: str) -> list[str]:
    return list(dict.fromkeys(
        token.casefold()
        for token in _TOKEN_PATTERN.findall(value)[:MAX_QUERY_TOKENS]
    ))


def index_document(owner_user_id: int, filename: str, content: bytes) -> dict[str, Any]:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    if len(content) > MAX_DOCUMENT_BYTES:
        raise ValueError("Documents must be 2 MiB or smaller.")

    safe_filename = filename.replace("\\", "/").rsplit("/", 1)[-1].strip()
    suffix = Path(safe_filename).suffix.lower()
    if suffix not in {".txt", ".md"}:
        raise ValueError("Only UTF-8 .txt and .md documents can be indexed.")
    title = Path(safe_filename).stem.strip()[:200]
    if not title or any(ord(character) < 32 for character in title):
        raise ValueError("The document must have a filename.")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError("Documents must contain valid UTF-8 text.") from None
    if "\x00" in text:
        raise ValueError("Documents cannot contain binary data.")
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        raise ValueError("The document is empty.")
    if len(text.encode("utf-8")) > MAX_DOCUMENT_BYTES:
        raise ValueError("Documents must be 2 MiB or smaller.")

    document_id = uuid.uuid4().hex
    created_at = datetime.now(timezone.utc).isoformat()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        count = connection.execute(
            "SELECT COUNT(*) FROM intelligence_documents WHERE owner_user_id = ?",
            (owner_user_id,),
        ).fetchone()[0]
        if count >= MAX_DOCUMENTS_PER_USER:
            raise ValueError(
                f"Each user can index at most {MAX_DOCUMENTS_PER_USER} documents."
            )
        stored_bytes = connection.execute(
            """
            SELECT COALESCE(SUM(LENGTH(CAST(content AS BLOB))), 0)
            FROM intelligence_documents
            WHERE owner_user_id = ?
            """,
            (owner_user_id,),
        ).fetchone()[0]
        if stored_bytes + len(text.encode("utf-8")) > MAX_TOTAL_DOCUMENT_BYTES_PER_USER:
            raise ValueError("Each user can index at most 20 MiB of local documents.")
        connection.execute(
            """
            INSERT INTO intelligence_documents (id, owner_user_id, title, content, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (document_id, owner_user_id, title, text, created_at),
        )
    return {
        "id": document_id,
        "title": title,
        "size_bytes": len(text.encode("utf-8")),
        "created_at": created_at,
    }


def _snippet(content: str, query_tokens: list[str], max_chars: int = 800) -> str:
    normalized = content.casefold()
    offsets = [
        position
        for token in query_tokens
        if (position := normalized.find(token)) >= 0
    ]
    start = max(0, min(offsets, default=0) - max_chars // 4)
    end = min(len(content), start + max_chars)
    excerpt = content[start:end].strip()
    if start:
        excerpt = "..." + excerpt
    if end < len(content):
        excerpt += "..."
    return excerpt


def search_documents(
    owner_user_id: int,
    query: str,
    limit: int = MAX_RESULTS,
) -> list[dict[str, Any]]:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    if len(query) > MAX_QUERY_LENGTH:
        raise ValueError("Search questions must be 1000 characters or shorter.")
    if not 1 <= limit <= MAX_RESULTS:
        raise ValueError(f"Search results must be between 1 and {MAX_RESULTS}.")
    if not query.strip():
        raise ValueError("Search questions must not be blank.")
    query_tokens = list(dict.fromkeys(_tokens(query)))
    if not query_tokens:
        return []

    with _connection() as connection:
        rows = connection.execute(
            """
            SELECT id, title, content, created_at
            FROM intelligence_documents
            WHERE owner_user_id = ?
            ORDER BY created_at DESC, id
            LIMIT ?
            """,
            (owner_user_id, MAX_DOCUMENTS_PER_USER),
        ).fetchall()

    if not rows:
        return []

    requested_tokens = set(query_tokens)
    token_sets = []
    for row in rows:
        document_tokens = set(_tokens(row["title"]))
        document_tokens.update(
            match.group(0).casefold()
            for match in _TOKEN_PATTERN.finditer(row["content"])
            if match.group(0).casefold() in requested_tokens
        )
        token_sets.append(document_tokens)
    document_frequency = {
        token: sum(token in document_tokens for document_tokens in token_sets)
        for token in query_tokens
    }

    ranked: list[tuple[float, sqlite3.Row]] = []
    for row, document_tokens in zip(rows, token_sets):
        matching_tokens = document_tokens.intersection(query_tokens)
        if not matching_tokens:
            continue
        score = sum(
            math.log1p((len(rows) + 1) / (document_frequency[token] + 1))
            for token in matching_tokens
        )
        ranked.append((score, row))

    ranked.sort(key=lambda result: (result[0], result[1]["created_at"]), reverse=True)
    return [
        {
            "id": row["id"],
            "title": row["title"],
            "excerpt": _snippet(row["content"], query_tokens),
            "created_at": row["created_at"],
            "score": round(score, 4),
        }
        for score, row in ranked[:limit]
    ]


def list_documents(owner_user_id: int) -> list[dict[str, Any]]:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    with _connection() as connection:
        rows = connection.execute(
            """
            SELECT id, title, LENGTH(CAST(content AS BLOB)) AS size_bytes, created_at
            FROM intelligence_documents
            WHERE owner_user_id = ?
            ORDER BY created_at DESC, id
            LIMIT ?
            """,
            (owner_user_id, MAX_DOCUMENTS_PER_USER),
        ).fetchall()
    return [dict(row) for row in rows]


def delete_document(owner_user_id: int, document_id: str) -> bool:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    with _connection() as connection:
        cursor = connection.execute(
            "DELETE FROM intelligence_documents WHERE id = ? AND owner_user_id = ?",
            (document_id, owner_user_id),
        )
        return cursor.rowcount == 1


def create_conversation(owner_user_id: int, title: str) -> dict[str, Any]:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    normalized_title = " ".join(title.split())[:120]
    if not normalized_title:
        raise ValueError("Conversation title must not be blank.")
    conversation_id = uuid.uuid4().hex
    created_at = datetime.now(timezone.utc).isoformat()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute(
            """
            INSERT INTO intelligence_conversations
                (id, owner_user_id, title, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (conversation_id, owner_user_id, normalized_title, created_at, created_at),
        )
    return {
        "id": conversation_id,
        "title": normalized_title,
        "created_at": created_at,
        "updated_at": created_at,
    }


def list_conversations(
    owner_user_id: int,
    limit: int = DEFAULT_CONVERSATION_PAGE_SIZE,
    offset: int = 0,
) -> list[dict[str, Any]]:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    if not 1 <= limit <= MAX_HISTORY_PAGE_SIZE + 1 or offset < 0:
        raise ValueError("Conversation pagination parameters are invalid.")
    with _connection() as connection:
        rows = connection.execute(
            """
            SELECT conversations.id, conversations.title, conversations.created_at,
                   conversations.updated_at, COUNT(messages.id) AS message_count
            FROM intelligence_conversations AS conversations
            LEFT JOIN intelligence_messages AS messages
              ON messages.conversation_id = conversations.id
             AND messages.owner_user_id = conversations.owner_user_id
            WHERE conversations.owner_user_id = ?
            GROUP BY conversations.id
            ORDER BY conversations.updated_at DESC, conversations.id
            LIMIT ?
            OFFSET ?
            """,
            (owner_user_id, limit, offset),
        ).fetchall()
    return [dict(row) for row in rows]


def get_conversation(
    owner_user_id: int,
    conversation_id: str,
    limit: int = DEFAULT_MESSAGE_PAGE_SIZE,
    offset: int = 0,
) -> dict[str, Any] | None:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    if not 1 <= limit <= MAX_HISTORY_PAGE_SIZE or offset < 0:
        raise ValueError("Message pagination parameters are invalid.")
    with _connection() as connection:
        conversation = connection.execute(
            """
            SELECT id, title, created_at, updated_at
            FROM intelligence_conversations
            WHERE id = ? AND owner_user_id = ?
            """,
            (conversation_id, owner_user_id),
        ).fetchone()
        if conversation is None:
            return None
        message_count = connection.execute(
            """
            SELECT COUNT(*) FROM intelligence_messages
            WHERE conversation_id = ? AND owner_user_id = ?
            """,
            (conversation_id, owner_user_id),
        ).fetchone()[0]
        messages = connection.execute(
            """
            SELECT id, role, content, metadata_json, created_at
            FROM intelligence_messages
            WHERE conversation_id = ? AND owner_user_id = ?
            ORDER BY id DESC
            LIMIT ?
            OFFSET ?
            """,
            (conversation_id, owner_user_id, limit, offset),
        ).fetchall()
    result_messages = []
    for row in reversed(messages):
        metadata: dict[str, Any] = {}
        if row["metadata_json"]:
            try:
                decoded_metadata = json.loads(row["metadata_json"])
                if isinstance(decoded_metadata, dict):
                    metadata = decoded_metadata
                else:
                    logger.warning(
                        "Ignoring non-object conversation metadata conversation_id=%s message_id=%s",
                        conversation_id,
                        row["id"],
                    )
            except json.JSONDecodeError:
                logger.warning(
                    "Ignoring malformed conversation metadata conversation_id=%s message_id=%s",
                    conversation_id,
                    row["id"],
                )
        legacy_report = metadata.get("report")
        structured_data = metadata.get("structured_data", legacy_report)
        result_messages.append(
            {
                **metadata,
                "message_id": row["id"],
                "conversation_id": conversation_id,
                "role": row["role"],
                "content": row["content"],
                "created_at": row["created_at"],
                "schema_version": metadata.get("schema_version", 1),
                "content_type": metadata.get(
                    "content_type",
                    "structured_report" if isinstance(structured_data, dict) else "plain_text",
                ),
                "structured_data": structured_data,
                "module": metadata.get("module", metadata.get("intent")),
                "sources": metadata.get(
                    "sources",
                    metadata.get("evidence", []),
                ),
                "rendering_metadata": metadata.get("rendering_metadata", {}),
            }
        )
    has_more = offset + len(result_messages) < message_count
    return {
        **dict(conversation),
        "messages": result_messages,
        "message_count": message_count,
        "has_more": has_more,
        "next_offset": offset + len(result_messages) if has_more else None,
    }


def save_conversation_exchange(
    owner_user_id: int,
    conversation_id: str | None,
    question: str,
    response: dict[str, Any],
) -> str:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    if not question.strip() or len(question) > MAX_QUERY_LENGTH:
        raise ValueError("Questions must contain 1 to 1000 characters.")
    assistant_content = response.get("answer")
    if not isinstance(assistant_content, str) or not assistant_content.strip():
        raise ValueError("A valid assistant answer is required.")
    report = response.get("report")
    evidence = response.get("evidence", [])
    module = response.get("intent")
    structured = isinstance(report, dict)
    reports = response.get("reports")
    schema_version = response.get("schema_version", 1)
    metadata_json = json.dumps(
        {
            "schema_version": schema_version,
            "content_type": "structured_report" if structured else "plain_text",
            "structured_data": report,
            "module": module,
            "sources": (
                report.get("sources", [])
                if structured
                else [
                    {"source": item.get("source")}
                    for item in evidence
                    if isinstance(item, dict) and item.get("source")
                ]
            ),
            "rendering_metadata": {"report_version": 1} if structured else {},
            "intent": response.get("intent"),
            "scope": response.get("scope"),
            "captured_at": response.get("captured_at"),
            "evidence": evidence,
            "report": report,
            "reports": reports,
            "model": response.get("model"),
        },
        ensure_ascii=False,
        separators=(",", ":"),
        default=_json_default,
    )
    if len(metadata_json.encode("utf-8")) > 4 * 1024 * 1024:
        raise ValueError("Conversation evidence exceeds the local storage limit.")
    now = datetime.now(timezone.utc).isoformat()
    with _connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        if conversation_id is None:
            conversation_id = uuid.uuid4().hex
            title = " ".join(question.split())[:120]
            connection.execute(
                """
                INSERT INTO intelligence_conversations
                    (id, owner_user_id, title, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (conversation_id, owner_user_id, title, now, now),
            )
        else:
            conversation = connection.execute(
                """
                SELECT id FROM intelligence_conversations
                WHERE id = ? AND owner_user_id = ?
                """,
                (conversation_id, owner_user_id),
            ).fetchone()
            if conversation is None:
                raise LookupError("Conversation not found.")

        connection.execute(
            """
            INSERT INTO intelligence_messages
                (conversation_id, owner_user_id, role, content, metadata_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                conversation_id,
                owner_user_id,
                "user",
                question,
                json.dumps(
                    {
                        "schema_version": 1,
                        "content_type": "plain_text",
                        "structured_data": None,
                        "module": None,
                        "sources": [],
                        "rendering_metadata": {},
                    },
                    separators=(",", ":"),
                ),
                now,
            ),
        )
        assistant_cursor = connection.execute(
            """
            INSERT INTO intelligence_messages
                (conversation_id, owner_user_id, role, content, metadata_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                conversation_id,
                owner_user_id,
                "assistant",
                assistant_content,
                metadata_json,
                now,
            ),
        )
        connection.execute(
            """
            UPDATE intelligence_conversations
            SET updated_at = ?
            WHERE id = ? AND owner_user_id = ?
            """,
            (now, conversation_id, owner_user_id),
        )
    response["conversation_id"] = conversation_id
    response["message_id"] = assistant_cursor.lastrowid
    if "schema_version" not in response:
        response["schema_version"] = 1
    return conversation_id


def delete_conversation(owner_user_id: int, conversation_id: str) -> bool:
    if owner_user_id < 1:
        raise ValueError("A valid authenticated user is required.")
    with _connection() as connection:
        cursor = connection.execute(
            "DELETE FROM intelligence_conversations WHERE id = ? AND owner_user_id = ?",
            (conversation_id, owner_user_id),
        )
        return cursor.rowcount == 1
