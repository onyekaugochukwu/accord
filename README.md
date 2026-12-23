# Accord

Self-hosted team chat (Slack-style) with a knowledge-base AI assistant that **never posts an answer without a human admin approving it**.

Accord is built for a VPS or home server: SQLite is the only database, and chat attachments and knowledge-base PDFs are plain files beside it in the data directory. Audio and video are transcribed in the admin's browser and never uploaded.

---

## What is implemented

### Chat
- Public channels, private channels, direct messages, and group DMs
- Roles: Admin, Moderator (review AI drafts, open questions, and read the KB), Member
- Optional TOTP two-factor authentication with one-time recovery codes; admins can reset a member's 2FA
- Session management: list active sessions, revoke individual sessions, or sign out all other devices
- Join link for self-registration, CSV user import with optional group assignment, and emailed sign-in links
- Account deletion that removes the person's details and, if chosen, their messages
- Invite controls: expiry date and allowed email domains
- Groups for private-channel access; admins manage group membership and channel bindings
- Threads, reactions, mentions, typing indicators, presence, unread counts
- Installable PWA: manifest, service worker, app icons, and browser/in-app install prompts
- Global search across messages and approved answers, with jump-to-thread
- An approved-answer library visible to members (approved content only)
- In-app notification inbox for mentions, thread replies, review requests, announcements, answers, and negative answer feedback
- Per-user email and browser push notification preferences, plus a daily reviewer digest
- Question lifecycle: open, answered, resolved, with an unresolved-question queue in triage
- Anonymous questions in question channels (identity hidden from members and reviewers)
- Announcement channels with read acknowledgements, scheduled posts, and message pinning
- Generic Events calendar for office hours, sessions, deadlines, or team events (title, time, location, link)
- Answer feedback on published AI answers (helpful / not helpful) and a quality dashboard
- Announcement channels: admin-only posting, per-member acknowledgements, and notifications
- KB source versioning, re-indexing with the current embedding model, and stale-source warnings
- Admin audit log and JSON workspace export
- Scheduled SQLite backups with retention, admin backup download, and a CLI restore path
- Optional message retention (off = perpetual) and optional PII redaction before AI prompts
- Full workspace deletion with typed-name confirmation and database compaction; backups remain separate
- Editable composers with formatting, emoji, and an @-mention picker. Unsent text is kept in the browser until it is sent or the member signs out
- Edit/delete your own messages; admins can edit published AI responses. A hover/right-click menu exposes message actions
- Markdown rendering for messages and AI answers: headings, lists, quotes, links, inline code, and fenced code blocks with copy buttons
- File attachments stored on the server, readable by anyone who can read the channel, with per-file and per-user limits
- Responsive Slack-like UI (workspace rail, channel sidebar, thread panel)
- Multiple workspaces per account with a workspace switcher, post-login workspace picker, and account-safe session switching
- Channel options: star/reorder, public/private conversion, admin-controlled invitations, leave/join, and soft deletion
- Appearance settings with per-device light/dark/system themes and a workspace-wide default theme
- Slack-style broadcast mentions (@channel, @here, @all/@everyone) with admin-only defaults, workspace-configurable permissions, and composer warnings
- Pinned-message bar at the top of channels, plus AI thread summaries with the configured chat provider
- Localization with English, Spanish, French, and Arabic dictionaries, per-user and per-workspace locale preferences, RTL layout, and English fallback
- First-run setup, a short welcome for new members, invite-code registration, admin-created accounts, profile/password management

### Study (Pacer)
- Students say how long they have, and get the next lessons that fit: 5, 10, 20 or 40 minutes
- A quiet reading screen with one idea at a time, tables, formulas, pictures and video clips. The place is saved after every screen
- **I'm lost** opens the question channel with the lesson already named
- Optional practice questions for each module. Any question can be skipped, and scores never affect progress
- Lessons arrive as **course packs** (zip files), never as source code: upload, check, preview, publish, undo. See [docs/course-packs.md](docs/course-packs.md)
- Progress survives when lessons are edited, renamed or moved, and the knowledge base always matches the live lessons

### Knowledge base
- Admin sources: pasted text, PDF, Zoom transcripts (`.vtt`), audio, video, and web URLs
- **PDF.js** extracts text with page numbers in the browser
- **Whisper (Transformers.js)** transcribes audio/video in a Web Worker with timestamps; the first run downloads ~40 MB of model weights
- Original PDFs are stored on the server, so citations open the PDF at the cited page; audio and video are never uploaded
- Hybrid retrieval: SQLite FTS5 keyword search + vector cosine similarity, fused with reciprocal-rank fusion
- Tags and per-channel KB scopes (`cohort-1`, `general`, …) prevent answers from leaking across cohorts
- Retrieval preview with scores, page numbers, and timestamps
- Approved answers can be indexed as new sources; rejected drafts can save the admin's own answer to the KB

