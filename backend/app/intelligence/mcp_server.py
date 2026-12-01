from __future__ import annotations

import http.client
import ipaddress
import json
import os
import re
import sys
from typing import Any
from urllib.parse import urlencode, urlsplit

from app.core.auth_cookie import COOKIE_NAME

MAX_MESSAGE_BYTES = 1024 * 1024
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
PROTOCOL_VERSIONS = {"2024-11-05", "2025-03-26", "2025-06-18"}

_TOOLS = [
    {
        "name": "get_lumyn_overview",
        "description": "Get the authenticated user's read-only Lumyn status overview.",
        "inputSchema": {
            "type": "object",
            "properties": {"floor_id": {"type": "integer", "minimum": 1}},
            "additionalProperties": False,
        },
    },
    {
        "name": "ask_lumyn",
        "description": "Ask a bounded question against authorized Lumyn data and local documents.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "question": {"type": "string", "minLength": 1, "maxLength": 1000},
                "floor_id": {"type": "integer", "minimum": 1},
            },
            "required": ["question"],
            "additionalProperties": False,
        },
    },
    {
        "name": "search_local_documents",
        "description": "Search only the authenticated user's locally indexed documents.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "minLength": 1, "maxLength": 1000},
                "limit": {"type": "integer", "minimum": 1, "maximum": 5},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
    },
]


class LocalAPIError(Exception):
    def __init__(self, status_code: int):
        self.status_code = status_code


def _local_api_settings() -> tuple[str, int, str]:
    configured_url = os.getenv("LUMYN_MCP_API_URL", "http://127.0.0.1:8000").strip()
    try:
        parsed = urlsplit(configured_url)
        hostname = parsed.hostname or ""
        port = parsed.port if parsed.port is not None else 8000
        address = ipaddress.ip_address(hostname)
    except ValueError:
        raise RuntimeError(
            "LUMYN_MCP_API_URL must use a loopback IP address."
        ) from None
    if (
        parsed.scheme != "http"
        or address.version != 4
        or not address.is_loopback
        or parsed.username
        or parsed.password
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
        or not 1 <= port <= 65535
    ):
        raise RuntimeError(
            "The local MCP server accepts only an HTTP API URL on a 127.0.0.0/8 address."
        )

    token = os.getenv("LUMYN_MCP_SESSION_COOKIE", "").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{20,8192}", token):
        raise RuntimeError(
            "Set LUMYN_MCP_SESSION_COOKIE to a valid local Lumyn session token."
        )
    return str(address), port, token


def _api_request(method: str, path: str) -> Any:
    host, port, token = _local_api_settings()
    timeout = 70
    headers = {
        "Accept": "application/json",
        "Cookie": f"{COOKIE_NAME}={token}",
    }
    if method == "POST":
        headers["Content-Type"] = "application/json"
        headers["Origin"] = f"http://{host}:{port}"

    connection = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        connection.request(method, path, body=None, headers=headers)
        response = connection.getresponse()
        payload = response.read(MAX_RESPONSE_BYTES + 1)
        if len(payload) > MAX_RESPONSE_BYTES:
            raise RuntimeError("The local Lumyn API response exceeded the size limit.")
        if response.status >= 400:
            raise LocalAPIError(response.status)
        try:
            return json.loads(payload)
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise RuntimeError("The local Lumyn API returned an invalid response.") from None
    finally:
        connection.close()


def _validated_floor_id(arguments: dict[str, Any]) -> int | None:
    floor_id = arguments.get("floor_id")
    if floor_id is None:
        return None
    if isinstance(floor_id, bool) or not isinstance(floor_id, int) or floor_id < 1:
        raise ValueError("floor_id must be a positive integer.")
    return floor_id


