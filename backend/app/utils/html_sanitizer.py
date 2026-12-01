"""Allow-list HTML sanitizer for stored rich text. Mirrors the frontend DOMPurify config."""
from __future__ import annotations

import re
from html import escape
from html.parser import HTMLParser

ALLOWED_TAGS = {
    "a", "b", "blockquote", "br", "code", "em", "h1", "h2", "h3", "h4", "h5", "h6",
    "i", "li", "ol", "p", "s", "strong", "u", "ul",
}
VOID_TAGS = {"br"}
DROP_WITH_CONTENT = {"script", "style", "iframe", "object", "embed", "svg", "math", "template", "noscript"}
_SAFE_URL = re.compile(r"^(?:(?:https?|mailto):|/(?!/)|#)", re.IGNORECASE)
_CONTROL = re.compile(r"[\x00-\x20]+")


class _Sanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.stack: list[str] = []
        self.skip_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag in DROP_WITH_CONTENT:
            self.skip_depth += 1
            return
        if self.skip_depth or tag not in ALLOWED_TAGS:
            return
        rendered = ""
        if tag == "a":
            href = next((v for k, v in attrs if k == "href" and v), None)
            if href is not None and _SAFE_URL.match(_CONTROL.sub("", href)):
                rendered = f' href="{escape(href.strip(), quote=True)}" rel="noopener noreferrer"'
        self.out.append(f"<{tag}{rendered}>")
        if tag not in VOID_TAGS:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        if tag in VOID_TAGS and not self.skip_depth:
            self.out.append(f"<{tag}>")

    def handle_endtag(self, tag):
        if tag in DROP_WITH_CONTENT:
            self.skip_depth = max(0, self.skip_depth - 1)
            return
        if self.skip_depth or tag not in ALLOWED_TAGS or tag in VOID_TAGS:
            return
        if tag in self.stack:
            while self.stack:
                top = self.stack.pop()
                self.out.append(f"</{top}>")
                if top == tag:
                    break

    def handle_data(self, data):
        if not self.skip_depth:
            self.out.append(escape(data, quote=False))

    def result(self) -> str:
        while self.stack:
            self.out.append(f"</{self.stack.pop()}>")
        return "".join(self.out)


def sanitize_rich_html(value: str | None) -> str:
    parser = _Sanitizer()
    parser.feed(str(value or ""))
    parser.close()
    return parser.result()