### Approval-gated AI Q&A
- Admins designate a channel as an AI question channel at creation or in channel settings
- Every question posted by a member triggers a draft. **Guardrails → Draft an answer to every question** can limit this to questions that tag an admin; posts by admins and moderators always need a tag
- Drafts are visible **only to admins and moderators** (private API and socket room); the asker sees ephemeral status notices
- Claim/lock workflow: the first admin to claim a draft gets an editable copy; other admins see “Sam is reviewing…” and cannot publish. Claims expire after a configurable timeout
- Approve as-is, edit then approve, or reject and write your own answer
- **No auto-accept:** the API requires a claim owned by the approving admin; nothing is posted automatically
- Attribution is configurable: post as the admin (“via Accord AI”) or as Accord AI (“Approved by Sam”)
- Citations: document title, page, lecture timestamp, and URL are shown to the reviewing admin and carried into the published answer; reused answers link back to the original thread
- Similarity reuse: questions matching a recently approved answer (configurable threshold, default 0.92 / 7 days) reuse that answer without an LLM call — still subject to admin approval
- Token/character caps, per-user rate limits, a daily workspace token budget with auto-pause, and soft queueing (the over-quota question still posts for human review)

### AI providers
- Chat: OpenAI, Anthropic (native Messages API), DeepSeek, OpenRouter, Groq, Together, Mistral, Ollama, LM Studio, vLLM/llama.cpp, any OpenAI-compatible endpoint, and a Mock provider for testing
- Embeddings: separate OpenAI-compatible configuration (OpenAI, Ollama `nomic-embed-text`, custom)
- Web search: Tavily, Brave Search API, or self-hosted SearXNG, with domain allowlisting
- “Test connection & fetch models” on every provider
- API keys encrypted at rest with AES-256-GCM (`ACCORD_SECRET`), never returned to clients

---

### Huddles

Any channel or DM can start a **huddle**: live audio, with optional camera and screen sharing, for up to 4 people (`HUDDLE_MAX_PEOPLE`, at most 8). Tap the headphones in the channel header. People see a green "Join" button while it runs, a headphones mark in the sidebar, and a note in the chat when it starts and ends. Huddles are not recorded.

Audio and video go directly between people's browsers. Accord only introduces them to each other. On many home and mobile networks that is enough, but strict networks (offices, some mobile carriers) block direct links. A **TURN relay** carries the media for them. It ships in `docker-compose.yml` as the optional `turn` service ([coturn](https://github.com/coturn/coturn)):

1. In `.env`, set:
   ```
   TURN_SECRET=<a long random string, e.g. from: openssl rand -hex 32>
   TURN_EXTERNAL_IP=<the server's public IPv4 address>
   TURN_URLS=turn:<your domain or IP>:3478?transport=udp,turn:<your domain or IP>:3478?transport=tcp
   STUN_URLS=stun:<your domain or IP>:3478
   ```
2. Open the ports in the firewall: `3478/udp`, `3478/tcp` and `49160-49200/udp` (for ufw: `sudo ufw allow 3478 && sudo ufw allow 49160:49200/udp`).
3. Start it with Accord: `docker compose --profile huddles up -d`.

To check the relay works, set `HUDDLE_RELAY_ONLY=1` for a while: every huddle then goes through it, and fails if the relay can't be reached.

Accord gives each person a login for the relay that lasts 12 hours, made from `TURN_SECRET`, so the secret never reaches a browser. The relay refuses to forward into private network ranges. It uses about 1 Mbit/s per relayed person with cameras off, and up to 3 Mbit/s with cameras on.

Everyone connects to everyone (a "mesh"), which suits 2 to 4 people. The server side keeps the transport behind a few socket events (`huddle:join`, `huddle:signal`, `huddle:media`, `huddle:leave`), so a media server (SFU) can replace the mesh later without changing the app.

### PairPal: coding together

Any channel or DM can open **PairPal**, a shared code editor for Python, R or SQL, for up to 6 people (`PAIR_MAX_PEOPLE`, at most 20). Tap the `<>` button in the channel header. Everyone types in the same editor and sees everyone else's cursor with their name. Anyone can press **Run** (or Ctrl+Enter), and everyone sees the output: printed text, tables, plots, errors with the plain-English hints, and questions from `input()` or `readline()`, which anyone can answer.

The code runs in the browser of the person who started the session (the **host**), not on the server. The host's browser opens [pycode](https://github.com/onyekaugochukwu/pycode) (Python), [arr](https://github.com/onyekaugochukwu/arr) (R) or [dbify](https://github.com/onyekaugochukwu/dbify) (SQL, on SQLite, DuckDB or PostgreSQL with the Naija Mart sample tables) in a hidden frame. So the same packages, engines and hints are available as in those apps. The host can pass the role to someone else; if the host leaves, it moves to whoever has been there longest. The host can also add a data file (a CSV, say) for the code to read; in SQL it becomes a table. **Share screen** starts or joins the channel's huddle and shares the screen there. **Post** puts the code in the chat as a code block. The chat notes when a session starts and ends. The code is kept for 6 hours afterwards, so starting again picks it up.

