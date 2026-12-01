import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session
from app.crud.installation_settings import (
    SETTING_KEY_INTELLIGENCE_COMPLAINT_RECIPIENT,
    get_setting,
    upsert_setting,
)
from app.database.session import get_db
from app.schemas.email_settings import EmailServerSettingsCreate, EmailServerSettingsInDB, SendEmailRequest, EmailServerSettingsPublic
from app.crud import email_settings as email_crud
from app.models.user_model import User
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import require_operator_permission_for_scope
from app.utils.local_only import reject_email_delivery


router = APIRouter()

_EMAIL_ADDRESS = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ComplaintRecipientRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=254)


@router.post("/create", response_model=EmailServerSettingsInDB)
def create_email_server_settings(
    settings: EmailServerSettingsCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    # ---------- Admin & Superadmin Permission Check ----------
    require_operator_permission_for_scope(
        required_level=4,   # Admin + Superadmin only
        db=db,
        current_user=user
    )

    reject_email_delivery()
    return email_crud.create_email_settings(db, settings)


@router.get("/list", response_model=list[EmailServerSettingsPublic])
def list_email_server_settings(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    # ---------- Admin & Superadmin Permission Check ----------
    require_operator_permission_for_scope(
        required_level=4,   # Admin + Superadmin only
        db=db,
        current_user=user
    )

    return email_crud.get_all_email_settings(db)


@router.get("/complaint-recipient")
def get_complaint_recipient(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    require_operator_permission_for_scope(
        required_level=4,
        db=db,
        current_user=user,
    )
    setting = get_setting(db, SETTING_KEY_INTELLIGENCE_COMPLAINT_RECIPIENT)
    return {"email": setting.setting_value if setting else ""}


@router.put("/complaint-recipient")
def set_complaint_recipient(
    payload: ComplaintRecipientRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    require_operator_permission_for_scope(
        required_level=4,
        db=db,
        current_user=user,
    )
    email = payload.email.strip()
    if not _EMAIL_ADDRESS.fullmatch(email):
        raise HTTPException(status_code=422, detail="Enter a valid support email address.")
    upsert_setting(
        db,
        SETTING_KEY_INTELLIGENCE_COMPLAINT_RECIPIENT,
        email,
        updated_by=user.id,
    )
    return {"email": email}


@router.post("/send-test-email")
def send_email_api(
    payload: SendEmailRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user)
):
    # ---------- Admin & Superadmin Permission Check ----------
    require_operator_permission_for_scope(
        required_level=4,   # Admin + Superadmin only
        db=db,
        current_user=user
    )

    reject_email_delivery()
    success = email_crud.send_email(
        db=db,
        to_email=payload.to_email,
        subject=payload.subject,
        body="Hello there!\n\nThis is a test email to check SMTP configurations. Please ignore..\n\nThank you",
        is_html=False
    )

    if not success:
        raise HTTPException(status_code=500, detail="Failed to send email.")

    return {"status": "success", "message": "Email sent successfully."}