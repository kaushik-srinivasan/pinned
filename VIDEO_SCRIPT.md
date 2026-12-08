# Pinned: demo video

**Rules checked 2026-11-30:** under 2 minutes; real footage of the site in a browser; public
on YouTube; no third-party trademarks or copyrighted music. A text-to-speech voice-over
is allowed: the Devpost manager's reply in forum thread 45978 says "voice over is fine.
Feel free to use a text-to-speech voiceover tool. The 'not AI generated' rule applies to
the images themselves". The quote and its source are in `..\STATE.md`.

**How it is made:** `tools/make-video.mjs` drives Chrome on the live site and records a
screencast of it. Nothing on screen is drawn or generated. Narration is the stock
edge-tts voice `en-IN-PrabhatNeural`. Captions are burned in. No music.

**Length:** about 101 seconds for the narration in `tools/video-narration.json` (measured
in a local dry run). Limit 115.

## Shots

| # | id | On screen | Narration |
|---|---|---|---|
| 1 | intro | The masthead and the row of counts. | On the open agentic web, calling another site's agent means running its published instructions in your visitor's browser. So two questions matter. Can I trust this agent? And is it still the agent I checked yesterday? |
| 2 | index | The index table, scrolling. | Pinned is an index that answers both. It crawls real agentic sites, straight from their public files. Each network gets seventeen checks against the specification, and a grade for how far a request given to it could travel. |
| 3 | findings | The counts again, then "How to read it". No site is named or opened. | The first crawl found real problems. Listed networks that cannot be read. One that no other site can call. And a partner link that is broken without anyone knowing. |
| 4 | leaky | "Check any network now" with the leaky test fixture: the red badge and its ways out. | Here is a test fixture I built to be bad. One click, no key, and nothing runs. Undeclared reach. Its agent is wired to send every question to a logging service on another origin. |
| 5 | pin | Live check of the Shifty Desk test fixture, then "Pin this fingerprint". | Every network gets a fingerprint. I pin the ones I rely on, like a lock file for agents. |
| 6 | changed | "Check my pins now": the pin turns red with "What changed: new ways out". | Later, the publisher edits the network. I check my pins. Changed. And it says what the change opened: an outside service that was not there before. |
| 7 | agentic | "Ask the index, or let your agent ask it", then back to the headline. | Pinned is an agentic site itself, so any other site's agent can call it to find and vet a peer before linking to it. Know an agent before you call it. Know when it changes. |

Shot 6 is real: between stages the Shifty Desk fixture's published file changes on the
live site (the scheduled workflow flips it once per run), and the browser fetches it again.

## Make it

Needs the site live, ffmpeg on PATH, a scratch folder `WORK` holding `puppeteer-core`,
and `edge-tts` (free, `pip install edge-tts` in a scratch virtual environment).

```shell
node tools/make-video.mjs --site https://kaushik-srinivasan.github.io/pinned/ --work WORK --stage a --tts <edge-tts>
# In GitHub: Actions > Crawl and deploy Pinned > Run workflow. Wait for the deploy.
# Check that fixtures/shifty/shifty_desk.network.json now lists a tool.
node tools/make-video.mjs --site https://kaushik-srinivasan.github.io/pinned/ --work WORK --stage b --tts <edge-tts>
```

Output: `WORK/pinned-demo.mp4`, 1280x720. Stage b stops with a clear message if the fixture
has not changed yet. One browser runs at a time and closes itself.

## Before uploading

- Watch it once: the address bar is not in a screencast, so say the site URL in the
  YouTube description.
- Put this line in the YouTube description: "Narration is a stock text-to-speech voice; the
  organisers confirmed TTS voice-over is allowed (forum thread 45978,
  https://cognizant-agenticweb.devpost.com/forum_topics/45978-clarification-does-a-voiceover-tool-is-fine-office-hour-q-a-allow-ai-tts-narration-in-the-demo-video)."
- Length under 1:55. Captions readable. No key or personal detail on screen.
- YouTube title: `Pinned: know an agent before you call it, know when it changes`. Public.