Settings:
- `PAIR_PYTHON_URL`, `PAIR_R_URL` and `PAIR_SQL_URL` are where the runners are loaded from. They default to the public GitHub Pages copies of pycode, arr and dbify. Point them at your own copies to host them yourself, or set one to empty to turn that language off. Accord adds their addresses to its content security policy.
- Monaco, the editor, is about 1 MB to download (compressed). It loads only when someone opens PairPal, then stays cached.

In the embedded frame, pycode and arr can't stop running code cleanly (browsers keep "cross-origin isolation" from frames inside other sites), so **Stop** restarts the language instead and the variables are lost. R's `readline()` doesn't work in the frame; Python's `input()` does in Chrome and Edge.

## Quick start

### Docker (recommended for a VPS/home server)

```bash
git clone <your-repo> accord && cd accord
echo "ACCORD_SECRET=$(openssl rand -base64 48)" > .env
docker compose up -d --build
```

Open `http://localhost:3000`, create the workspace, then configure providers in **Profile & settings → AI providers**.

### Backups, restore, retention, and deletion

- **Backups** are enabled by default under **Guardrails → Automated backups** (24-hour interval, 7 retained). Admins can also create/download/delete backups from **Settings → Workspace → Backups**. Files live in `data/backups/` and contain password hashes and encrypted provider/SMTP material, so protect the data directory.
- **Restore** requires stopping the server first:
  ```bash
  npm run restore -- data/backups/<backup>.db --yes
  # Docker:
  docker compose stop accord
  docker compose run --rm --entrypoint node accord server/scripts/restore-backup.mjs /app/data/backups/<backup>.db --yes
  docker compose start accord
  ```
  The script verifies SQLite integrity and that the file looks like an Accord backup before replacing the live database.
- **Stored files are not in these backups**, and these backups stay on the same server. Set up off-site backups (below) to cover both.
- **Retention** defaults to forever (`0`). Setting a day limit soft-deletes older messages and deletes their attachments during a daily cleanup; it does not delete knowledge-base documents or backups.
- **PII redaction** is off by default. When enabled, emails, phone numbers, ID-like strings, and long numeric strings are masked in the question and retrieved context before they are sent to the AI/web-search provider. Citations shown to admins remain original.
- **Delete workspace** permanently removes the workspace, users, channels, messages, KB text/embeddings, groups, drafts, provider settings, sessions, and audit entries, then vacuums the database. Existing backups are not removed automatically; delete them separately if you need a full erase. Backups also cannot erase copies held by AI/search providers, reverse-proxy logs, or client devices.

### Off-site backups (Google Drive or OneDrive)

