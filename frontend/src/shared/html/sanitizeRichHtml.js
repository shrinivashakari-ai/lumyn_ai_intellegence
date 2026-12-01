import DOMPurify from "dompurify";

const SANITIZER_CONFIG = {
  ALLOWED_TAGS: [
    "a",
    "b",
    "blockquote",
    "br",
    "code",
    "em",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "i",
    "li",
    "ol",
    "p",
    "s",
    "strong",
    "u",
    "ul",
  ],
  ALLOWED_ATTR: ["href", "rel", "target"],
  ALLOW_UNKNOWN_PROTOCOLS: false,
  ALLOWED_URI_REGEXP: /^(?:\/(?!\/)|#)/i,
};

export function sanitizeRichHtml(input) {
  const html = String(input ?? "");
  if (!html.trim() || typeof DOMParser === "undefined") return "";
  const sanitized = DOMPurify.sanitize(html, SANITIZER_CONFIG);
  const document = new DOMParser().parseFromString(sanitized, "text/html");
  document.querySelectorAll("a").forEach((link) => {
    const href = link.getAttribute("href") || "";
    if (!href.startsWith("/") || href.startsWith("//")) {
      link.removeAttribute("href");
      link.removeAttribute("target");
      link.removeAttribute("rel");
      return;
    }
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  });
  return document.body.innerHTML;
}