def _call_tool(name: str, arguments: Any) -> Any:
    if not isinstance(arguments, dict):
        raise ValueError("Tool arguments must be a JSON object.")

    floor_id = _validated_floor_id(arguments)
    if name == "get_lumyn_overview":
        if set(arguments) - {"floor_id"}:
            raise ValueError("Unexpected tool argument.")
        suffix = f"?{urlencode({'floor_id': floor_id})}" if floor_id is not None else ""
        return _api_request("GET", f"/intelligence/overview{suffix}")

    if name == "ask_lumyn":
        if set(arguments) - {"question", "floor_id"}:
            raise ValueError("Unexpected tool argument.")
        question = arguments.get("question")
        if not isinstance(question, str) or not question.strip() or len(question) > 1000:
            raise ValueError("question must contain 1 to 1000 characters.")
        body = json.dumps(
            {"question": question, **({"floor_id": floor_id} if floor_id else {})}
        )
        host, port, token = _local_api_settings()
        connection = http.client.HTTPConnection(host, port, timeout=70)
        try:
            connection.request(
                "POST",
                "/intelligence/chat",
                body=body,
                headers={
                    "Accept": "application/json",
                    "Content-Type": "application/json",
                    "Cookie": f"{COOKIE_NAME}={token}",
                    "Origin": f"http://{host}:{port}",
                },
            )
            response = connection.getresponse()
            payload = response.read(MAX_RESPONSE_BYTES + 1)
            if len(payload) > MAX_RESPONSE_BYTES:
                raise RuntimeError("The local Lumyn API response exceeded the size limit.")
            if response.status >= 400:
                raise LocalAPIError(response.status)
            try:
                return json.loads(payload)
            except (UnicodeDecodeError, json.JSONDecodeError):
                raise RuntimeError(
                    "The local Lumyn API returned an invalid response."
                ) from None
        finally:
            connection.close()

    if name == "search_local_documents":
        if set(arguments) - {"query", "limit"}:
            raise ValueError("Unexpected tool argument.")
        query = arguments.get("query")
        limit = arguments.get("limit", 3)
        if not isinstance(query, str) or not query.strip() or len(query) > 1000:
            raise ValueError("query must contain 1 to 1000 characters.")
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 5:
            raise ValueError("limit must be an integer from 1 to 5.")
        suffix = urlencode({"query": query, "limit": limit})
        return _api_request("GET", f"/intelligence/rag/search?{suffix}")

    raise ValueError("Unknown Lumyn tool.")


def _error_message(error: Exception) -> str:
    if isinstance(error, LocalAPIError):
        if error.status_code == 401:
            return "The local Lumyn session is missing, invalid, or expired."
        if error.status_code == 403:
            return "The authenticated user is not authorized for this Lumyn data."
        if error.status_code == 404:
            return "The requested local Lumyn resource was not found."
        if error.status_code == 422:
            return "The local Lumyn API rejected the request parameters."
        if error.status_code == 429:
            return "The local Lumyn request limit was reached."
        return "The local Lumyn API is unavailable."
    if isinstance(error, (ValueError, RuntimeError)):
        return str(error)
    return "The local Lumyn tool could not complete the request."


def _response(request_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def _dispatch(message: Any) -> dict[str, Any] | None:
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
        return {
            "jsonrpc": "2.0",
            "id": message.get("id") if isinstance(message, dict) else None,
            "error": {"code": -32600, "message": "Invalid JSON-RPC request."},
        }

    method = message.get("method")
    request_id = message.get("id")
    if not isinstance(method, str):
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": -32600, "message": "Invalid JSON-RPC request."},
        }
    if request_id is None:
        return None

    params = message.get("params")
    if not isinstance(params, dict):
        params = {}
    if method == "initialize":
        requested_version = params.get("protocolVersion")
        version = (
            requested_version
            if requested_version in PROTOCOL_VERSIONS
            else "2025-06-18"
        )
        result = {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "lumyn-local", "version": "1.0.0"},
        }
        return _response(request_id, result)
    if method == "ping":
        return _response(request_id, {})
    if method == "tools/list":
        return _response(request_id, {"tools": _TOOLS})
    if method == "tools/call":
        name = params.get("name")
        try:
            result = _call_tool(name, params.get("arguments", {}))
            return _response(
                request_id,
                {
                    "content": [
                        {"type": "text", "text": json.dumps(result, ensure_ascii=False)}
                    ],
                    "isError": False,
                },
            )
        except (
            LocalAPIError,
            ValueError,
            RuntimeError,
            OSError,
            http.client.HTTPException,
        ) as error:
            return _response(
                request_id,
                {
                    "content": [{"type": "text", "text": _error_message(error)}],
                    "isError": True,
                },
            )
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": -32601, "message": "Method not found."},
    }


def main() -> int:
    while True:
        raw_line = sys.stdin.buffer.readline(MAX_MESSAGE_BYTES + 2)
        if not raw_line:
            break
        if len(raw_line) > MAX_MESSAGE_BYTES + 1:
            if not raw_line.endswith(b"\n"):
                while True:
                    remainder = sys.stdin.buffer.readline(MAX_MESSAGE_BYTES + 2)
                    if not remainder or remainder.endswith(b"\n"):
                        break
            print(
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": None,
                        "error": {"code": -32700, "message": "Request is too large."},
                    },
                    separators=(",", ":"),
                ),
                flush=True,
            )
            continue
        try:
            message = json.loads(raw_line)
        except (UnicodeDecodeError, json.JSONDecodeError):
            response = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": "Parse error."},
            }
        else:
            response = _dispatch(message)
        if response is not None:
            print(json.dumps(response, ensure_ascii=False, separators=(",", ":")), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
