# Zubaan (ज़ुबान)

A voice-first prototype that turns spoken money promises into a record both people have agreed to.

Rahul says a deal out loud in Hinglish. Zubaan reads it back to him, then reads the terms to Sunil as a voice note in Bengali. Sunil confirms by voice. Both people get a receipt that holds both voice clips, with a SHA-256 hash of each. Zubaan then sends polite reminders, records repayments that both people confirm, and plays the original clips back if they disagree.

## Try it live

**https://zubaan-app.vercel.app**

- Rahul's phone: https://zubaan-app.vercel.app/u/rahul
- Sunil's phone: https://zubaan-app.vercel.app/u/sunil
- Two-phone demo view: https://zubaan-app.vercel.app/demo

Open Rahul and Sunil on two phones (or two tabs), tap **Tap to start**, and hold the button to talk. The live site runs in offline mode (browser speech, no API keys) on Vercel, with data kept in Vercel Blob. It's a shared demo: everyone who opens it sees the same sample users.

The demo controls (reset, fast-forward, mock mode) are locked on the live site. Open `/demo?key=<ADMIN_KEY>` once on your laptop to unlock them; the key is set as the `ADMIN_KEY` environment variable in Vercel.

## Run it

Needs Node 22 or later.

```powershell
npm install
npm start
```

Then open http://localhost:3000 for the home page, or http://localhost:3000/demo for the two-phone view. Tap **Start** on each phone once, so the page is allowed to play sound.

- `/demo` shows two phones side by side, plus demo controls, a script for each acceptance test, the deals table and the audit log.
- `/u/rahul`, `/u/sunil`, `/u/meena`, `/u/sunilv` open one phone each.
- `npm test` runs the acceptance scenarios end to end against a real server in offline mode (43 checks).
- `ZUBAAN_TEST_URL=https://zubaan-app.vercel.app ADMIN_KEY=... npm test` runs the same checks against the live site (this resets its data).

### With Docker

```powershell
docker compose up --build
```

Then open http://localhost:3000 (the home page). No API keys are needed: without them it runs in offline mode. To use Sarvam or Claude, put the keys in a `.env` file next to `docker-compose.yml`. Keys are passed in when the container starts and are never copied into the image. Deals, voice clips and the audit log are kept in the `zubaan-data` volume. `docker compose down -v` deletes them.

### Modes

Zubaan picks the best option it has for each piece, in this order: your own API key, then Vercel AI Gateway, then the free browser/rules fallback. It always works with nothing set up.

| Piece | With your own key | Vercel AI Gateway (no keys) | Fallback (nothing set up) |
|---|---|---|---|
| Speech-to-text | Sarvam AI (`SARVAM_API_KEY`) | ElevenLabs Scribe v2 | Browser speech recognition (Chrome/Edge), or type |
| Voice replies | Sarvam AI (`SARVAM_API_KEY`) | ElevenLabs v3 (Hindi, Bengali, Tamil, English) | Phone's built-in voice (reads the English subtitle if it has no voice for the language) |
| Understanding | Claude (`ANTHROPIC_API_KEY`) | Claude Opus 5.5 | Rule-based parser for Hinglish, Banglish, Devanagari, Bengali and Tamil |

**Turning on the better models later.** Either:
- **Vercel AI Gateway (no keys):** add a card in Vercel → AI Gateway (optionally set a monthly budget there). The deployed site checks every 10 minutes and switches over by itself; no redeploy. Without a card the gateway refuses requests and the app stays on the fallback.
- **Your own keys:** in Vercel → zubaan → Settings → Environment Variables, add `SARVAM_API_KEY` and/or `ANTHROPIC_API_KEY`, then redeploy. Locally, put them in `.env`.

Model choices can be changed with `ZUBAAN_STT_MODEL`, `ZUBAAN_TTS_MODEL`, `ZUBAAN_TTS_VOICE` and `ZUBAAN_LLM_MODEL`. If an AI service fails, the reason appears in the audit log on `/demo`.

