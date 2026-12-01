import socket

import start_server


def test_frontend_url_prefers_resolvable_lumyn(monkeypatch):
    monkeypatch.setattr(socket, "gethostbyname", lambda host: "127.0.0.1")

    assert start_server._resolve_frontend_url() == "http://lumyn:3000/"


def test_frontend_url_falls_back_to_loopback(monkeypatch):
    def missing_alias(host):
        raise socket.gaierror("not found")

    monkeypatch.setattr(socket, "gethostbyname", missing_alias)

    assert start_server._resolve_frontend_url() == "http://127.0.0.1:3000/"


def test_spa_handler_uses_product_server_banner():
    assert start_server.SpaHandler.server_version == "Lumyn"
    assert start_server.SpaHandler.sys_version == ""
    handler = object.__new__(start_server.SpaHandler)
    assert handler.version_string() == "Lumyn"
