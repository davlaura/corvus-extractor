# Corvus Extractor 1.0.1 — Architecture

How the extension is built: what it does, what it does not do, what it relies on and where its limits are. The download output is described in [FORMAT.md](FORMAT.md).

---

## 1. What it is

Corvus Extractor is a Chrome extension (Manifest V3) that copies a **Blackboard Learn** course and its **Class** recorded sessions into a local folder of Markdown files plus the original files.

```
Blackboard ─┐                          ┌─ Downloads/<course>/  (Markdown + files)
            ├─► Corvus Extractor ─────►┤
Class ──────┘                          └─ nothing else: no server, no database
```

- It uses the **session the user already has open** in the browser. If the user can see something, the extension can read it. It never asks for or stores passwords.
- **It sends no data to any server**, its own or third-party. Everything stays on the computer.
- Its only output is the files it saves to disk.

---

## 2. What it does and does not do

| Does | Does not |
|---|---|
| Downloads pages, files, links, syllabus, instructors with photo and announcements | Download assessments, forums, surveys, blogs, wikis or external tools (LTI) |
| Downloads Class recordings: screen-share video and transcript | Download standalone audio or the camera video |
| Detects weeks and units from their titles ("Week 3", "Unidad 2"…) | Create weeks when the course does not name them that way |
| Splits mixed recordings by who spoke the most | Split recordings from named zones |
| Downloads everything on every run and overwrites existing files | Skip what was already downloaded, because it cannot read the disk |
| Read-only: never modifies Blackboard or Class | Delete files in Blackboard, in Class or on the computer |
| Shows its interface in Spanish or English, following Chrome | Translate the course content |

---

## 3. Components

```
extension/
├─ manifest.json              permissions, scripts and translatable strings
├─ _locales/es|en/messages.json   interface strings and folder and file names
├─ popup/                     window that opens when the icon is clicked
│  ├─ popup.html · popup.css
│  └─ popup.js                decides what to show for the active tab
└─ src/
   ├─ lib.js                  shared helpers: i18n, slug, hash, YAML, HTML to Markdown, panel
   ├─ background.js           service worker; the only part that writes to disk (chrome.downloads)
   ├─ blackboard-course.js    downloads the content; injected into the course tab on Download
   ├─ class-hook.js           runs in Class (page context) and captures its identity headers
   └─ class-recordings.js     runs in Class (content script); lists, classifies and downloads recordings
```

### How the parts talk

```
popup.js ──injects──► blackboard-course.js ──messages──► background.js ──► chrome.downloads ──► disk
popup.js ──messages─► class-recordings.js ───messages──► background.js
class-hook.js ──window.postMessage──► class-recordings.js
```

| Message | From and to | Use |
|---|---|---|
| `CORVUS_JOB` | page → worker | Save a file, photo, link or text |
| `CORVUS_PROGRESS` | worker → page | Bytes received for the video being downloaded |
| `CORVUS_TIMELINE` | Class → worker | Read a recording's timeline (who spoke) |
| `CORVUS_CANCEL` | page → worker | Stop the current download |
| `CORVUS_RUN` | page → worker | Set or clear the "download in progress" flag |
| `CORVUS_HISTORY` | page → worker | Register the folder of the downloaded course |
| `CORVUS_SHOW` | page → worker | Open the course folder |
| `CORVUS_CLASS_INFO`, `_PLAN`, `_DOWNLOAD` | popup → Class | Class status, preview and download order |
| `CORVUS_PLAN_PROGRESS` | Class → popup | Progress of "Classifying recordings… N of M" |

---

## 4. Permissions

| Permission | What it is used for |
|---|---|
| `activeTab`, `scripting` | Inject the download script into the course tab when the user clicks the button |
| `downloads` | Save the files, track progress and open the folder with "Show in folder" |
| `storage` | Keep a few internal values (see the Internal data section) |
| `webRequest` | Detect the PDF loaded by a syllabus viewer |
| `host_permissions: https://*/*` | Work with any Blackboard domain and with the file and video servers. Narrowing it would break other institutions |
| Content scripts on `*.class.com` | Read Class recordings |

---

## 5. Content download

```
The user clicks the icon inside a course
→ popup: "Course detected" → Download
→ blackboard-course.js is injected into the tab
   1. Course data, term and modality    (Blackboard public API, with the user's session)
   2. Instructors and roles             (course roles → instructor, assistant or tutor)
   3. Content tree                      (week, unit, folder, page, file, link or skipped)
   4. Announcements                     (no drafts)
   5. HTML to Markdown                  (embedded files are set aside for download)
   6. Files, links and photos           (one by one, through the worker)
   7. .md files                         (with the real names of the files already saved)
   8. Final report in a panel, bottom right
```

**Endpoints used** (Blackboard Learn public REST API, `/learn/api/public/v1`): `courses/{id}`, `terms/{id}`, `courseRoles`, `courses/{id}/users?expand=user`, `courses/{id}/contents` with `/children`, `/attachments` and `/attachments/{id}/download`, and `courses/{id}/announcements`.

