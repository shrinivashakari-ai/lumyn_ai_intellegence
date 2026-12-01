import socket

import pytest

import app.utils.json_connection as json_connection
import app.monitoring.leap_connection_limits as leap_connection_limits
from app.utils.json_connection import JsonReceiveError, recv_json, send_json


class FakeSocket:
    def __init__(self, chunks):
        self.chunks = iter(chunks)
        self.timeout = None

    def gettimeout(self):
        return self.timeout

    def settimeout(self, timeout):
        self.timeout = timeout

    def recv(self, _size):
        chunk = next(self.chunks)
        if isinstance(chunk, BaseException):
            raise chunk
        return chunk


@pytest.mark.parametrize(
    ("chunks", "reason"),
    [
        ([b""], "connection_closed"),
        ([b"{not json}\r\n"], "invalid_json"),
        ([socket.timeout()], "read_timeout"),
        ([OSError("private socket detail")], "socket_read_error"),
    ],
)
def test_recv_json_can_report_safe_failure_reasons(chunks, reason):
    with pytest.raises(JsonReceiveError) as error:
        recv_json(FakeSocket(chunks), raise_on_error=True)

    assert error.value.reason == reason
    assert "private socket detail" not in str(error.value)


@pytest.mark.parametrize(
    "chunks",
    [
        [b""],
        [b"{not json}\r\n"],
        [socket.timeout("private network detail")],
        [OSError("private socket detail")],
        [JsonReceiveError("private receive detail")],
    ],
)
def test_recv_json_preserves_none_result_for_existing_callers(chunks, capsys):
    assert recv_json(FakeSocket(chunks)) is None
    assert "private" not in capsys.readouterr().out


def test_recv_json_reports_missing_socket():
    with pytest.raises(JsonReceiveError) as error:
        recv_json(None, raise_on_error=True)

    assert error.value.reason == "connection_unavailable"


def test_send_json_does_not_log_socket_error_details(capsys):
    class BrokenSocket:
        def sendall(self, _payload):
            raise OSError("private socket detail")

    assert send_json(BrokenSocket(), {}) is False
    assert "private socket detail" not in capsys.readouterr().out


def test_tls_failure_logs_only_safe_stage_and_closes_raw_socket(
    monkeypatch,
    capsys,
):
    class FakeContext:
        verify_mode = None
        check_hostname = None

        def load_verify_locations(self, **_kwargs):
            pass

        def load_cert_chain(self, **_kwargs):
            pass

        def wrap_socket(self, _sock, **_kwargs):
            raise json_connection.ssl.SSLError(
                "private hostname, certificate path, and key detail"
            )

    class FakeRawSocket:
        closed = False

        def close(self):
            self.closed = True

    raw_socket = FakeRawSocket()
    monkeypatch.setattr(json_connection, "normalize_private_network_ip", lambda value, *_: value)
    monkeypatch.setattr(json_connection, "get_proc_hostname", lambda *_args: "private-host")
    monkeypatch.setattr(
        json_connection,
        "get_processor_cert_paths",
        lambda *_args: {
            "lap_root": "private-root.pem",
            "leap_signed_csr": "private-client.pem",
            "leap_private_key": "private-key.pem",
        },
    )
    monkeypatch.setattr(
        json_connection.ssl,
        "SSLContext",
        lambda *_args: FakeContext(),
    )
    monkeypatch.setattr(
        json_connection.socket,
        "create_connection",
        lambda *_args, **_kwargs: raw_socket,
    )
    monkeypatch.setattr(
        leap_connection_limits,
        "report_connect_outcome",
        lambda **_kwargs: "ssl",
    )

    assert json_connection.create_ssl_connection(
        "192.0.2.1",
        "00:00:00:00:00:01",
        "processor",
    ) is None

    output = capsys.readouterr().out
    assert "stage=TLS handshake" in output
    assert "error_type=SSLError" in output
    assert "192.0.2.1" not in output
    assert "private" not in output
    assert raw_socket.closed
