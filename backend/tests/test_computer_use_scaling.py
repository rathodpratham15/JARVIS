from jarvis.core.computer_use import _as_data_url, _scale_action


def test_scale_action_maps_retina_coordinates():
    # model saw 1280x800, real screen is 1440x900 points
    out = _scale_action({"action": "click", "x": 640, "y": 400}, 1440 / 1280, 900 / 800)
    assert (out["x"], out["y"]) == (720, 450)


def test_scale_action_leaves_non_pointer_actions_alone():
    a = {"action": "type", "text": "hi"}
    assert _scale_action(a, 2, 2) == a


def test_scale_action_tolerates_garbage_coordinates():
    a = {"action": "click", "x": "abc", "y": 5}
    assert _scale_action(a, 2, 2) == a


def test_data_url_detects_jpeg_vs_png():
    assert _as_data_url("/9j/4AAQ").startswith("data:image/jpeg;")
    assert _as_data_url("iVBORw0K").startswith("data:image/png;")
