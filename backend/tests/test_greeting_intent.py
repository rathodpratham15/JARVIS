import pytest

from jarvis.core.intent_parser import IntentParser


@pytest.mark.parametrize("text", ["hi", "Hello!", "hey jarvis", "Hi Jarvis", "good morning", "jarvis"])
def test_pure_greetings_use_canned_reply(text):
    assert IntentParser().parse_intent(text)["type"] == "greeting"


@pytest.mark.parametrize("text", [
    "hi Jarvis how are you",
    "hey, can you summarize my notes",
    "jarvis what do you think about rust",
    "hello how's it going today",
])
def test_greeting_plus_more_goes_to_llm(text):
    assert IntentParser().parse_intent(text)["type"] == "conversation"


# --- over-eager keyword rules: real questions must reach the LLM -------------
@pytest.mark.parametrize("text", [
    "can you help me write a cover letter",
    "help me debug this python error",
    "I can't stop thinking about my exam",
    "what time should I leave to catch a 5pm flight",
    "tell me about the history of Rome",
    "what's the date of the Battle of Hastings",
    "open source licenses compared",
    "I'll quit my job soon, advice?",
    "exit strategy for startups",
    "what's the difference between rain and snow",
    "what is this error",
    "scan this document for typos",
    "what do you see as the biggest risk",
    "I need to email my professor about the deadline",
    "my search for a job isn't going well",
])
def test_real_questions_are_not_hijacked(text):
    assert IntentParser().parse_intent(text)["type"] == "conversation", text


@pytest.mark.parametrize("text,expected", [
    ("help", "help"),
    ("what can you do", "help"),
    ("bye", "goodbye"),
    ("see you later", "goodbye"),
    ("stop", "goodbye"),
    ("what time is it", "time"),
    ("what's the date", "date"),
    ("what's the weather in Boston", "weather"),
    ("will it rain tomorrow", "weather"),
    ("open Spotify", "open_app"),
    ("hey jarvis, can you please open chrome", "open_app"),
    ("what is this", "visual_recognition"),
    ("scan this", "visual_recognition"),
    ("remind me to call mom at 5pm", "reminder"),
    ("search for pizza near me", "search"),
    ("tell me a joke", "joke"),
    ("turn off the lights", "smart_home"),
    ("calculate 15 plus 7", "calculation"),
])
def test_real_commands_still_work(text, expected):
    assert IntentParser().parse_intent(text)["type"] == expected, text
