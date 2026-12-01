from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from sqlalchemy.orm import Session
from app.database.session import get_db
from app.models.user_model import User
from app.crud import home as crud_home
import os
from app.dependencies.auth import get_current_user
from app.utils.html_sanitizer import sanitize_rich_html
from app.api.routes.theme import require_theme_editor
from app.utils.upload_validation import (
    MAX_IMAGE_UPLOAD_BYTES,
    IMAGE_SIGNATURES,
    IMAGE_UPLOADS,
    read_validated_upload,
    safe_upload_filename,
)
from app.utils.paths import get_background_image_dir, get_logo_image_dir  # LUTRON_EXE_STATIC_UPLOAD_PATHS

router = APIRouter()

# ----------- GET ROUTES -----------

@router.get("/lutron", response_model=None)
def get_lutron_content(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = crud_home.get_home_page_content_by_page("Lutron", db)
    if not data:
        raise HTTPException(status_code=404, detail="Lutron widget not found")
    return data


@router.get("/client", response_model=None)
def get_client_content(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = crud_home.get_home_page_content_by_page("Client", db)
    if not data:
        raise HTTPException(status_code=404, detail="Client widget not found")
    return data


@router.get("/project", response_model=None)
def get_project_content(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = crud_home.get_home_page_content_by_page("Project", db)
    if not data:
        raise HTTPException(status_code=404, detail="Project widget not found")
    return data


# ----------- POST ROUTES -----------

UPLOAD_DIR = get_background_image_dir()
os.makedirs(UPLOAD_DIR, exist_ok=True)

@router.post("/lutron", response_model=dict)
async def set_lutron_home_page_content(
    description: str = Form(None),
    background_image: UploadFile = File(None),
    db: Session = Depends(get_db),
    user: User = Depends(require_theme_editor)
):
    page = "Lutron"
    content_dict = {}

    if description:
        content_dict["description"] = sanitize_rich_html(description)

    if background_image:
        file_ext, file_data = await read_validated_upload(
            background_image,
            allowed_types=IMAGE_UPLOADS,
            signatures=IMAGE_SIGNATURES,
            label="background image",
            max_bytes=MAX_IMAGE_UPLOAD_BYTES,
        )
        file_name = safe_upload_filename(file_ext)
        file_path = os.path.join(UPLOAD_DIR, file_name)
        with open(file_path, "wb") as f:
            f.write(file_data)
        content_dict["background_image"] = f"/background_image/{file_name}"

    if content_dict:
        return crud_home.upsert_home_page_content(page, content_dict, db)

    return crud_home.get_home_page_content_by_page(page, db)


BACKGROUND_UPLOAD_DIR = get_background_image_dir()
LOGO_UPLOAD_DIR = get_logo_image_dir()

os.makedirs(BACKGROUND_UPLOAD_DIR, exist_ok=True)
os.makedirs(LOGO_UPLOAD_DIR, exist_ok=True)

@router.post("/client", response_model=dict)
async def set_client_home_page_content(
    name: str = Form(None),
    description: str = Form(None),
    background_image: UploadFile = File(None),
    logo_image: UploadFile = File(None),
    favicon_image: UploadFile = File(None),
    db: Session = Depends(get_db),
    user: User = Depends(require_theme_editor)
):
    page = "Client"
    content_dict = {}

    if name:
        content_dict["name"] = name
    if description:
        content_dict["description"] = sanitize_rich_html(description)

    if background_image:
        file_ext, file_data = await read_validated_upload(
            background_image,
            allowed_types=IMAGE_UPLOADS,
            signatures=IMAGE_SIGNATURES,
            label="background image",
            max_bytes=MAX_IMAGE_UPLOAD_BYTES,
        )
        file_name = safe_upload_filename(file_ext)
        file_path = os.path.join(BACKGROUND_UPLOAD_DIR, file_name)
        with open(file_path, "wb") as f:
            f.write(file_data)
        content_dict["background_image"] = f"/background_image/{file_name}"

    if logo_image:
        file_ext, file_data = await read_validated_upload(
            logo_image,
            allowed_types=IMAGE_UPLOADS,
            signatures=IMAGE_SIGNATURES,
            label="logo image",
            max_bytes=MAX_IMAGE_UPLOAD_BYTES,
        )
        file_name = safe_upload_filename(file_ext)
        file_path = os.path.join(LOGO_UPLOAD_DIR, file_name)
        with open(file_path, "wb") as f:
            f.write(file_data)
        content_dict["logo_image"] = f"/logo_image/{file_name}"

    if favicon_image:
        file_ext, file_data = await read_validated_upload(
            favicon_image,
            allowed_types=IMAGE_UPLOADS,
            signatures=IMAGE_SIGNATURES,
            label="favicon image",
            max_bytes=MAX_IMAGE_UPLOAD_BYTES,
        )
        file_name = safe_upload_filename(file_ext)
        file_path = os.path.join(LOGO_UPLOAD_DIR, file_name)
        with open(file_path, "wb") as f:
            f.write(file_data)
        content_dict["favicon_image"] = f"/logo_image/{file_name}"

    if content_dict:
        return crud_home.upsert_home_page_content(page, content_dict, db)

    return crud_home.get_home_page_content_by_page(page, db)


@router.post("/project", response_model=dict)
def set_project_home_page_content(
    name: str = Form(None),
    description: str = Form(None),
    address: str = Form(None),
    location_link: str = Form(None),
    overall_area_size: str = Form(None),
    installed_solutions: str = Form(None),  # comma-separated input
    db: Session = Depends(get_db),
    user: User = Depends(require_theme_editor)
):
    page = "Project"
    content_dict = {}

    if location_link and not location_link.strip().lower().startswith(("http://", "https://")):
        raise HTTPException(status_code=422, detail="location_link must be an http(s) URL")

    if name:
        content_dict["name"] = name
    if description:
        content_dict["description"] = sanitize_rich_html(description)
    if address:
        content_dict["address"] = address
    if location_link:
        content_dict["location_link"] = location_link
    if overall_area_size:
        content_dict["overall_area_size"] = overall_area_size
    if installed_solutions:
        solutions = [s.strip() for s in installed_solutions.split(",") if s.strip()]
        content_dict["installed_solutions"] = solutions

    if content_dict:
        return crud_home.upsert_home_page_content(page, content_dict, db)

    return crud_home.get_home_page_content_by_page(page, db)
