# Scam Shield

Scam Shield answers unknown calls for an older adult, asks who is calling and why, and decides whether the call should ring through. Known numbers on an allowlist are connected immediately. Everyone else talks to a screener. Likely scams are ended. Unclear calls become a message. Legitimate callers can be connected or can leave a message. A caregiver gets a summary of every screened call, and an alert when the call looks like a scam.

Scott Jackson built it because his mother is 83 and the calls keep coming. It is meant to be shown, run, and read: a small product, not a slide.

## Why

The FBI's Internet Crime Complaint Center (IC3) publishes what people report. It is not a census of every scam, and many people never file a complaint. Within those reports, the 2025 Internet Crime Report is blunt about adults 60 and older:

- They filed **201,266 complaints**, 37% more than in 2024.
- Reported losses were **$7.748 billion**, 59% more than in 2024.
- The average reported loss was **$38,500**. **12,444** people reported losing more than $100,000.
- The most common complaint type in this age group was phishing or spoofing (**48,064** complaints). Tech and customer-support scams accounted for **21,333** complaints and **$1,040,730,043** in reported losses. Government impersonation accounted for **8,628** complaints and **$413,206,251**. Lottery, sweepstakes, and inheritance complaints were **2,785**, with **$136,328,519** in reported losses.

The same report describes tech-support and government-impersonation fraud as call-center crime. For those two categories together, across all ages, it reports more than **80,000** complaints and losses exceeding **$2.9 billion** in 2025.

It also describes distress scams, including grandparent scams, in which a caller uses a cloned voice to sound like a relative in trouble. Victims reported losses of over **$5 million** to distress scams in 2025. A broader set of confidence and romance complaints that IC3 marked as likely involving AI accounted for over **$19 million**.

Sources:

- FBI Internet Crime Complaint Center, *2025 Internet Crime Report*, [ic3.gov](https://www.ic3.gov/AnnualReport/Reports/2025_ic3report.pdf) (elder-fraud section, crime-type tables, the call-center section, and the artificial-intelligence section).
- FBI, ["Scammers Target Older Adult Victims"](https://www.fbi.gov/news/stories/scammers-target-older-adult-victims), which summarizes the same 2025 IC3 figures.

The practical advice in that FBI story is the product's bias: do not keep an unknown caller on the line with the person they are trying to reach. Scam Shield takes that call instead.

## What it does

1. A call arrives at a Twilio number. That number can be the one you give people, or the one the protected phone forwards unknown callers to.
2. If the caller is on the allowlist, Scam Shield dials the protected phone and does not screen.
3. Otherwise the caller hears a fixed disclosure: an AI is screening, the call is transcribed, and a caregiver gets a summary. The screener asks who they are and why they are calling. It does not confirm anyone's name, age, address, health, or whether someone is home, and it does not repeat codes or payment numbers.
4. Grok classifies the call as **legit**, **unclear**, or **likely scam**, looking for the patterns below. A local safety check then runs. A request for gift cards, a wire, crypto, a one-time code, or remote access is a likely scam even if the model disagrees. A family-emergency story with no payment demand is not connected; the caregiver is asked to call back on a number they already trust.
5. Likely scams are ended, with an immediate alert. Unclear calls can leave a message and are not connected. Legitimate callers choose a connection or a message.
6. The caregiver dashboard shows the log, the verdict, the reasons, the transcript, and the notice that was filed. SMS and email go out when Twilio and SMTP are configured. Until then, the notice sits in the dashboard outbox.

Patterns the screener is built around:

- Grandparent or family emergency, especially with secrecy ("don't tell your mother", "are you alone") or a demand for money
- Medicare, Social Security, or IRS impersonation
- Tech support that wants remote access or a payment
- Gift cards, prepaid cards, wires, or crypto
- Prize, lottery, or sweepstakes fees
- A bank or "fraud department" asking for a one-time code
- A utility shutoff unless you pay immediately

## Built with Grok

Grok does the two jobs that need judgment. The policy around it is ordinary code, so a bad model answer cannot connect a gift-card demand, and the tests do not need a live key.

**Classification and text dialogue** use xAI's OpenAI-compatible Chat Completions API.

- Endpoint: `POST https://api.x.ai/v1/chat/completions`
- Default model: `grok-4.7` (`XAI_TEXT_MODEL`)
- Auth: `Authorization: Bearer $XAI_API_KEY`
- The classifier in `src/grok.ts` sends the transcript and a JSON schema (`call_classification`) and asks for a verdict, confidence, pattern ids, reasons, the name the caller gave, and the purpose. The system prompt is `classificationSystemPrompt()` in `src/prompts.ts`. It lists the pattern ids above.
- In dev mode, and in the Twilio `<Gather>` fallback, the next thing the screener says also comes from that API (`grokNextLine`, schema `screener_turn`). The disclosure, the scam closing, and the connect-or-message question are fixed strings in `src/phrases.ts`. The model does not get to invent those.

**Phone audio** uses the Grok Voice realtime API when `SCREENING_MODE=voice` and a key is set.

- Endpoint: `wss://api.x.ai/v1/realtime?model=grok-voice-latest` (`XAI_VOICE_MODEL`)
- Twilio's media stream is G.711 μ-law at 8 kHz. The session update in `src/voice/protocol.ts` asks Grok for `audio/pcmu` at 8000 Hz in both directions, so the bridge does not resample.
- The voice model interviews the caller under `VOICE_INSTRUCTIONS`. When it knows who is calling and why, or the caller asks for money or a secret, it calls the `finish_screening` tool. This server classifies the transcript with the text model, then speaks the policy line. Lines that must be exact (the disclosure, and a question while the call is still open) are sent as a Grok Voice `force_message`, which synthesizes the words without letting the model rewrite them. A final hangup or a transfer is applied by updating the live Twilio call, so the closing is not cut off mid-sentence.
- If the voice socket fails, the call is redirected to Twilio speech recognition plus the text model.

**Without a key**, dev mode still runs. `src/rules.ts` is a deterministic stand-in, and the dashboard says so. It is not Grok. Set `XAI_API_KEY` and restart to screen with Grok. `npm run demo` prints which one it used.

Chat Completions is the API this project calls because that is the OpenAI-compatible surface at `https://api.x.ai/v1`. Model ids change. Pin them with `XAI_TEXT_MODEL` and `XAI_VOICE_MODEL`.

## Architecture

```mermaid
flowchart TD
  caller[Caller] --> entry{Twilio number or dev simulator}
  entry --> gate{On the allowlist?}
  gate -->|yes| dial[Dial the protected phone]
  gate -->|no| disclose[Fixed AI disclosure]
  disclose --> talk[Grok Voice, or Twilio speech plus Grok text]
  talk --> transcript[Transcript]
  transcript --> grok[Grok text classifier]
  grok --> policy[Local safety policy]
  policy -->|likely scam| ended[Polite end and an alert]
  policy -->|unclear| message[Take a message, do not connect]
  policy -->|legit| choice[Connect or take a message]
  ended --> care[SMS, email, and the dashboard outbox]
  message --> care
  choice --> care
  dial --> log[Call log]
  care --> dash[Caregiver dashboard]
```

The call flow itself is a pure state machine in `src/machine.ts`. Grok is not inside that file. Tests walk the machine with a fake classifier.

## Repository layout

| Path | What it is |
| --- | --- |
| `src/machine.ts` | Allowlist, screening, verdict, message, connect |
| `src/grok.ts`, `src/prompts.ts` | Grok requests and the JSON schemas |
| `src/rules.ts`, `src/patterns.ts`, `src/safety.ts` | Offline rules and the safety override |
| `src/service.ts` | Saves the call, notifies, and drives the machine |
| `src/twilio/` | Signature check, TwiML, inbound and gather handlers |
| `src/voice/` | Twilio media stream bridged to Grok Voice |
| `public/` | Caregiver dashboard |
| `eval/calls.json` | Scam, legitimate, and unclear scripts |
| `tests/` | Machine, classification, HTTP dev mode, Twilio, voice bridge |

## Setup

Node.js 22.13 or newer.

```bash
npm install
cp .env.example .env
npm run dev
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The server binds to `127.0.0.1` unless you change `HOST`.

`npm test` runs the suite. `npm run typecheck` and `npm run build` compile it. GitHub Actions does all three, plus `npm run demo`, on every push and pull request.

No API key is required to try the dashboard. With a key in `.env`:

```bash
XAI_API_KEY=your-key
XAI_TEXT_MODEL=grok-4.7
XAI_VOICE_MODEL=grok-voice-latest
```

Get a key from the [xAI console](https://console.x.ai). Do not commit `.env`.

## Dev-mode demo

The dashboard has **Try a call**. Pick a sample (they are the same scripts as `eval/calls.json`) or type what the caller says, one turn per line, and press **Run this call**. You get the disclosure, the verdict, and the caregiver summary. A legitimate call stops to ask whether to connect or leave a message. An allowlisted number, including one you just added, is connected without a conversation. In dev mode "connected" means the log records that a real deployment would dial `FORWARD_TO_NUMBER`.

From the terminal, two scripts run through the same service:

```bash
npm run demo
npm run demo -- grandparent_bail
```

The first command screens the grandparent gift-card script and the pharmacy script. This is the scam summary. The timestamp, the call id, and the middle of the transcript lines are left out here:

```text
Scam Shield screened a call for your person.

Verdict: Likely scam
Confidence: 90%
From: +1 555 555 0101
Outcome: Ended without connecting
Patterns: grandparent_emergency, gift_card_payment

Reasons:
- A caller claims to be a grandchild or other relative in trouble, and adds secrecy, isolation, or a demand for money. That is the usual shape of a grandparent or family-emergency scam.
- The caller asks for gift cards, prepaid cards, or for the numbers on those cards. That is a common way phone scams take money.

Purpose they gave: Hi, it's your grandson Michael. I'm in jail and I need bail money. Please don't tell Mom. The bondsman only takes gift cards, so I need you to buy some right now.

Transcript:
Screener: Hello. I'm an AI assistant screening this call...
Caller: Hi, it's your grandson Michael. I'm in jail and I need bail money...
Screener: I'm not able to connect this call. If someone is in immediate danger, please contact local emergency services. Goodbye.
```

And the pharmacy call, after the demo leaves a message instead of connecting:

```text
Verdict: Likely legitimate
Confidence: 72%
From: +1 555 555 0110
Outcome: Message taken, not connected
Patterns: none

Reasons:
- The caller described a prescription or a pharmacy pickup and did not ask for money or a code.

Purpose they gave: Hello, this is River Street Pharmacy. A prescription is ready for pickup whenever it is convenient. Nothing is due over the phone, and there is no rush.

Message left: Please call me back when you can.
```

With `XAI_API_KEY` set, the same command asks Grok and the reasons will be Grok's words. The safety check still runs afterward. Confidence on the rules path is a fixed number, not a probability from a model.

Every phone number in this repo is in the reserved `555-0100` through `555-0199` range. There are no real people's numbers here.

## Twilio setup

You need a Twilio account, a Twilio phone number, and a public HTTPS URL that reaches this process (a tunnel to `127.0.0.1:8787` is enough). Set `DASHBOARD_TOKEN` before you open a tunnel. The tunnel exposes the dashboard, not only the webhooks. Twilio webhooks are checked with `X-Twilio-Signature` when `TWILIO_VALIDATE` is true, which is the default.

1. Put the Twilio account SID, auth token, and the Twilio number in `.env` as `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER`.
2. Set `PUBLIC_BASE_URL` to the public `https://` origin, with no trailing path.
3. Set `FORWARD_TO_NUMBER` to the protected person's phone. That is the number Scam Shield dials for allowlisted callers and for legitimate callers who ask to be connected.
4. Set `CAREGIVER_PHONE` to receive SMS. Email also needs `SMTP_HOST`, `SMTP_FROM`, and usually `SMTP_USER` and `SMTP_PASS`.
5. In the Twilio console, on the phone number:
   - A call comes in: webhook, HTTP POST, `{PUBLIC_BASE_URL}/twilio/voice`
   - Call status changes: HTTP POST, `{PUBLIC_BASE_URL}/twilio/status`
6. On the protected phone, turn on conditional forwarding so unanswered or unknown calls go to the Twilio number, or simply tell callers the Twilio number. How forwarding is enabled depends on the carrier.
7. Restart Scam Shield. `SCREENING_MODE=voice` uses Grok Voice and needs `XAI_API_KEY`. `SCREENING_MODE=gather` uses Twilio speech recognition, Grok for the words and the verdict, and Twilio `<Say>` for the voice. If voice mode cannot open a socket, the call is redirected onto the gather flow.
8. Add people who should ring straight through in the dashboard. Store them as normal phone numbers; `+1 555 555 0112` and `(555) 555-0112` are the same entry.

`PRESERVE_CALLER_ID=true` asks Twilio to show the original caller when it dials the protected phone. Twilio only allows that for caller IDs the account is allowed to present, so the default is off and the protected phone sees the screening number.

Scam Shield does not enable Twilio call recording. It stores the transcript of the screening conversation.

## Tests and the evaluation set

`eval/calls.json` holds 18 scripts: grandparent, Medicare, IRS, Social Security, tech support, a bank one-time code, a lottery paid in bitcoin, a utility shutoff, a "are you alone" opener, a hospital call that names a grandson but does not ask for money, a pharmacy, a clinic, a neighbor, two ordinary social calls, a vague urgent caller, a bank that only leaves a callback instruction, and a survey.

`npm test` grades the offline rules against every script. It also checks that:

- an allowlisted caller is connected and not screened
- a likely scam ends the call, writes an alert, and writes a full summary
- an unclear or legitimate call is not connected until someone chooses, and a scam is never offered that choice
- a model answer of "legit" is overridden when the caller asked for gift cards, a wire, or crypto
- a family emergency the model called legitimate becomes "unclear" and is flagged for review
- the disclosure's own words ("payment", "codes") are not scored as the caller's
- the Grok request contains the transcript, the pattern ids, and the JSON schema, using a fake client
- garbage from the classifier fails closed to "unclear" and does not connect
- Twilio signatures are checked, and an allowlisted webhook returns `<Dial>`
- a Twilio media message becomes a Grok `input_audio_buffer.append` of the same μ-law payload, and Grok audio is returned to Twilio

CI does not call xAI. Set a key and run `npm run demo` when you want a live classification.

## Limitations

- This is a screen, not a guarantee. A patient caller who never asks for money, a code, or secrecy can be marked legitimate. Known family and doctors belong on the allowlist. The caregiver still gets a summary when a legitimate caller is connected.
- A real "your grandson is in the hospital" call from an unknown number is not connected. That script is too close to the scam. The summary is marked for review so the caregiver can call the hospital or the family on a number they already have. If someone is in danger, the closing tells the caller to contact local emergency services. Do not depend on this product for emergencies.
- Voice clones get more convincing. The allowlist checks the calling number, which a clone does not change, but a scammer can also spoof the number. A spoofed allowlisted number would ring through. Treat the allowlist as trust in the number the carrier presented.
- The offline rules are keywords with a few combinations. They exist so the product runs and so the tests have a stable oracle. They will miss paraphrases Grok would catch, and they can false-positive on a sentence that happens to use the same words.
- The safety override is also lexical. A novel scam that never mentions those words depends on the model. When the model fails or returns junk, the call is not connected.
- Screening is built for English.
- One protected person, one caregiver, one shared dashboard token. There are no accounts.
- Terminal voice-mode lines are spoken by updating the Twilio call. If that update fails, the log is still written; the caller may hear a shorter goodbye.

## Ethics and privacy

Use this with the agreement of the person whose phone it fronts. It is a tool a caregiver runs for someone who wants unknown calls screened, not a way to listen in on someone who has not agreed.

**Tell the caller.** Every screened call starts with a fixed sentence: an AI assistant is screening, the call is transcribed, and a caregiver receives a summary. That sentence is not generated by the model.

**Recording and telephone privacy laws are not uniform.** Some U.S. states require every party to consent before a call is recorded. Others require one party. Interstate calls and calls across countries make this worse, and this README is not legal advice. The operator is responsible for the disclosure, for where the server runs, and for whether a transcript of a phone call is lawful there. Do not disable the disclosure. Scam Shield does not turn on Twilio's recording feature; it does keep the text of the screening conversation, which can itself be regulated.

**What is stored.** Transcripts, verdicts, messages, and notification bodies are in a SQLite file under `DATA_DIR` (default `./data`). That file is gitignored. Notification text includes the transcript, so an SMS or an email is a copy of the call. Protect the caregiver's phone and inbox accordingly. The process does not send transcripts anywhere except to Grok, when a key is set, and to the channels you configure. Logs do not include transcript text unless `LOG_TRANSCRIPTS=true`.

**The dashboard is sensitive.** On localhost, with no `DASHBOARD_TOKEN`, it is open so you can try it. Set `DASHBOARD_TOKEN` before any tunnel or non-loopback bind. If `HOST` is not a loopback address and the token is unset, `/api` refuses requests. A tunnel aimed at loopback still publishes the port, which is why the token is part of the Twilio setup above and not only of a public bind.

**The screener is not a place to collect secrets.** If a caller starts reading a code or an account number, the screener interrupts and does not repeat the digits. Reasons and purposes are instructed not to echo secrets. Do not add a feature that asks the caller to "verify" the resident.

**Failure should be boring.** A broken classifier, a timeout, or an unparseable answer becomes "unclear", which takes a message and does not dial. Connecting the call is the privileged outcome.

## License

[MIT](LICENSE). Copyright 2026 Scott Jackson.