Copy `.env.example` to `.env` and fill in `SARVAM_API_KEY` and/or `ANTHROPIC_API_KEY`. The **Mock mode** button in Demo controls (or `MOCK_PROVIDERS=true`) forces the offline modes, so the demo still works if the Wi-Fi or an API fails on stage. The Claude call has server-side refusal fallback turned on (`fallbacks: "default"`).

### On real phones

Phone browsers only allow the microphone over HTTPS. Expose the local server with a tunnel, for example:

```powershell
cloudflared tunnel --url http://localhost:3000
```

Then open `https://<tunnel>/u/rahul` on one phone and `https://<tunnel>/u/sunil` on the other.

## Demo script (also in the Demo controls panel)

1. Rahul: "Maine Sunil ko paanch hazaar udhaar diye, pandrah January tak lautayega." Zubaan asks which Sunil, because two contacts match. Rahul picks one, hears the read-back and says haan. Sunil hears it in Bengali, with a consent line the first time, and says হ্যাঁ. Both get receipts.
2. Sunil replies "Na, 4,000 chhilo, February end porjonto". The new terms are read back to Sunil, then sent to Rahul. Both confirm.
3. **Fast-forward to due date** sends Sunil a polite reminder in Bengali.
4. "Sunil ne do hazaar lautaye" is read back to Rahul and confirmed by Sunil. The balance becomes ₹2,000.
5. "Kya tay hua tha?" plays both people's original clips and the payment history. "Maine aisa nahi kaha tha" marks the deal DISPUTED.
6. **Noisy clip**, or **Play fan noise** and talk over it, gets "Thoda shor hai…". A second noisy clip falls back to buttons and typing.
7. "Dedh hazaar, Holi ke baad" is read back as ₹1,500 (डेढ़ हज़ार) on Tuesday, 23 March 2027.
8. Meena (Tamil, KAAM): ₹8,000 a month plus 2 paid leave days a month.

## How it is built

```
server.js          HTTP + Server-Sent Events, serialises every input, demo/admin endpoints
lib/flow.js        conversation state machine (read-back → counterparty → receipt → payments → disputes)
lib/nlu.js         rules: native script → romanized tokens, yes/no, intents, contact matching; merges Claude output
lib/numbers.js     Indian number words both ways (dedh, dhai, saade, sau, hazaar, lakh), ₹ formatting
lib/dates.js       relative and festival dates → absolute dates; weekdays are always computed in code
lib/i18n.js        every bot line in Hindi (Devanagari), Bengali, Tamil and English
lib/providers.js   one interface for speech-to-text, text-to-speech and the LLM (Sarvam / browser / Claude / rules)
lib/reminders.js   3 days before, on the due date, then at most one a week, at most 3 in total
public/            phone UI (hold-to-talk, 16 kHz WAV, silence trimming, noise metrics) and the /demo page
data/              db.json and audio clips (created on first run, gitignored)
```

Rules the code enforces:

- Nothing is acted on until it has been read back and confirmed: the person, the amount, the date and the yes/no.
- Messages to the other person are generated from the deal's fields in their own language. Zubaan never translates the initiator's transcript.
- "hmm", "dekhte hain", silence and noise never count as a yes.
- Clips are hashed from the raw uploaded bytes before any processing. **Verify** re-hashes the stored file.
- The `events` table is append-only. A correction is a new event.
- If the counterparty says no before they have ever agreed, their clips are deleted and only a `declined` event is kept.
- Reminders never mention interest, penalties, police or courts. Requests for any of these are refused.
- No real payments are made.

## Before a live demo

- **Festival dates** (`lib/dates.js` → `FESTIVALS`) are approximate for lunar festivals. Check Holi and Diwali for the demo year.
- **Sarvam model names** (`saarika:v2.5`, `bulbul:v2`, speaker `anushka`) can be changed in `.env` if Sarvam has renamed them.
- Browser speech recognition in Chrome sends audio to Google's servers. Use Sarvam mode if that matters for your audience.
- Not built: the optional Twilio WhatsApp adapter.
