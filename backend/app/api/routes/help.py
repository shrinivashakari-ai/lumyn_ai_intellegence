# routes/help_upload.py

from fastapi import APIRouter, UploadFile, File, Form, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database.session import get_db
from app.models.help import HelpUpload
import os
from app.models.user_model import User
from app.dependencies.auth import get_current_user
from app.dependencies.permissions import require_operator_permission_for_scope
from app.utils.paths import get_help_files_dir  # LUTRON_EXE_HELP_UPLOAD_PATHS
from app.utils.upload_validation import (
    MAX_PDF_UPLOAD_BYTES,
    PDF_SIGNATURES,
    PDF_UPLOADS,
    read_validated_upload,
    safe_upload_filename,
)


router = APIRouter()

@router.post("/upload")
async def upload_or_update_help_file(
    name: str = Form(...),  # e.g., "Project Information/Scope"
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    require_operator_permission_for_scope(
        required_level=5,
        db=db,
        current_user=current_user,
    )

    # ---------- Define local relative path ----------
    upload_dir = get_help_files_dir()

    # Create a unique filename using UUID and original file extension
    file_ext, file_data = await read_validated_upload(
        file,
        allowed_types=PDF_UPLOADS,
        signatures=PDF_SIGNATURES,
        label="help",
        max_bytes=MAX_PDF_UPLOAD_BYTES,
    )
    unique_filename = safe_upload_filename(file_ext)
    file_path = os.path.join(upload_dir, unique_filename)

    # Save the file
    with open(file_path, "wb") as buffer:
        buffer.write(file_data)

    # Save only relative path in DB (e.g., "/help_files/<filename>")
    db_file_path = f"/help_files/{unique_filename}"

    # Check if an entry with the same name exists
    existing = db.query(HelpUpload).filter(HelpUpload.name == name).first()

    if existing:
        existing.file_path = db_file_path
        db.commit()
        db.refresh(existing)
        return {
            "status": "updated",
            "message": "File updated successfully.",
            "data": {
                "id": existing.id,
                "name": existing.name,
                "file_path": existing.file_path
            }
        }
    else:
        new_entry = HelpUpload(name=name, file_path=db_file_path)
        db.add(new_entry)
        db.commit()
        db.refresh(new_entry)
        return {
            "status": "created",
            "message": "File uploaded successfully.",
            "data": {
                "id": new_entry.id,
                "name": new_entry.name,
                "file_path": new_entry.file_path
            }
        }





@router.get("/list")
def list_all_help_files(db: Session = Depends(get_db),user: User = Depends(get_current_user)):
    records = db.query(HelpUpload).all()

    return [
        {
            "id": record.id,
            "name": record.name,
            "file_path": record.file_path
        }
        for record in records
    ]
