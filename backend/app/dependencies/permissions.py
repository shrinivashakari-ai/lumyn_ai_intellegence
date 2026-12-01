# app/dependencies/permissions.py
from fastapi import Depends, HTTPException, status
from enum import Enum
from typing import Set, Dict
from sqlalchemy.orm import Session
from typing import List, Optional, Tuple
from app.database.session import get_db
from app.models.user_model import User, UserPermission
from app.models.area import Area
from app.models.floor import Floor
from app.dependencies.auth import get_current_user



PERMISSION_HIERARCHY = {
    "monitor": 1,
    "monitor_control": 2,
    "monitor_control_edit": 3
}

def require_operator_permission_for_scope(
    *,
    required_level: int,                        # 1=view, 2=control, 3=edit, 5=superadmin-only
    area_ids: Optional[List[int]] = None,
    floor_ids: Optional[List[int]] = None,
    enforce_on_empty_scope: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> User:
    """
    Enforces Operator permissions for the provided scope (areas and/or floors).
    - Superadmin: bypass (always allowed)
    - Admin: bypass *except* when required_level=5
    - Operator: must have >= required_level on *every* floor in scope
    - If no scope is provided and enforce_on_empty_scope=False, the check is skipped
    """

    # --- Superadmin bypass (always allowed) ---
    if current_user.role == "Superadmin":
        return current_user

    # --- Superadmin-only check ---
    if required_level == 5:
        # Only Superadmin allowed here
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This action is restricted to Superadmin only."
        )

    # --- Admin bypass for normal levels ---
    if current_user.role == "Admin":
        return current_user

    # --- Operators only from here ---
    if current_user.role != "Operator":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User role not allowed."
        )

    # Resolve and validate an explicitly requested scope. Invalid IDs must fail
    # closed: silently dropping them can turn a scoped permission check into a
    # no-op when the caller accidentally supplies stale or foreign resource IDs.
    explicit_scope = area_ids is not None or floor_ids is not None
    resolved_floor_ids: List[int] = list(dict.fromkeys(floor_ids or []))

    if area_ids:
        requested_area_ids = set(area_ids)
        area_rows = (
            db.query(Area.id, Area.floor_id)
            .filter(Area.id.in_(requested_area_ids))
            .all()
        )
        found_area_ids = {area_id for area_id, _ in area_rows}
        if found_area_ids != requested_area_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="One or more requested areas are unavailable."
            )
        resolved_floor_ids = list(dict.fromkeys(
            [*resolved_floor_ids, *(fid for _, fid in area_rows)]
        ))

    if resolved_floor_ids:
        requested_floor_ids = set(resolved_floor_ids)
        found_floor_ids = {
            floor_id for (floor_id,) in
            db.query(Floor.id).filter(Floor.id.in_(requested_floor_ids)).all()
        }
        if found_floor_ids != requested_floor_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="One or more requested floors are unavailable."
            )

    # Only a genuinely unscoped call may skip the check. An explicit but empty
    # or unresolved scope is rejected rather than interpreted as unrestricted.
    if not resolved_floor_ids:
        if enforce_on_empty_scope or explicit_scope:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="A valid floor or area scope is required."
            )
        return current_user

    # Build user's floor -> level map
    user_perms = (
        db.query(UserPermission.floor_id, UserPermission.permission_type)
        .where(UserPermission.user_id == current_user.id)
        .all()
    )
    user_level_by_floor = {
        fid: PERMISSION_HIERARCHY.get(ptype, 0) for fid, ptype in user_perms
    }

    # Check every floor in the scope
    missing: List[int] = []
    insufficient: List[Tuple[int, int]] = []
    for fid in resolved_floor_ids:
        if fid not in user_level_by_floor:
            missing.append(fid)
        else:
            lvl = user_level_by_floor[fid]
            if lvl < required_level:
                insufficient.append((fid, lvl))

    if missing or insufficient:
        details = {
            "message": "Operator lacks access/permission for requested floors.",
            "required_level": required_level,
            "missing_floor_ids": missing,
            "insufficient_floor_ids": [fid for fid, _ in insufficient],
        }
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=details
        )

    return current_user





# Canonical role names used across the app
ROLE_SUPERADMIN = "Superadmin"
ROLE_ADMIN = "Admin"
ROLE_OPERATOR = "Operator"

# Map any incoming string to canonical role (case/spacing resilient)
_CANON_MAP = {
    "superadmin": ROLE_SUPERADMIN,
    "super admin": ROLE_SUPERADMIN,
    "admin": ROLE_ADMIN,
    "operator": ROLE_OPERATOR,
}

# Who can create whom (updated: SuperAdmin cannot create SuperAdmin)
_ALLOWED_CREATIONS: Dict[str, Set[str]] = {
    ROLE_SUPERADMIN: {ROLE_ADMIN, ROLE_OPERATOR},
    ROLE_ADMIN:      {ROLE_OPERATOR},
    ROLE_OPERATOR:   set(),
}

