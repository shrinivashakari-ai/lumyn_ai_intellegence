from pydantic import BaseModel
from typing import Optional

# R-06: Operators may see processors exist; they must not receive LAN recon fields.
PROCESSOR_NETWORK_DETAIL_FIELDS = ("ipv4", "mac", "serial", "sw_version")


def may_see_processor_network_details(role: Optional[str]) -> bool:
    if not isinstance(role, str):
        return False
    return role.strip().lower() in {"admin", "superadmin", "super admin"}


def hide_processor_network_details(payload: BaseModel) -> BaseModel:
    updates = {
        field: None
        for field in PROCESSOR_NETWORK_DETAIL_FIELDS
        if hasattr(payload, field)
    }
    if not updates:
        return payload
    return payload.model_copy(update=updates)


class ProcessorBase(BaseModel):
    server: Optional[str] = None
    ipv4: Optional[str] = None
    system: Optional[str] = None
    serial: Optional[str] = None
    mac: Optional[str] = None
    claimed: Optional[str] = None
    sw_version: Optional[str] = None
    status: Optional[str] = None

    class Config:
        from_attributes = True

class ProcessorOut(ProcessorBase):
    id: int
    server: Optional[str] = None


class ProcessorListAllOut(BaseModel):
    id: int
    ipv4: Optional[str] = None
    system: Optional[str] = None
    serial: Optional[str] = None
    handshake_status: Optional[bool] = None

    class Config:
        from_attributes = True
