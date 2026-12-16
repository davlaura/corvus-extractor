# Corvus Extractor 1.0.1 — Output format

This document describes the folders and files Corvus Extractor creates when it downloads a course (format `1`). The format is meant to be read by people and by any application, such as [Corvus](../../README.en.md).

---

## 1. Overview

Every `.md` file the extension creates starts with a YAML block (front matter) that includes a `type` field. That field says what the file is: a course, a week, a page, a recording…

- **Folder and file names** depend on Chrome's language (Spanish or English), so they should not be used to identify anything.
- **The `type` field and the field names** are always in English and do not change. They are the stable part of the format.

---

## 2. Folder structure

The course is saved to `Downloads/<base>/`, where `<base>` is the course code and name as a slug (lowercase, no accents, hyphens). For example: `prg101-introduction-to-programming`.

```
<base>/
├─ course.md                       type: course (always present; marks the course root)
├─ general/                        blocks that are neither a week nor a unit (optional)
│  ├─ <page>.md · <files>
│  └─ <subfolder>/
│     ├─ folder.md                 type: folder
│     ├─ <page>.md                 type: page
│     └─ <files>
├─ unit-N/                         unit material that does not belong to a week (optional)
├─ week-NN/                        NN = 01, 02, …
│  ├─ week.md                      type: week (missing if the week only has recordings)
│  ├─ <page>.md                    type: page
│  ├─ <course files>
│  ├─ links.md                     type: links (only if there are web links)
│  ├─ extras/                      images embedded in pages (optional)
│  ├─ <subfolder>/folder.md        type: folder
│  └─ <zone>-N/                    one recorded class (see the Recordings section)
│     ├─ recording.md              type: recording
│     ├─ video.mp4                 may be missing
│     └─ transcript.<ext>          usually .vtt; may be missing
├─ announcements/                  only if the course has announcements
│  ├─ announcements.md             type: announcement_index (index for reading)
│  └─ <YYYY-MM-DD>-<title>/
│     ├─ announcement.md           type: announcement
│     ├─ <announcement files>
│     └─ extras/
└─ instructors/
   └─ <name>/
      ├─ instructor.md             type: instructor
      └─ photo.<ext>               optional
```

Weeks always sit at the course root, even when Blackboard nests them inside a unit. The link between weeks and units is stored in `week.md` (`unit` field) and in `course.md` (`units` field).

### Names by language

| Spanish | English (and any other language) |
|---|---|
| `curso.md` | `course.md` |
| `semana-NN/` · `semana.md` | `week-NN/` · `week.md` |
| `unidad-N/` | `unit-N/` |
| `general/` | `general/` |
| `carpeta.md` · `carpeta-N/` | `folder.md` · `folder-N/` |
| `pagina-N.md` (untitled page) | `page-N.md` |
| `enlaces.md` | `links.md` |
| `extras/` | `extras/` |
| `anuncios/` · `anuncios.md` · `anuncio.md` | `announcements/` · `announcements.md` · `announcement.md` |
| `profesores/` · `profesor.md` · `foto.<ext>` | `instructors/` · `instructor.md` · `photo.<ext>` |
| `clase-principal-N/` | `lecture-N/` |
| `asesoria-N/` | `support-session-N/` |
| `tutoria-N/` | `tutoring-N/` |
| `sin-clasificar-N/` | `unclassified-N/` |
| `clase.md` · `transcripcion.<ext>` | `recording.md` · `transcript.<ext>` |
| `video.mp4` | `video.mp4` |

- The names in the table are created by the extension and are fixed for each language.
- Names that come from the course (pages, files, subfolders and announcements) stay in the course's language. Folders and pages are turned into slugs; files keep their original name, minus any characters the file system does not allow.
- If Chrome's language changes and the course is downloaded again, a second structure is created with the new language's names. Both share the same course `id`.

---

## 3. YAML rules

```yaml
---
key: "text"           # strings: always double-quoted (JSON escaping)
number: 3             # numbers: unquoted
active: true          # booleans: unquoted
list: [1, 2, 3]       # simple lists: inline
objects:              # lists of objects: block style
  - a: "x"
    b: 1
nested:
  key: "value"
---
(optional Markdown body)
```

- Empty fields are not written. A missing field means the data does not exist or does not apply.
- Date-times: `"YYYY-MM-DD HH:MM"`, in the browser's local time.
- Extraction date: `"YYYY-MM-DD"`.

---

## 4. Files by type

### `course` — `curso.md` / `course.md`

```yaml
type: "course"
format: 1
version: "1.0.1"
id: "bb-prg101-k2m8q4zt"
name: "Introduction to Programming"
code: "PRG101"
modality: "Online"
term: "2026-1-B"
module: "B"
status: "in_progress"
weeks: 8
language: "en"
instructors:
  - folder: "ana-torres"
    role: "instructor"
units:
  - number: 1
    title: "Fundamentals"
    description: "…"
    weeks: [1, 2, 3]
source:
  platform: "blackboard"
  course_id: "_1001_1"
  external_id: "PRG101-2026-01"
  url: "https://…"
  extracted: "2026-12-13"
```

