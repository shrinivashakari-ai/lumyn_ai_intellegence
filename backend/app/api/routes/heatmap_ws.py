"""
Authenticated WebSocket for heatmap live cache push (replaces frontend polling).
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.security import decode_access_token
from app.database.session import SessionLocal
from app.dependencies.auth import is_token_version_current
from app.dependencies.permissions import require_operator_permission_for_scope
from app.heatmap.live_hub import HeatmapLiveHub, HeatmapLiveSubscription, heatmap_live_hub
from app.models.user_model import User
from app.core.auth_cookie import COOKIE_NAME, bearer_allowed, websocket_origin_ok

logger = logging.getLogger(__name__)
WS_REVALIDATE_INTERVAL_SECONDS = 10

router = APIRouter()


def _token_from_websocket(websocket: WebSocket, query_token: str) -> str:
    """Session cookie first (browser). Bearer header / ?token= only while AUTH_ALLOW_BEARER is on."""
    cookie = websocket.cookies.get(COOKIE_NAME)
    if cookie:
        return cookie.strip()
    if not bearer_allowed():
        return ""
    auth = websocket.headers.get("authorization") or websocket.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth.split(" ", 1)[1].strip()
    return (query_token or "").strip()


def _authenticate_ws_token(token: str, db: Session) -> Optional[User]:
    if not token:
        return None
    try:
        payload = decode_access_token(token)
        email = payload.get("sub")
        if not email:
            return None
        user = (
            db.query(User)
            .filter(User.email == email, User.is_active == True)
            .first()
        )
        if (
            user is None
            or user.change_password
            or not is_token_version_current(payload, user)
        ):
            return None
        return user
    except Exception:
        return None


def _parse_subscription(message: dict) -> Optional[HeatmapLiveSubscription]:
    action = message.get("action")
    if action != "subscribe":
        return None
    floor_id = message.get("floor_id")
    area_id = message.get("area_id")
    display_mode = message.get("display_mode") or "Light"
    try:
        floor_val = int(floor_id) if floor_id is not None else None
    except (TypeError, ValueError):
        floor_val = None
    try:
        area_val = int(area_id) if area_id is not None else None
    except (TypeError, ValueError):
        area_val = None
    return HeatmapLiveSubscription(
        floor_id=floor_val,
        area_id=area_val,
        display_mode=str(display_mode),
    )


def _authorize_subscription(user: User, subscription: HeatmapLiveSubscription, db: Session) -> None:
    floor_ids = [subscription.floor_id] if subscription.floor_id is not None else None
    area_ids = [subscription.area_id] if subscription.area_id is not None else None
    if not floor_ids and not area_ids:
        return
    require_operator_permission_for_scope(
        required_level=1,
        floor_ids=floor_ids,
        area_ids=area_ids,
        db=db,
        current_user=user,
    )


def _revalidate_ws_session(
    token: str,
    subscription: HeatmapLiveSubscription,
) -> tuple[Optional[User], bool]:
    db = SessionLocal()
    try:
        user = _authenticate_ws_token(token, db)
        if user is None:
            return None, False
        try:
            _authorize_subscription(user, subscription, db)
        except HTTPException:
            return user, False
        return user, True
    finally:
        db.close()


@router.websocket("/ws/heatmap/live")
async def heatmap_live_websocket(
    websocket: WebSocket,
    token: str = Query(default=""),
):
    # Prefer Authorization; query token remains for the SPA WebSocket client.
    # Cookie sessions are origin-checked: browsers do not apply CORS to WebSockets.
    if websocket.cookies.get(COOKIE_NAME) and not websocket_origin_ok(websocket):
        await websocket.close(code=4403)
        return
    token = _token_from_websocket(websocket, token)
    await websocket.accept()

    db = SessionLocal()
    try:
        user = _authenticate_ws_token(token, db)
    finally:
        db.close()
    if not user:
        await websocket.close(code=4401, reason="Unauthorized")
        return

    hub: HeatmapLiveHub = heatmap_live_hub
    subscription = HeatmapLiveSubscription()
    await hub.register(websocket, subscription)

    try:
        while True:
            try:
                raw = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=WS_REVALIDATE_INTERVAL_SECONDS,
                )
            except asyncio.TimeoutError:
                raw = None

            if raw is None:
                user, subscription_allowed = _revalidate_ws_session(
                    token,
                    subscription,
                )
                if not user:
                    await websocket.close(code=4401, reason="Unauthorized")
                    return
                if not subscription_allowed:
                    subscription = HeatmapLiveSubscription()
                    await hub.update_subscription(websocket, subscription)
                continue

            try:
                message = json.loads(raw)
            except json.JSONDecodeError:
                user, subscription_allowed = _revalidate_ws_session(
                    token,
                    subscription,
                )
                if not user:
                    await websocket.close(code=4401, reason="Unauthorized")
                    return
                if not subscription_allowed:
                    subscription = HeatmapLiveSubscription()
                    await hub.update_subscription(websocket, subscription)
                continue
            if message.get("action") == "auth" and message.get("token"):
                next_token = str(message.get("token"))
                auth_db = SessionLocal()
                try:
                    next_user = _authenticate_ws_token(next_token, auth_db)
                finally:
                    auth_db.close()
                if not next_user:
                    await websocket.close(code=4401, reason="Unauthorized")
                    return
                token = next_token
                user = next_user
                subscription = HeatmapLiveSubscription()
                await hub.update_subscription(websocket, subscription)
                continue

            user, subscription_allowed = _revalidate_ws_session(token, subscription)
            if not user:
                await websocket.close(code=4401, reason="Unauthorized")
                return
            if not subscription_allowed:
                subscription = HeatmapLiveSubscription()
                await hub.update_subscription(websocket, subscription)

            requested_subscription = _parse_subscription(message)
            if requested_subscription:
                auth_db = SessionLocal()
                forbidden = False
                try:
                    _authorize_subscription(user, requested_subscription, auth_db)
                except HTTPException:
                    forbidden = True
                finally:
                    auth_db.close()
                if forbidden:
                    await hub.send_json(
                        websocket,
                        {"type": "subscribed", "ok": False, "error": "forbidden"},
                    )
                    continue
                subscription = requested_subscription
                await hub.update_subscription(websocket, subscription)
                await hub.send_json(websocket, {"type": "subscribed", "ok": True})
                await hub.send_snapshot(websocket, subscription)
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.debug("[HeatmapLive] WebSocket closed: %s", exc)
    finally:
        await hub.unregister(websocket)
