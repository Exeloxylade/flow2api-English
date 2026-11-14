"""Omni Flash 1.2 catalog shared with the English Flow2API clone.

Uses the macaron_cookie model keys with Google's documented 3-15 second
generation range in both 16:9 and 9:16. The fork's older portrait-only entries
for 11-15 seconds are expanded; those keys already accept an independent ratio.
https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/omni-1-2-flash
"""


def register_omni_12_models(model_config, video_base_models=None):
    for orientation in ("landscape", "portrait"):
        for seconds in range(3, 16):
            model_config[f"omni-1.2-flash-{seconds}s-{orientation}"] = {
                "type": "video",
                "video_type": "omni",
                "model_key": f"macaron_cookie_t2v_{seconds}s",
                "reference_model_key": f"macaron_cookie_r2v_{seconds}s",
                "reference_duration": seconds,
                "reference_model_display_name": "Omni 1.2 Flash",
                "aspect_ratio": f"VIDEO_ASPECT_RATIO_{orientation.upper()}",
                "supports_images": True,
                "min_images": 0,
                "max_images": 3,
                "use_v2_model_config": True,
                "allow_tier_upgrade": False,
                "listed": True,
                "display_name": f"Omni 1.2 Flash · {seconds}s · {orientation}",
            }
    model_config["omni-1.2-flash"] = dict(model_config["omni-1.2-flash-8s-landscape"])
    # Generic names follow the current generation; explicit 1.1 aliases stay intact.
    for alias, orientation in (("omni", "landscape"), ("omni_portrait", "portrait")):
        model_config[alias] = dict(model_config[f"omni-1.2-flash-8s-{orientation}"], listed=False)
    if video_base_models is not None:
        video_base_models["omni-1.2-flash"] = {
            orientation: f"omni-1.2-flash-8s-{orientation}"
            for orientation in ("landscape", "portrait")
        }
