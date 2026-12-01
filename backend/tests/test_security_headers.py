import pytest

from app.security_headers import frontend_csp, frontend_security_headers


@pytest.mark.parametrize(
    ("host", "expected_sources"),
    [
        ("lumyn:3000", "http://lumyn:8000 ws://lumyn:8000"),
        ("127.0.0.1:3000", "http://127.0.0.1:8000 ws://127.0.0.1:8000"),
        ("localhost:3000", "http://localhost:8000 ws://localhost:8000"),
        ("lumyn.:3000", "http://lumyn.:8000 ws://lumyn.:8000"),
        ("192.168.1.209:3000", "http://192.168.1.209:8000 ws://192.168.1.209:8000"),
        ("[::1]:3000", "http://[::1]:8000 ws://[::1]:8000"),
        ("::1", "http://[::1]:8000 ws://[::1]:8000"),
    ],
)
def test_frontend_csp_uses_the_requested_host(host, expected_sources):
    csp = frontend_csp(host)

    assert f"connect-src 'self' {expected_sources};" in csp
    assert "style-src 'self' 'unsafe-inline'" in csp
    assert "frame-ancestors 'self'" in csp
    assert "object-src 'none'" in csp
    assert "base-uri 'self'" in csp
    assert "form-action 'self'" in csp
    if host in {"[::1]:3000", "::1"}:
        assert "127.0.0.1" not in csp

    headers = dict(frontend_security_headers(host))
    assert headers["Cross-Origin-Opener-Policy"] == "same-origin"


@pytest.mark.parametrize("host", ["bad_host!:3000", "", None, "[::1]junk"])
def test_frontend_csp_fails_closed_for_invalid_hosts(host):
    csp = frontend_csp(host)

    assert "connect-src 'self';" in csp
    assert ":8000" not in csp
    assert "127.0.0.1" not in csp
    assert dict(frontend_security_headers(host))["Cross-Origin-Opener-Policy"] == "same-origin"


def test_frontend_csp_nonce_and_trustworthy_host_parsing():
    from app.security_headers import _is_trustworthy_origin

    csp = frontend_csp("lumyn:3000", "test-style-nonce")

    assert "style-src 'self' 'nonce-test-style-nonce'" in csp
    assert "'unsafe-inline'" not in csp.split("style-src ", 1)[1].split(";", 1)[0]
    assert _is_trustworthy_origin("::1")
    assert _is_trustworthy_origin("[::1]:3000")
    assert _is_trustworthy_origin("localhost.:3000")


def test_frontend_csp_rejects_malformed_nonce():
    with pytest.raises(ValueError, match="not valid in a CSP nonce"):
        frontend_csp("lumyn:3000", "nonce; script-src 'unsafe-inline'")