**Classification rules:**
- **Week or unit:** the title starts with "week", "wk" or "semana" followed by a number, or with "unit", "unidad", "unidade", "module" or "módulo" followed by a number. A week inside another week is not treated as a week.
- **Skipped:** assessments, assignments, forums, surveys, tests, LTI, blogs, journals and wikis. They are counted in the report.
- **Ultra documents:** their text comes in an attachment named "ultraDocumentBody"; the real title is the parent document's.
- **Web links:** the extension tries to download the target. If it is a file, it is kept. If it is a viewer that loads a PDF (like the syllabus), it is opened in a hidden tab for up to 15 seconds to capture the PDF. Otherwise, the link is listed in `links.md`.
- **Embedded images:** saved to `extras/`. Skipped with "Light download".

---

## 6. Recordings download

```
The user opens a zone's list of recordings in Class and clicks the icon
→ class-hook.js has already captured the Class API address and identity headers
→ the popup asks for the preview (CORVUS_CLASS_PLAN)
   1. List of available recordings      (recordings under 5 minutes are skipped)
   2. Week from the date                (week 1 = week of the earliest recording; stored per course)
   3. In the main zone, if there are assistants or tutors: who spoke the most?
      · reads each recording's timeline (30 s max; if it does not answer, it stays unclassified)
      · matches Class names with Blackboard names (at least 2 shared words)
→ popup: "N recordings found · X lectures · Y support sessions" → Download
→ for each recording: video.mp4, transcript and recording.md
→ final report with the steps to download another zone
```

- **Main zone and named zones:** in named zones, Class shows "Back / <zone>". Those recordings are already separated by Class, so they are not classified by speaker and get `kind: lecture`.
- **Class headers:** the Class API requires the same identity headers its own web app sends. `class-hook.js` takes them from Class's own requests; it never modifies anything or sends them elsewhere.
- **Timeline:** fetched by the worker, because the server that hosts it does not allow reading it from the page. The result is cached per recording.

---

## 7. Repeated downloads

Every download, content or recordings, fetches everything again and overwrites files with the same name.

**Why:** an extension cannot read the disk. The only hint would be Chrome's download history, but Chrome does not notice right away when the user deletes or moves files. Skipping files based on that information could leave a course incomplete without warning.

The extension never deletes files from the computer, so the result depends on the target folder:

- **If the course folder already exists**, files removed from Blackboard since the previous download stay in it.
- **If the folder does not exist**, it is created again with only what Blackboard has at that moment.

The trade-off is that every download takes as long as the first one; with long recordings it can take a while. When it finishes, "Show in folder" opens the folder where everything was saved.

---

## 8. Internal data

The extension keeps a few values in `chrome.storage.local`:

| Key | Content | Use |
|---|---|---|
| `history` | The last 100 courses: folder, name, code and id | Know where to save recordings when Class is opened outside the course page |
| `running` | Tab and description of the running download | Prevent two downloads at the same time. Released on finish, when the tab closes or after 12 hours |
| `weekStart:<course>` | Monday of recordings' week 1 | Keep the same week numbering in future downloads |
| `spk:<recording>` | Who-spoke counts | Avoid reading the timeline again |

It never stores passwords, cookies, tokens or course content.

---

## 9. Error handling

| Situation | Behaviour |
|---|---|
| Blackboard or Class answer 429 (too many requests) | Waits the indicated time (or 10 s), retries up to 3 times and turns on paced download |
| Server error while downloading a file | Retries twice, 10 s apart |
| Paced download | 1.5 s between files and 0.5 s between API calls |
| The server returns a page instead of the file | Discarded and listed in the warnings |
| An internal message does not answer | Timed out: 10 minutes per course file and 1 hour per video |
| The user cancels | The current download stops; what was already saved is kept |
| The popup closes during the download | The download continues, because it runs in the page, not in the popup |
| Any other error | Does not stop the download: it is listed in the warnings of the final report |

---

## 10. Languages

- Interface strings and folder and file names live in `_locales/<language>/messages.json`.
- Chrome's language is used: `es` for Spanish; anything else, English.
- The `type` field, the YAML field names (always English) and the course content are not translated.
- To add a language, copy `_locales/en/` to `_locales/<code>/` and translate the `message` values.

---

## 11. Security

| Risk | Measure |
|---|---|
| Malicious code in course titles or text | All text is escaped before display, and course HTML is parsed as an inert document that never runs |
| `javascript:` links or other schemes | Only `http` and `https` links are kept |
| File names with misleading paths (`../`) | Cleaned, and the worker rejects any invalid path |
| A page pretending to be the extension | The worker only accepts messages from the extension itself, with valid format and addresses. In Class, only captures from the same origin and from `*.class.com` domains are accepted |
| Broad permissions | Needed to work with any institution (see the Permissions section) |

The text in the generated files comes from the course. Any application that displays it should treat it as untrusted and never run the HTML it may contain.

---

## 12. Limitations

- Works only with Blackboard Learn and Class. Tested on Ultra courses; it uses the public API, which Ultra and Original share. Other video platforms (Collaborate, Zoom, Teams, Panopto) are not supported.
- Weeks and units are only detected when titles name them in English, Spanish or Portuguese.
- Recording week numbering, computed from dates, may not match the content's.
- Recordings from named zones are saved as `lecture`, even if they are support sessions.
- The course `weeks` field has a minimum of 8.
- Blackboard does not expose the student's institution, degree program or academic year. The extension only stores the domain (`source.url`) and the term (`term` and `module`).
- There is no option to download only what is new: every download fetches everything (see the Repeated downloads section).
- Not in the Chrome Web Store yet; install it in developer mode.
