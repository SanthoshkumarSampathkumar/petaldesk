# Performance notes

PetalDesk grew from an earlier DeskDive Responsive companion. The measurements below identify that prototype where appropriate.

## PetalDesk 0.1.0 offline measurements

All three workflows ran on a visible Windows desktop with Top Billing disabled.

| Workflow | Result | Elapsed |
| --- | --- | --- |
| Calculator and 50 + 60 | One app launch, read back 110 | 1,238 ms |
| Notepad | Blank tab, set, append, replace, read back "green tulip and fern" | 328 ms |
| Windows Clock | One app launch, stopwatch start and pause, both states verified | 1,489 ms |

## Predecessor measurements

The installed DeskDive 0.4.1 history records launch actions as `applied_unverified`. Its local source returns a launch receipt without a window or result predicate, and subsequent steps depend on model rounds. The installed reply panel also holds typed follow-ups while the session is running. In five recent launch-containing turns, the first recorded launch occurred **6,242–12,852 ms** into the turn, and total duration was **12,395–60,046 ms**. In one turn, two unverified launches were recorded at **6,999 and 11,794 ms**. The telemetry omits the original prompt and app identity, so those rows cannot establish the timing of the reported four Calculator launches. The original provider-backed Calculator request was not rerun because that path can upload full desktop captures. An offline sample of 20 legacy captures measured **33.5 ms p50 / 38.7 ms p95**.

| New path | Measured on this PC |
| --- | --- |
| Calculator, fresh launch | **1,362 ms** to independently read **110**, one launch. Open and identify **1,061 ms**, clear **102 ms**, first operand **77 ms**, second operand **85 ms**, equals and readback **35 ms**. |
| Calculator, reused window | **544–790 ms** to **110** on measured warm-window runs, zero new launches. |
| Notepad, verified multi-step | **7,313–11,632 ms** total. Top Billing planning **6,949–11,231 ms**, followed by **363–400 ms** for a blank tab, set, append, replace, and readback of **DeskDive test green**. |
| Calculator to Notepad | **7,378 ms**, including **6,921 ms** of planning. Verified **17** in Calculator, then **Result: 17** in a separate Notepad tab. |
| Live text follow-up and Stop | **2.6 ms** and **1.0 ms** acknowledgement in one live run. The follow-up wrote **blue tulip**. A separate test kept an action in flight through cancellation and checked that the next action never ran. |
| Integrated callout | **407 ms** from submitting the warm Calculator UI request to observing **Calculator shows 110** beside Calculator. The callout overlapped neither Calculator nor the composer and dismissed on click. |

The configured alternate Top Billing model produced the same test workflow in **3,570 and 10,356 ms**. The original brain produced it in **6,487 and 3,690 ms** in the same spot check. These samples did not justify changing the model route. Model planning remains the longest stage for general workflows.

## Speech latency

The existing local launcher uses Whisper.cpp b5907 on CPU with six threads and `ggml-small.en-q5_1.bin`. DeskDive sets both early ASR and the minimum silence window to 1,400 ms. The new launcher warms an installed Whisper worker and submits the utterance when the user clicks the flower again. Clicking the flower to start recording interrupts an active turn immediately. The final transcript can launch a revised request, and an utterance of “Stop” leaves it stopped. Audio stays on localhost. Windows dictation can also feed the text box through Win+H.

| Local measurement | Existing small English | New base English default |
| --- | --- | --- |
| Full clip to final text, three clean synthetic commands | 2,620–2,851 ms | 521–550 ms |
| One-second replay prefix to provisional decode, two clips | 2,599–2,611 ms | 495–517 ms |

Both models preserved the three synthetic commands’ intent. The prefix results are offline partial-decoding probes. Including the first second of audio, those times are **3,599–3,611 ms** for small and **1,495–1,517 ms** for base from synthetic audio onset. The running assistant currently displays final transcripts only. In the synthetic end-of-speech replay through the new voice/action pipeline, final text arrived after **634 ms** of transcription, first input was dispatched at **964 ms** from simulated release, and **110** was verified at **1,242 ms**. Voice barge-in acknowledged in **1.1 ms** in that run, and the synthetic “Stop” decoded in **519 ms**. The synthetic fixture bypasses the physical microphone and measures release with audio already available. Recognition accuracy with real microphones, accents, background noise, and long utterances remains unmeasured.

### Streaming options

- **Whisper.cpp stream** can produce updates by repeatedly decoding windows of microphone audio. It is close to the installed recognizer, but costs repeated CPU work and needs reconciliation of changing partial text. This checkout uses the existing single-shot server. [Whisper.cpp streaming example](https://github.com/ggml-org/whisper.cpp/blob/master/examples/stream/README.md)
- **sherpa-onnx streaming Zipformer** accepts incremental audio and exposes partial results and configurable endpoint rules. It is a candidate for local always-listening voice, with an additional runtime/model and an accuracy evaluation needed on this machine. [sherpa-onnx streaming API](https://k2-fsa.github.io/sherpa/onnx/javascript-api/examples/api_streaming_asr.html)
- **Deepgram live streaming** exposes interim and finalized segments and configurable pause detection. It requires a separate remote audio connection and credentials, and would add network latency and external audio handling. [Deepgram endpointing and interim results](https://developers.deepgram.com/docs/understand-endpointing-interim-results/)
