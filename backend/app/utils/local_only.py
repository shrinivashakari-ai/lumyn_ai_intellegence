from __future__ import annotations

import ipaddress
import os

from fastapi import HTTPException

PRIVATE_IPV4_NETWORKS = tuple(
    ipaddress.ip_network(cidr)
    for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
)
PRIVATE_IPV6_NETWORK = ipaddress.ip_network("fc00::/7")


def normalize_loopback_host(host: str | None, setting_name: str) -> str:
    if not host:
        raise RuntimeError(f"{setting_name} must use a loopback IP address.")
    if host.lower() == "localhost":
        return "127.0.0.1"
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        raise RuntimeError(
            f"{setting_name} must use a loopback IP address; hostnames are not allowed."
        ) from None
    if not address.is_loopback:
        raise RuntimeError(f"{setting_name} must use a loopback IP address.")
    return str(address)


def normalize_private_network_ip(host: str | None, setting_name: str) -> str:
    if not host:
        raise RuntimeError(f"{setting_name} must use a private network IP address.")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        raise RuntimeError(
            f"{setting_name} must use a private network IP address; hostnames are not allowed."
        ) from None

    is_allowed = (
        address.is_loopback
        or address.is_link_local
        or (
            address.version == 4
            and any(address in network for network in PRIVATE_IPV4_NETWORKS)
        )
        or (address.version == 6 and address in PRIVATE_IPV6_NETWORK)
    )
    if not is_allowed:
        raise RuntimeError(f"{setting_name} must use a private or loopback IP address.")
    return str(address)


def reject_email_delivery() -> None:
    setting = os.getenv("ALLOW_SMTP_EMAIL_DELIVERY", "false").strip().casefold()
    if setting in {"1", "true", "yes", "on"}:
        return
    if setting not in {"0", "false", "no", "off", ""}:
        raise HTTPException(
            status_code=503,
            detail="ALLOW_SMTP_EMAIL_DELIVERY must be a boolean value.",
        )
    raise HTTPException(
        status_code=503,
        detail=(
            "Email delivery is disabled. Set ALLOW_SMTP_EMAIL_DELIVERY=true "
            "after configuring and verifying the local SMTP relay."
        ),
    )
