from fastapi import FastAPI

from app.api.routes.zone import router as zone_router


def test_zonewise_load_csv_openapi_marks_file_as_binary():
    app = FastAPI()
    app.include_router(zone_router, prefix="/area")

    schema = app.openapi()
    operation = schema["paths"]["/area/upload_zonewise_load_csv"]["post"]
    request_schema_ref = operation["requestBody"]["content"]["multipart/form-data"][
        "schema"
    ]["$ref"]
    request_schema_name = request_schema_ref.rsplit("/", 1)[-1]
    file_schema = schema["components"]["schemas"][request_schema_name]["properties"][
        "file"
    ]

    assert file_schema["type"] == "string"
    assert file_schema["format"] == "binary"