def _canon(role: str) -> str:
    if not isinstance(role, str):
        return ""
    key = role.strip().lower()
    return _CANON_MAP.get(key, role.strip())  # fall back to original if unknown

def can_create_role(creator_role: str, target_role: str) -> bool:
    """
    Return True iff a user with role `creator_role` is allowed to create a user with `target_role`.
    This is case-insensitive and trims whitespace.
    """
    c = _canon(creator_role)
    t = _canon(target_role)
    return t in _ALLOWED_CREATIONS.get(c, set())


def require_user_management(user: User = Depends(get_current_user)) -> User:
    """Restrict user-directory access to roles that can manage users."""
    if _canon(user.role) not in {ROLE_SUPERADMIN, ROLE_ADMIN}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User management access required.",
        )
    return user


def require_admin_or_superadmin(user: User = Depends(get_current_user)) -> User:
    """Restrict a route to Admin and Superadmin (Operators are rejected)."""
    if _canon(user.role) not in {ROLE_SUPERADMIN, ROLE_ADMIN}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This action is restricted to Admin or Superadmin.",
        )
    return user


def require_area_permission(db: Session, current_user: User, area_id: int, required_level: int) -> Area:
    """404 when the area is missing, 403 when the caller lacks the floor permission."""
    area = db.query(Area).filter(Area.id == area_id).first()
    if not area:
        raise HTTPException(status_code=404, detail="Area not found")
    require_operator_permission_for_scope(
        required_level=required_level,
        floor_ids=[area.floor_id],
        enforce_on_empty_scope=True,
        db=db,
        current_user=current_user,
    )
    return area


def require_area_floor_permissions(
    db: Session,
    current_user: User,
    area_ids: List[Optional[int]],
    required_level: int,
) -> List[int]:
    """Validate every area mapping and require permission on every mapped floor."""
    if any(area_id is None for area_id in area_ids):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Every selected area must belong to a floor.",
        )
    normalized_area_ids = sorted(set(area_ids))
    if not normalized_area_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No areas are available for permission validation.",
        )

    area_rows = (
        db.query(Area.id, Area.floor_id)
        .filter(Area.id.in_(normalized_area_ids))
        .all()
    )
    floor_by_area = {area_id: floor_id for area_id, floor_id in area_rows}
    if (
        len(floor_by_area) != len(normalized_area_ids)
        or any(floor_by_area.get(area_id) is None for area_id in normalized_area_ids)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Every selected area must belong to a floor.",
        )

    floor_ids = sorted(set(floor_by_area.values()))
    require_operator_permission_for_scope(
        required_level=required_level,
        floor_ids=floor_ids,
        enforce_on_empty_scope=True,
        db=db,
        current_user=current_user,
    )
    return floor_ids


def limit_operator_to_assigned_floors(db, current_user, area_ids, floor_ids):
    """Keep an Operator with no floor/area filter on their assigned floors.

    Admin and Superadmin are unchanged. A requested floor or area is still
    checked by require_operator_permission_for_scope. An operator with no
    assigned floors gets a floor id that matches nothing, so an empty filter
    does not fall through to every floor.
    """
    if getattr(current_user, "role", None) != "Operator":
        return area_ids, floor_ids
    if area_ids or floor_ids:
        return area_ids, floor_ids
    rows = (
        db.query(UserPermission.floor_id)
        .filter(UserPermission.user_id == current_user.id)
        .all()
    )
    ids = [row[0] for row in rows if row[0] is not None]
    return None, ids if ids else [-1]


def can_manage_user_for_update(actor_role: str, target_role: str) -> bool:
    """
    Who may PATCH-update an existing user (email and role are immutable on that endpoint).

    Mirrors creation reach: Superadmin may change Admin, Operator, or another Superadmin;
    Admin may change Operator only; Operators cannot manage other users via this API.

    Self-edit is allowed when the actor is permitted for the target role (e.g. Superadmin
    editing own name/password). Role elevation is impossible because role is not accepted.
    """
    a = _canon(actor_role)
    t = _canon(target_role)
    if a == ROLE_OPERATOR:
        return False
    if a == ROLE_SUPERADMIN:
        return True
    if a == ROLE_ADMIN:
        return t == ROLE_OPERATOR
    return False


def can_delete_user(actor_role: str, target_role: str) -> bool:
    """
    Return whether an actor may delete a user with the target role.

    Superadmins may delete any user. Admins may delete non-Superadmin users.
    Operators cannot delete users.
    """
    actor = _canon(actor_role)
    target = _canon(target_role)
    if actor == ROLE_SUPERADMIN:
        return True
    if actor == ROLE_ADMIN:
        return target != ROLE_SUPERADMIN
    return False