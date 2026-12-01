from __future__ import annotations

import re
import unicodedata


_SOCIAL_RESPONSES: dict[str, tuple[str, str]] = {}
for _phrase in (
    "hi",
    "hi there",
    "hii",
    "hiii",
    "hey",
    "hey there",
    "heyy",
    "hello",
    "hello there",
    "helo",
    "hallo",
    "howdy",
):
    _SOCIAL_RESPONSES[_phrase] = ("greeting", "Hello! How can I help you today?")
for _phrase in (
    "good morning",
    "goodmorning",
    "good mooring",
    "goodmooring",
):
    _SOCIAL_RESPONSES[_phrase] = (
        "greeting",
        "Good morning! How can I help you today?",
    )
_SOCIAL_RESPONSES["good afternoon"] = (
    "greeting",
    "Good afternoon! How can I help you today?",
)
_SOCIAL_RESPONSES["good evening"] = (
    "greeting",
    "Good evening! How can I help you today?",
)
for _phrase in (
    "how are you",
    "how are u",
    "how r u",
    "how are you doing",
    "how's it going",
    "hows it going",
):
    _SOCIAL_RESPONSES[_phrase] = (
        "conversation",
        "I'm doing well, thank you! How can I help you?",
    )
for _phrase in (
    "thank you",
    "thankyou",
    "thanks",
    "thanks a lot",
    "thank you very much",
    "thx",
    "thanx",
    "ty",
):
    _SOCIAL_RESPONSES[_phrase] = ("conversation", "You're welcome!")
for _phrase in ("bye", "goodbye", "good bye", "see you", "take care"):
    _SOCIAL_RESPONSES[_phrase] = ("conversation", "Goodbye! Have a great day.")
for _phrase in (
    "who are you",
    "who are u",
    "who're you",
    "what are you",
    "what are you called",
):
    _SOCIAL_RESPONSES[_phrase] = (
        "conversation",
        "I'm Lumyn AI, your local building intelligence assistant.",
    )
for _phrase in ("what can you do", "what can you do for me"):
    _SOCIAL_RESPONSES[_phrase] = (
        "conversation",
        "I can answer evidence-based questions about occupancy, current power and available energy reports, active alarms, device and shade availability, and the system-health signals exposed by Lumyn, using your authorized data.",
    )
_HELP_ANSWER = (
    "Try asking: 'How many areas are occupied on [floor name]?', "
    "'What is the current power on [floor name]?', "
    "'Which devices are offline on [floor name]?', or "
    "'Are there active alarms on all floors?' Use an authorized floor name."
)
for _phrase in ("help", "what can i ask", "what can i ask you"):
    _SOCIAL_RESPONSES[_phrase] = ("conversation", _HELP_ANSWER)

_MIXED_GREETING_RE = re.compile(
    r"^\s*(good\s+morning|goodmorning|good\s+mooring|goodmooring|"
    r"good\s+afternoon|good\s+evening|"
    r"hello\s+there|hi\s+there|hey\s+there|hiii|hii|heyy|hello|helo|"
    r"hallo|howdy|hey|hi)\b[\s\W]+(.+?)\s*$",
    re.IGNORECASE | re.DOTALL,
)


def normalize_conversation_text(text: str) -> str:
    """Normalize social text without fuzzy matching business terms."""
    text = text.casefold().replace("’", "'").replace("‘", "'")
    normalized: list[str] = []
    for index, character in enumerate(text):
        category = unicodedata.category(character)
        if character.isalnum() or character.isspace():
            normalized.append(character)
        elif character in {"'", "-"}:
            previous_is_word = index > 0 and text[index - 1].isalnum()
            next_is_word = index + 1 < len(text) and text[index + 1].isalnum()
            normalized.append(character if previous_is_word and next_is_word else " ")
        elif category.startswith(("P", "S")):
            normalized.append(" ")
        else:
            normalized.append(character)
    return re.sub(r"\s+", " ", "".join(normalized)).strip()


def conversation_response(question: str) -> tuple[str, str] | None:
    """Return a deterministic response for an exact, normalized social message."""
    return _SOCIAL_RESPONSES.get(normalize_conversation_text(question))


social_response = conversation_response


def classify_conversation(question: str) -> str | None:
    response = conversation_response(question)
    return response[0] if response is not None else None


def strip_mixed_greeting(question: str) -> tuple[str | None, str]:
    """Remove a leading greeting only when a non-social question follows it."""
    match = _MIXED_GREETING_RE.match(question)
    if not match:
        return None, question
    remaining = match.group(2).strip()
    if not normalize_conversation_text(remaining) or conversation_response(remaining):
        return None, question
    greeting = normalize_conversation_text(match.group(1))
    return greeting, remaining


def mixed_greeting_response(greeting: str, building_answer: str) -> str:
    normalized = normalize_conversation_text(greeting)
    if normalized.startswith(("good morning", "good mooring")):
        prefix = "Good morning!"
    elif normalized.startswith("good afternoon"):
        prefix = "Good afternoon!"
    elif normalized.startswith("good evening"):
        prefix = "Good evening!"
    else:
        prefix = "Hello!"
    answer = building_answer.strip()
    if not answer:
        return prefix
    return f"{prefix} {answer}"
