from ai import KofiConversationEngine
from speech import KasaASREngine, KasaTTSEngine


def main() -> None:
    asr = KasaASREngine()
    tts = KasaTTSEngine()
    ai = KofiConversationEngine()

    print("Warming up ASR and TTS engines...")
    asr.warmup()
    tts.warmup()
    print("Ready!")

    turns = [
        "Akwaaba",
        "Me pɛ sɛ metɔn tomato",
        "45",
        "50",
    ]

    last_wav = b""
    for turn_number, user_text in enumerate(turns, start=1):
        action = ai.respond(user_text, session_id="farmer_demo")
        last_wav = tts.synthesize(action.spoken_reply)
        print(f"\n[Turn {turn_number}] User: {user_text}")
        print(f"  AI ({action.language}): {action.spoken_reply}")
        print(f"  Navigation: {action.nav_target} | Slots: {action.slots}")
        print(f"  Generated WAV: {len(last_wav)} bytes")

    if not last_wav:
        raise RuntimeError("TTS returned no audio for the final AI reply.")

    output_filename = "latest_reply.wav"
    with open(output_filename, "wb") as output_file:
        output_file.write(last_wav)
    transcript = asr.transcribe(last_wav, filename=output_filename)
    print(f"\nASR round-trip ({output_filename}): {transcript!r}")


if __name__ == "__main__":
    main()