Every night at `OFFSITE_HOUR_UTC` (default 2), Accord copies the database, all stored files, `secret.key`, and `vapid.json` to your cloud storage with [rclone](https://rclone.org). Contents and file names are encrypted on the server first, so the storage provider cannot read them. Only new and changed files are uploaded. Anything deleted or replaced is kept for `OFFSITE_HISTORY_DAYS` (default 30), so content deleted in Accord can be recovered for that long.

If a backup fails, it is retried about every hour, the reason appears under **Settings → Workspace → Off-site backup**, and admins get an in-app notification at most once a day.

**1. Connect the storage** as a remote named `school`:

```bash
docker compose run --rm -it --entrypoint rclone accord config
```

- **Google Drive, shared drive (recommended for Google Workspace):** create a service account in Google Cloud with the Drive API enabled, download its JSON key, and add its email address to the shared drive as a Content manager. Copy the key into the data volume: `docker compose run --rm -T --entrypoint sh accord -c 'umask 077; mkdir -p data/rclone; cat > data/rclone/google.json' < key.json`. In `rclone config` choose Google Drive, the `drive` scope, `/app/data/rclone/google.json` as the service account file, and then the shared drive. The account only sees drives shared with it.
- **Google Drive, normal login:** choose the `drive.file` scope, which limits rclone to files it created. If you use your own Google client ID, publish the app: logins from an app in “Testing” expire after a week.
- **OneDrive or SharePoint:** choose Microsoft OneDrive and sign in. A school tenant may require an IT admin to approve rclone. The login expires only after 90 days without use.

The server has no browser, so answer **No** to “Use web browser to automatically authenticate” and run the command it prints on a computer that has rclone and a browser.

**2. Turn it on** in `.env`, then run `docker compose up -d`:

```bash
OFFSITE_REMOTE=school:AccordBackup
OFFSITE_KEY=<output of: openssl rand -base64 32>
```

**3. Keep `OFFSITE_KEY`, and `ACCORD_SECRET` if you set it, somewhere other than this server**, such as a password manager. Without `OFFSITE_KEY` the backups cannot be opened by anyone. Do not change it later: older backups need the old key.

**4. Press “Back up off-site now”** in Settings and check that it finishes. The first upload can take hours.

**Restoring**, on the same or a new server with step 1 and the same `.env` values in place:

```bash
docker compose stop accord
docker compose run --rm --entrypoint node accord server/dist/offsite-restore.js              # list backups
docker compose run --rm --entrypoint node accord server/dist/offsite-restore.js --yes        # restore the latest
docker compose run --rm --entrypoint node accord server/dist/offsite-restore.js --at <name> --yes
docker compose up -d
```

The restore checks the database, downloads the files it needs, and only then replaces anything. The previous database is renamed, not deleted. On a new server, restore before creating any account. Without Docker, install rclone and use `npm run restore:offsite --` with the same options; the rclone configuration is read from `data/rclone/rclone.conf` unless `RCLONE_CONFIG` is set.

Deleting a workspace does not remove it from off-site history until the history expires. Google Drive history is then deleted permanently; OneDrive moves it to its recycle bin.

### Email and browser notifications

In-app notifications are always recorded. External delivery is opt-in under **Profile → Notifications**:

- **Email** for mentions, replies, review requests, answers, and announcements. Requires workspace SMTP. Emails contain a link back to the channel/thread using `APP_ORIGIN`.
- **Browser push** via the PWA service worker. The server generates VAPID keys on first use and stores them in `data/vapid.json`; subscriptions are stored per user/device. Push requires HTTPS (or localhost) and browser permission. Stale subscriptions are removed automatically.
- **Daily review digest** for admins/moderators: pending drafts and open questions, sent at most once per 24 hours. A “Send digest now” action is available in Profile.

`APP_ORIGIN` should be set in production so email/push links point at the public URL. Notification preferences default to off, so new members are asked to turn on email and push when they first sign in. In-app delivery is unaffected. Back up `data/vapid.json` alongside the database, or existing push subscriptions will stop working after a key change.

### Installing as an app (PWA)

The web client ships a manifest, 192/512/maskable icons, and a service worker. On HTTPS (or localhost) Chrome/Edge show the install icon in the address bar; the user menu also shows **Install app** when the browser exposes an install prompt. Installed Accord launches in its own standalone window. The app shell is cached for offline start; chat, AI, and knowledge-base actions still require a network connection. iOS uses Safari's “Add to Home Screen”; service workers and install prompts require a secure context.

### Local development

Requires **Node.js 22.5+** (the server uses the built-in `node:sqlite`).

```bash
npm install
cp .env.example .env          # optional for development
npm run dev                   # API on :3000, Vite on :5173
```

Open `http://localhost:5173`. The Vite dev server proxies `/api` and `/socket.io`.

### Production without Docker

```bash
npm ci
npm run build
NODE_ENV=production DATA_DIR=./data ACCORD_SECRET=... npm start
```

The server serves `web/dist` and the API on `PORT` (default 3000).

> Put Accord behind HTTPS (Caddy, nginx, Traefik…). Browser media APIs, push, and installation need a secure context. With nginx, set `client_max_body_size` to at least `MAX_UPLOAD_MB`.

#### Caddy example

```
accord.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

WebSockets are proxied automatically. If the public origin differs from the forwarded host, set `APP_ORIGIN=https://accord.example.com`.

---

## First-run and accounts

1. The first visit asks for workspace name, your name, email, and password. That account becomes the workspace admin.
2. Default channels: `#general`, `#questions` (AI question channel), `#random`.
3. Admins can:
   - create accounts in **Settings → Members**
   - share the join link from **Settings → Workspace** for self-registration
   - create a new join link (the old one stops working), change roles, disable accounts, reset passwords (reset forces sign-out)
4. The built-in `Accord AI` bot account is hidden from member lists and cannot sign in.

### Password recovery

Accord uses real self-hosted authentication: scrypt password hashes, HttpOnly session cookies, invite-only registration, admin-created accounts, and session invalidation on password changes.

Forgotten-password recovery is email-based and configured per workspace:

1. An admin opens **Settings → Email recovery** and enters SMTP host/port, optional credentials, From name/email, and enables password-reset emails.
2. **Send test email** verifies the settings.
3. The sign-in page then shows **Forgot password?**. A request creates a single-use, hashed reset token (60-minute expiry) and emails a link to `https://your-app/reset-password?token=…`.
4. Submitting a new password marks the token used, invalidates all of that user's sessions, and deletes other outstanding reset links.

The response to a reset request is always generic, so it does not reveal whether an email exists. Requests are rate-limited. SMTP credentials are encrypted with AES-256-GCM via `ACCORD_SECRET` and never returned to clients. Set `APP_ORIGIN` when Accord is behind a reverse proxy so reset links use the correct public URL. If SMTP is not configured, password reset is unavailable and admins can still reset member passwords from **Settings → Members**.

### Identity and onboarding

- Admins can import up to 500 users from CSV (`name,email,role,groups`). Each account gets a generated temporary password; the admin can download the credentials once. Groups are matched by name, and unknown group names are reported.
- A password chosen by an admin (new account, import, or reset) is temporary: its owner must replace it before anything else opens.
- With email configured, admins can send each person a link to choose their own password. It works for 7 days and can be sent again from **Members**. Set `APP_ORIGIN` so the link uses the public address.
- Deleting an account cannot be undone. It removes the name, email, sign-in, groups, and notifications. Messages stay under “Deleted member” unless the admin also deletes them. Approved answers stay in the library, and existing backups keep the account until they expire.
- Single sign-on refuses an email the provider marks as unverified, and asks for the Accord 2FA code when the member has 2FA on.
- Members see other people's name, photo, and role. Only admins see email addresses and 2FA status.

### Private channels

A private channel opens only for admins, people invited to it, and members of its groups. Admins can see who has access and remove people under the channel's options. Making a public channel private removes everyone except admins and its groups.

**Upgrading from a version without the “Who has access” list:** older versions gave new accounts access to existing private channels and did not record who was really invited. The upgrade therefore keeps access only for admins and groups. Invite everyone else again.

### Invitations and 2FA

- Invite codes can be given an expiry timestamp and an email-domain allowlist under **Guardrails**. Self-registration rejects expired invites and non-matching domains.
- Members can enable TOTP 2FA from **Profile & settings → Profile** using any authenticator app. Ten single-use recovery codes are shown once. Sign-in becomes password + 6-digit code (or recovery code). Admins can reset a member's 2FA from **Members**.
- Profile settings list active sessions with device/User-Agent, IP, creation/last-active time, and allow revoking individual sessions or all other sessions. A password reset or admin reset invalidates sessions; a 2FA change does not silently remove other sessions unless revoked.

---

## Configuring AI

Open **Settings → AI providers**. Chat, embeddings, and web search are configured independently.

### Drafting model
Pick a preset and fill in the model ID / API key. OpenAI-compatible base URLs must include `/v1` (presets already do). For self-hosted servers:

| Provider | Base URL when Accord runs in Docker |
|---|---|
| Ollama | `http://host.docker.internal:11434/v1` |
| LM Studio | `http://host.docker.internal:1234/v1` |
| vLLM / llama.cpp | `http://<host>:8000/v1` |

On Linux, add `extra_hosts: ["host.docker.internal:host-gateway"]` to the compose service if needed.

### Embeddings
Embeddings let search find passages that say the same thing in different words ("combine weights" finds "weighted mean"). Search always combines them with keyword search. Each workspace chooses in **Settings → AI providers → Embedding model**:

| Choice | What it means |
|---|---|
| **Built-in** (default in Docker) | bge-small-en-v1.5, English, runs on this server's CPU. Free, no key, and no course text leaves the server. Downloaded once on first use (about 35 MB, into `data/models`). Uses about 200 MB of memory and adds about 48 MB to the image. |
| **OpenAI** or another embeddings API | For example `text-embedding-3-small`. Embedding a whole course costs about a cent. Course text is sent to the provider. |
| **Off** | Keyword search only. |

When you choose or change the model, Accord embeds everything the new model hasn't seen in the background, a batch at a time. The card shows progress, and keyword search keeps working meanwhile. With the built-in model, uploads don't wait for embedding: new material is embedded in the background a few seconds later. If embedding fails (for example, the model can't be downloaded), it pauses, shows why on the card, and retries every 10 minutes.

Run **Settings → Evals → Check all** before and after changing the embedding model to see the difference on your own questions.

Settings for the server (`.env`):
- `ACCORD_DEFAULT_EMBEDDINGS`: `builtin` (set in the Docker image) or `off`. This is used until an admin chooses.
- `ACCORD_EMBED_MODEL_DIR`: a folder that already holds `model_quantized.onnx` and `tokenizer.json`, for servers without internet access.
- `ACCORD_EMBED_MODEL_URL`: where to download those two files (default: `Xenova/bge-small-en-v1.5` on Hugging Face).
- `ACCORD_EMBED_THREADS`: CPU threads for the built-in model (default 2, at most 4).

### Web search (optional)
Enable Tavily, Brave, or SearXNG; results are added as cited context. Use the domain allowlist to prioritize trusted documentation. The connection test runs a real query.

Each AI question channel (**Channel settings → Web search for AI answers**) and the AI tutor (**Settings → AI tutor**) have their own rules:
- **Workspace default** follows the search service's on/off switch; **Off** keeps answers to the course material; **On** searches even when the workspace default is off. The tutor is off unless you turn it on.
- **Only these websites** narrows the workspace's allowed sites for that channel or the tutor. It can't add sites the workspace doesn't allow.
- **Most web searches per day**: for a channel, all its answers together; for the tutor, each student. Past the cap, answers use the course material only until the 24 hours are up. 0 means no cap.

### Checking the AI's sources (retrieval test set)
**Settings → Evals** holds a test set: questions students ask, each with the course document (and pages, or the lesson in a published course pack) its answer should come from. **Check all** runs the same search real answers use, with no AI model (so it's quick and free), and reports:
- how often the expected source is among the 8 passages the AI reads, how often it comes from the right pages or lesson, and how often it ranks first, overall and per topic;
- which questions missed, and what came up instead.

Search also turns common statistics notation into the words course material uses, so `0!`, `P(A|B)`, `P(Z < 1.25)`, `x̄` and `H0` can be found even though keyword search ignores symbols.

Each full check is kept, so you can compare before and after adding or replacing course files, tagging documents, or changing the embedding model. **Ask the AI** on one question writes a full answer and checks it for expected words. Test sets import and export as JSON (`accord-retrieval-tests@1`). To collect real questions, admins can use **Add to AI test set** on any student message in the chat, then choose where its answer should come from.

A document is matched by title: a phrase matches whole words of the title (`hypothesis testing` matches `9. Hypothesis-testing.pdf`), and `=word` must be the whole title apart from a leading number. A passage phrase (`"passage": "What a p-value says"`) matches passages that contain it, such as one lesson of a published course pack.

### Testing without keys
Choose **Mock (testing only)** for chat and embeddings. Mock chat returns a canned draft and mock embeddings use deterministic token hashing. This exercises the entire workflow; it is not a real model.

### How keys are stored
Keys are encrypted with AES-256-GCM using `ACCORD_SECRET` (or a generated `data/secret.key` if unset). The API returns only `hasKey`. Back up the secret: losing it makes stored provider keys undecryptable (they can simply be re-entered).

---

## The question workflow

1. An admin makes a channel an AI question channel (checkbox during creation, or the gear icon in the channel header).
2. Optionally bind KB tags to it (e.g. `cohort-1`). Empty scopes search all workspace documents.
3. A member posts a question in that channel and does not need to tag anyone: `When is the module 2 deadline?`
4. Accord checks:
   - Is the AI paused?
   - Is the question under `maxQuestionChars` (default 1,500)?
   - Is the user under the trigger quota (default 5 per 15 minutes; change it or make it unlimited in **Settings → AI rules**)?
   - Is the workspace daily token budget exhausted?
5. If any check fails, the message **still posts**, the AI is skipped, and the asker gets an ephemeral notice explaining why.
6. Otherwise Accord retrieves scoped KB chunks (hybrid) and optional web results, drafts an answer with inline citations, and emits the draft **only to reviewers** (admins and moderators who can read the channel). The asker sees “AI drafting…”, then “ready for review”.
7. An admin claims the draft in the thread or in **AI triage**. The claim is exclusive (with a timeout); others see the reviewer's name.
8. The reviewer can:
   - **Approve & post** the draft as-is or after editing
   - optionally add the final answer to the KB
   - **Reject & answer myself**, posting their own words and optionally adding that answer to the KB
   - release the claim
9. The answer is posted as a thread reply. Attribution follows **Settings → Guardrails**:
   - `Post as the approving admin, tagged “via Accord AI”` (default)
   - `Post as Accord AI, tagged “Approved by <admin>”`

While a member types in a question channel, approved answers to similar questions are suggested above the message box. This compares words, so it is instant and uses no AI tokens. It only offers answers from channels the member can read and, in a channel with KB tags, answers with a matching tag.

While a question waits for staff, matching passages from the knowledge base appear under it right away, marked **Not yet reviewed**. The asker sees them in the channel; anyone who can read the channel sees them in the thread. They are found by keywords, not AI, so they also appear when the AI is paused or over its limits, but a question worded very differently from the material may find none. They follow the channel's KB tags. Saved answers are left out, since they can come from private channels. Tag a source `staff-only` (an answer key, for example) to use it for drafts without showing it to members, or turn passages off under **Settings → AI rules**.

Open questions show members how far they have come: preparing an answer, waiting for staff to check, or waiting for staff to answer. The draft itself stays hidden.

Reviewers are reminded about questions that stay open longer than **Guardrails → Remind staff about waiting questions** (default 4 hours, 0 turns it off). Reminders repeat daily for up to two weeks and follow each reviewer's email and push choices for drafts.

**Settings → Quality** lists questions the AI could not answer well: rejected drafts, answers that used no class material or were marked not helpful, and AI errors. Admins get an in-app notification once a week when there are any.

If drafting fails, reviewers are notified (at most once an hour) and the question waits under **AI triage → Failed** until it is answered or resolved.

Everyone has a username that nobody else in the workspace can have, so `@sam` always reaches exactly one person. It is made from the name (`sam`, then `sam.okafor`) unless the person picks one when joining, and can be changed in **Profile**, or by an admin in **Members**. Two people may share a full name; their usernames tell them apart. `@Sam Okafor` also works while only one person has that name. On upgrade, existing accounts get usernames automatically, admins first.

Drafts, claims, and provider details are limited to reviewers on the server. The thread's draft card and the triage queue are never shown to members.

### Workspace lifecycle and retention

Workspaces do **not** expire and there is no automatic 90-day message retention. Messages, channels, accounts, settings, and knowledge-base content are retained indefinitely by default.

Admins can disable a workspace from **Settings → Workspace**:

- Members immediately lose API access and live sessions are disconnected.
- The sign-in page shows that the workspace is disabled.
- All content and accounts are retained; nothing is deleted.
- Any admin can sign in and re-enable it from the disabled-workspace screen.

**Delete workspace** erases everything on the server; see [Backups, restore, retention, and deletion](#backups-restore-retention-and-deletion) for what it cannot reach.

### Guardrails and defaults

| Setting | Default |
|---|---|
| Max question length (AI trigger) | 1,500 characters |
| AI triggers per user | 5 per 15 minutes |
| Daily workspace token budget | 200,000 chat tokens |
| Similarity reuse | on, ≥ 0.92, 7-day lookback |
| Claim timeout | 20 minutes |
| Attribution | admin (“via Accord AI”) |

The daily budget auto-pauses the assistant when reached and notifies admins. Embedding tokens are not counted toward the chat budget in this version.

---

## Knowledge-base ingestion

Open **Knowledge base** (admin only).

- **Text** — paste notes; server chunks and embeds.
- **PDF** — PDF.js extracts per-page text **in your browser**, preserving page citations.
- **Transcript** — a `.vtt` file, such as the “Audio transcript” Zoom saves with a cloud recording. Cue times become citation times. Speaker labels are removed unless the admin keeps them; names spoken aloud are not.
- **Recording link** — optional for transcripts and audio/video. Citations link to it, so everyone who can read the answer sees the link and any passcode in it; it is not sent to the AI provider. YouTube, Vimeo, and direct video-file links open at the cited time. Zoom has no documented way to do that, so its links open at the start with the time shown beside them.
- **Audio / video** — use this when there is no transcript. Decoded with Web Audio and transcribed by Whisper-tiny in a Web Worker. Timestamps become citations (`[S1] Lecture 04 @ 14:22`). The browser must be able to decode the audio track; if a video container fails, extract the audio first.
- **URL** — the server fetches readable HTML once, strips scripts/styles, and stores only the text. Localhost/private IP literals are blocked; this is an admin-only feature, but review URLs before ingesting.
- **Approved answers** — optionally saved by the approve/reject flow, tagged with the channel's scopes.

Limits: 600 chunks per source, 8,000 characters per chunk, 6 MB of text per source. Original PDFs are kept when they fit `MAX_UPLOAD_MB`; larger ones are indexed without the original. Audio and video are never uploaded.

Whisper downloads model weights from Hugging Face on first use and caches them in the browser. The ONNX Runtime loader and WASM are self-hosted from `/ort/` (copied out of `node_modules` by `web/scripts/copy-ort.mjs`), so only the model weights require Hugging Face access; after the first transcription the browser cache makes it offline-capable. Set a different model at build time with `VITE_WHISPER_MODEL=…` (must be a Transformers.js-compatible ASR model).

---

## Privacy and storage model

| Data | Where it lives |
|---|---|
| Messages, channels, users, drafts, settings | Server SQLite (`data/accord.db`) |
| KB extracted text, chunk metadata, embeddings | Server SQLite |
| Provider API keys | Server SQLite, AES-256-GCM encrypted |
| Chat attachments | Server disk (`data/files/`), not encrypted |
| PDFs for KB | Server disk (`data/files/`), not encrypted |
| Raw audio / video for KB | Admin's browser only; never uploaded |
| Whisper model weights | Browser cache |
| Sessions | Server SQLite (token hash only) + HttpOnly cookie |

Files are stored under random names in `data/files/` and served only after a permission check on every request:

- Pictures and clips in lessons open for every member once the lesson is published, and for staff before that.
- An attachment opens for anyone who can read its channel. Deleting the message deletes the file.
- A knowledge-base PDF opens for reviewers, and for members once a published answer they can read cites it. They can then read the whole PDF, not only the cited page.
- Images and PDFs open in the browser; every other type downloads.

| Variable | Default | Meaning |
|---|---|---|
| `MAX_UPLOAD_MB` | 50 | Largest single file |
| `USER_STORAGE_MB` | 1024 | Attachments per user; knowledge-base PDFs do not count |
| `MIN_FREE_DISK_MB` | 5120 | Uploads pause when free disk space would drop below this |

Back up `data/` (SQLite database plus `secret.key` if generated). Include `data/files/`, which holds attachments and PDFs. Off-site backups do all of this automatically.

---

## Security notes

- Server-enforced role checks on every admin/KB/triage endpoint; drafts are additionally scoped to the admin socket room.
- Role changes and disables are propagated to live sockets (a demoted admin immediately leaves the admin room; a disabled user is disconnected).
- Same-origin checks on mutating requests; HttpOnly, SameSite=Lax session cookies; scrypt password hashing; login throttling.
- API keys never leave the server after saving.
- AI output is still untrusted text: the client renders Markdown-like formatting with React nodes (no `dangerouslySetInnerHTML`) and only links to `http(s)` URLs. Lesson formulas are drawn by KaTeX, with commands that can load or link to anything turned off.
- URL ingestion is admin-only and blocks localhost/private IP literals, but cannot fully prevent DNS-based SSRF or redirects to private hosts. Keep the KB manager limited to trusted admins.
- Custom provider base URLs are admin-only and can reach internal services. Treat admin access as server-level trust.

---

## Project layout

```
accord/
├── server/                    Express + Socket.IO + SQLite (TypeScript)
│   ├── src/
│   │   ├── ai/                provider adapters, drafting pipeline, web search
│   │   ├── routes/            auth/meta, channels, messages, admin, KB
│   │   ├── study/             course packs, publishing, progress, and session planning
│   │   ├── services/          message hydration, mentions, channel lists
│   │   ├── db.ts              schema + settings
│   │   ├── search-engine.ts   FTS5 + vector hybrid retrieval
│   │   ├── files.ts           attachment and PDF storage, quotas, cleanup
│   │   ├── offsite.ts         nightly encrypted copy to Google Drive or OneDrive
│   │   ├── offsite-restore.ts command-line restore from the off-site copy
│   │   ├── search-thread.ts   runs knowledge-base search outside the main thread
│   │   ├── vector-index.ts    in-memory vectors for fast semantic search
│   │   ├── limits.ts          quotas and token budget
│   │   └── realtime.ts        socket auth, rooms, presence
│   └── test/                  node:test suites
├── web/                       React + Vite client
│   └── src/
│       ├── components/        shell, messages, composer, thread, drafts, modals
│       ├── lib/               API, socket, files, transcripts, PDF/Whisper extraction, formatting
│       └── workers/           Whisper Web Worker
├── Dockerfile / docker-compose.yml
└── .env.example
```

---

## Scripts

```bash
npm run dev        # server + Vite dev
npm run build      # typecheck + build web + compile server
npm start          # run built server
npm test           # server tests, including accounts, private channels, and single sign-on
npm run test:ui    # builds, then uses the app in Chrome (set CHROME_BIN if it is not found)
npm run typecheck  # both workspaces
npm run restore:offsite  # list or restore off-site backups
```

The production build self-hosts the ONNX Runtime loader and WASM for Whisper (~22 MB) under `/ort/`; only the Whisper model weights are fetched from Hugging Face on first use and then cached by the browser.

---

## Known limitations / deliberate choices

- **Multi-workspace accounts share credentials.** Memberships created for the same email/password can be switched without re-authenticating. Invite-based accounts with a different password are separate logins until the user changes the shared password.
- **Attachments sent before server storage was added** exist only in the sender's browser. The sender can still open them there; nobody else can.
- **Dedupe reuse still requires approval**, interpreting “never auto-accepted” strictly. The LLM call is skipped; the admin can approve instantly.
- **Rate limits are per user across the workspace**, not per question channel.
- No huddles or native mobile apps yet.
- If the embedding provider changes dimensions, previously embedded chunks are not vector-searchable until re-ingested; keyword search continues to work.
- The Mock provider is for demos/tests only.
- Knowledge-base vectors are held in memory: about 1.5 MB per 1,000 passages with the built-in model (384 dimensions), or 6 MB with 1,536-dimension models such as OpenAI's.
- Password-recovery email requires a working SMTP server; without it, admins can reset member passwords but users cannot self-recover.
- PWA offline support is limited to the app shell; it is not a full offline chat client.
- Roles/groups/private channels, CSV onboarding, invite restrictions, TOTP 2FA, session management, backups/restore, retention, PII redaction, full workspace deletion, anonymous questions, scheduled announcements, pins, the Events calendar, email/browser-push/digest notifications, SSO/OIDC, email verification, KB connectors/scheduled sync, AI eval/prompt-versioning/provider-failover, accessibility, multi-workspace, and localization are in. Localized copy covers sign-in, shell navigation, channels, composer, message actions, settings navigation, and common modals; some deep administrative copy still falls back to English.
- Moderators can review drafts, resolve questions, and read the knowledge base, but cannot change providers, workspace settings, members, or KB sources. Private-channel reviewers only receive drafts/questions for channels they can access.
- Files in a deleted channel become inaccessible but stay on disk and count toward their owners' storage, because deleted channels keep their messages.
- SQLite migrations are intentionally minimal (`CREATE TABLE IF NOT EXISTS` plus additive `ALTER TABLE`); take a backup before upgrading across schema changes.
