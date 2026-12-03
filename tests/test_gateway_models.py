from custom_components.ampx.gateway import default_model, is_openrouter, ping_path


def test_openrouter_detected_from_base_url():
    assert is_openrouter("https://openrouter.ai/api/v1")
    assert not is_openrouter("https://or.ajitthapa.me/v1")


def test_openrouter_prefers_its_own_auto_router():
    models = ["anthropic/claude-sonnet-4.5", "openrouter/auto", "z-ai/glm-4.6"]
    assert default_model(models, "https://openrouter.ai/api/v1") == "openrouter/auto"


def test_omniroute_keeps_auto():
    assert default_model(["auto", "gpt-4o"], "https://or.example.com/v1") == "auto"


def test_other_gateway_falls_back_to_a_listed_model():
    assert default_model(["llama3.1", "qwen2.5"], "http://nas:11434/v1") == "llama3.1"
    assert default_model([], "http://nas:11434/v1") == "auto"


def test_ping_uses_the_cheap_endpoint_on_openrouter():
    assert ping_path("https://openrouter.ai/api/v1") == "/key"
    assert ping_path("https://or.ajitthapa.me/v1") == "/models"
