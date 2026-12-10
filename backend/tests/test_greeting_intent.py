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
