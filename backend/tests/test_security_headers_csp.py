from app.security_headers import frontend_csp


def test_frontend_csp_allows_style_attributes_without_loosening_style_or_script_sources():
    csp = frontend_csp(style_nonce="test-style-nonce")
    directives = {
        directive.strip().split(" ", 1)[0]: directive.strip()
        for directive in csp.split(";")
    }

    assert directives["style-src-attr"] == "style-src-attr 'unsafe-inline'"
    assert directives["style-src"] == "style-src 'self' 'nonce-test-style-nonce'"
    assert directives["script-src"] == "script-src 'self'"