| Field | Description |
|---|---|
| `format` | Format version (integer). It only changes if the folder or field structure changes. |
| `version` | Version of the extension that made the download. Informational. |
| `id` | Course identifier. It does not change between downloads or languages. |
| `name` | Course name, without the modality. |
| `code` | First block of `external_id`. |
| `modality` | Virtual, Online, Hybrid, Presencial… (if the course name includes it). |
| `term` | Term name in Blackboard. |
| `module` | Trailing letter of the term, if any (`2026-1-B` → `B`). |
| `status` | `completed` if the course is closed in Blackboard; otherwise `in_progress`. |
| `weeks` | Last detected week, with a minimum of 8. |
| `language` | Chrome's language at download time (`es`, `en`, `pt`…). With `es` the names are in Spanish; with anything else, in English. |
| `instructors` | Course staff: `folder` is their subfolder in `instructors/` and `role` is `instructor`, `assistant` or `tutor`. |
| `units` | Units: `number`, `title`, `description` and `weeks` (weeks it includes). |

### `week` — `semana.md` / `week.md`

```yaml
type: "week"
id: "bb-prg101-k2m8q4zt-w01"
number: 1
title: "Variables and types"  # omitted if the title was just "Week 1"
unit: 1                       # optional
available: true
source:
  content_id: "_123_1"
---
(week description, optional)
```

### `folder` — `carpeta.md` / `folder.md`

```yaml
type: "folder"
title: "Extra material"
order: 3
source:
  content_id: "_456_1"       # Blackboard id; omitted if missing
---
(description, optional)
```

### `page` — `<slug>.md`

```yaml
type: "page"
title: "Session 1"
order: 1
source:
  content_id: "_789_1"       # Blackboard id; omitted if missing
---
# Session 1

(Markdown content)
```

- `order` is the page's position inside its Blackboard folder.
- Embedded files are linked as `📎 [name.pdf](name.pdf)`, and images as `![x.png](extras/x.png)`. If a file could not be downloaded, it shows `📎 *(file unavailable)*`.
- Paths are relative to the page's folder and URL-encoded (a space becomes `%20`).
- For Ultra documents, `content_id` is the document's id, not the id of the inner block that holds the text. That is why one document can produce two pages with the same `content_id`; their file paths tell them apart.

### `links` — `enlaces.md` / `links.md`

```yaml
type: "links"
---
# Links

- [Python documentation](https://…)
```

Holds the web links that are not files. If a link pointed to a file or to a PDF viewer (like the syllabus), the file is downloaded to the same folder, named after the link, and is not listed here.

### `announcement` — `anuncio.md` / `announcement.md`

```yaml
type: "announcement"
id: "announcement-7h2pd9xa"
title: "WEEK 1 ACTIVITIES"
date: "2026-10-24 09:15"
author: "Ana Torres"         # only if the author is course staff
week: 1                      # only if the title mentions "week N" or "semana N"
---
# WEEK 1 ACTIVITIES

(text, with links to its files)
```

- Drafts are not downloaded.
- Each announcement keeps its own copy of its files, even if they are also in the course content.

### `announcement_index` — `anuncios.md` / `announcements.md`

A table with the date, title and folder of each announcement. It is meant for reading; every announcement already has its own file.

### `instructor` — `profesor.md` / `instructor.md`

```yaml
type: "instructor"
id: "instructor-ana-torres"
name: "Ana Torres"
role: "instructor"           # instructor · assistant · tutor
email: "…"                   # optional
---
## Notes
```

If there is a photo, it is in the same folder (`foto.<ext>` or `photo.<ext>`).

### `recording` — `clase.md` / `recording.md`

```yaml
type: "recording"
kind: "lecture"              # lecture · support_session · tutoring · unclassified
zone: "Main class"
speaker: "Ana Torres"        # who spoke the most; optional
number: 1
week: 1
date: "2026-10-28 10:00"
duration_seconds: 5400
source:
  platform: "class"
  recording_id: "9c1e…"
```

---

## 5. Recordings

Each recorded class is saved to `week-NN/<folder>-N/`.

| Zone in Class | Folder | `kind` |
|---|---|---|
| Main zone; the instructor spoke the most | `clase-principal` / `lecture` | `lecture` |
| Main zone; the assistant spoke the most | `asesoria` / `support-session` | `support_session` |
| Main zone; the tutor spoke the most | `tutoria` / `tutoring` | `tutoring` |
| Main zone; could not be determined | `sin-clasificar` / `unclassified` | `unclassified` |
| Named zone (for example, "VIRTUAL SUPPORT") | the zone name as a slug (`virtual-support`) | `lecture` |

- `N` starts at 1 for each folder within each week.
- The week is computed from the date: week 1 is the week (Monday to Sunday) of the course's earliest recording. If the course started before the first recording, this numbering may not match the content's.
- Recordings shorter than 5 minutes are not downloaded.
- `video.mp4` is missing when Class has no screen-share video for that recording. The transcript may be missing too.

---

## 6. Repeated downloads

Every download fetches everything again and overwrites files with the same name. The extension never deletes files from your computer, so the result depends on the target folder:

- **If the course folder already exists**, anything removed from Blackboard since the previous download stays in it.
- **If the folder does not exist** (for example, because you deleted it), it is created again with only what Blackboard has today.

---

## 7. Limitations

- Assessments, forums, surveys and external tools (LTI) are not downloaded.
- Weeks and units are detected from titles: "Week N", "Semana N", "Unit N", "Unidad N" or "Module N" (in English, Spanish and Portuguese).
- Recordings from named zones are saved as `lecture`, even if they are support sessions.
