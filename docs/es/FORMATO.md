# Corvus Extractor 1.0.0 — Formato de salida

Este documento describe qué carpetas y archivos crea Corvus Extractor al descargar un curso (formato `1`). El formato está pensado para que lo lea una persona y también cualquier aplicación, como [Corvus](../../README.md).

---

## 1. Idea general

Cada archivo `.md` que crea la extensión empieza con un bloque YAML (front matter) que incluye un campo `type`. Ese campo dice qué es el archivo: un curso, una semana, una página, una grabación…

- Los **nombres de carpetas y archivos** dependen del idioma de Chrome (español o inglés), así que no conviene usarlos para identificar nada.
- El **campo `type` y los nombres de los campos** están siempre en inglés y no cambian. Son la parte estable del formato.

---

## 2. Estructura de carpetas

El curso se guarda en `Descargas/<base>/`, donde `<base>` es el código y el nombre del curso en formato slug (minúsculas, sin tildes y con guiones). Por ejemplo: `prg101-introduccion-a-la-programacion`.

```
<base>/
├─ curso.md                        type: course (siempre existe; marca la raíz del curso)
├─ general/                        bloques que no son ni semana ni unidad (opcional)
│  ├─ <página>.md · <archivos>
│  └─ <subcarpeta>/
│     ├─ carpeta.md                type: folder
│     ├─ <página>.md               type: page
│     └─ <archivos>
├─ unidad-N/                       material de la unidad que no pertenece a una semana (opcional)
├─ semana-NN/                      NN = 01, 02, …
│  ├─ semana.md                    type: week (no existe si la semana solo tiene grabaciones)
│  ├─ <página>.md                  type: page
│  ├─ <archivos del curso>
│  ├─ enlaces.md                   type: links (solo si hay enlaces web)
│  ├─ extras/                      imágenes incrustadas en las páginas (opcional)
│  ├─ <subcarpeta>/carpeta.md      type: folder
│  └─ <zona>-N/                    una clase grabada (ver la sección Grabaciones)
│     ├─ clase.md                  type: recording
│     ├─ video.mp4                 puede faltar
│     └─ transcripcion.<ext>       normalmente .vtt; puede faltar
├─ anuncios/                       solo si el curso tiene anuncios
│  ├─ anuncios.md                  type: announcement_index (índice para leer)
│  └─ <AAAA-MM-DD>-<título>/
│     ├─ anuncio.md                type: announcement
│     ├─ <archivos del anuncio>
│     └─ extras/
└─ profesores/
   └─ <nombre>/
      ├─ profesor.md               type: instructor
      └─ foto.<ext>                opcional
```

Las semanas siempre quedan en la raíz del curso, aunque en Blackboard estén dentro de una unidad. La relación entre semanas y unidades se guarda en `semana.md` (campo `unit`) y en `curso.md` (campo `units`).

### Nombres según el idioma

| Español | Inglés (y cualquier otro idioma) |
|---|---|
| `curso.md` | `course.md` |
| `semana-NN/` · `semana.md` | `week-NN/` · `week.md` |
| `unidad-N/` | `unit-N/` |
| `general/` | `general/` |
| `carpeta.md` · `carpeta-N/` | `folder.md` · `folder-N/` |
| `pagina-N.md` (página sin título) | `page-N.md` |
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

- Los nombres de la tabla los crea la extensión y son fijos para cada idioma.
- Los nombres que vienen del curso (páginas, archivos, subcarpetas y anuncios) se mantienen en el idioma del curso. Las carpetas y páginas se convierten a slug; los archivos conservan su nombre original, sin los caracteres que el sistema no admite.
- Si se cambia el idioma de Chrome y se vuelve a descargar, se crea otra estructura con los nombres del nuevo idioma. Las dos comparten el mismo `id` de curso.

---

## 3. Reglas del YAML

```yaml
---
clave: "texto"        # textos: siempre entre comillas dobles (escapado JSON)
numero: 3             # números: sin comillas
activo: true          # booleanos: sin comillas
lista: [1, 2, 3]      # listas simples: en una línea
objetos:              # listas de objetos: en bloque
  - a: "x"
    b: 1
anidado:
  clave: "valor"
---
(cuerpo en Markdown, opcional)
```

- Los campos vacíos no se escriben. Si un campo no aparece, significa que el dato no existe o no aplica.
- Fechas con hora: `"AAAA-MM-DD HH:MM"`, en la hora local del navegador.
- Fecha de extracción: `"AAAA-MM-DD"`.

---

## 4. Archivos por tipo

### `course` — `curso.md` / `course.md`

```yaml
type: "course"
format: 1
version: "1.0.0"
id: "bb-prg101-k2m8q4zt"
name: "Introducción a la Programación"
code: "PRG101"
modality: "Virtual"
term: "2026-1-B"
module: "B"
status: "in_progress"
weeks: 8
language: "es"
instructors:
  - folder: "ana-torres"
    role: "instructor"
units:
  - number: 1
    title: "Fundamentos"
    description: "…"
    weeks: [1, 2, 3]
source:
  platform: "blackboard"
  course_id: "_1001_1"
  external_id: "PRG101-2026-01"
  url: "https://…"
  extracted: "2026-12-13"
```

| Campo | Descripción |
|---|---|
| `format` | Versión del formato (número entero). Solo cambia si cambia la estructura de carpetas o de campos. |
| `version` | Versión de la extensión que hizo la descarga. Es informativo. |
| `id` | Identificador del curso. No cambia entre descargas ni entre idiomas. |
| `name` | Nombre del curso, sin la modalidad. |
| `code` | Primer bloque de `external_id`. |
| `modality` | Virtual, Presencial, Semipresencial, Online, Híbrido… (si el nombre del curso la incluye). |
| `term` | Nombre del periodo en Blackboard. |
| `module` | Letra final del periodo, si la tiene (`2026-1-B` → `B`). |
| `status` | `completed` si el curso está cerrado en Blackboard; si no, `in_progress`. |
| `weeks` | Última semana detectada, con un mínimo de 8. |
| `language` | Idioma de Chrome al descargar (`es`, `en`, `pt`…). Con `es` los nombres están en español; con cualquier otro, en inglés. |
| `instructors` | Lista de docentes: `folder` es su subcarpeta en `profesores/` y `role` es `instructor`, `assistant` o `tutor`. |
| `units` | Lista de unidades: `number`, `title`, `description` y `weeks` (semanas que incluye). |

### `week` — `semana.md` / `week.md`

```yaml
type: "week"
id: "bb-prg101-k2m8q4zt-w01"
number: 1
title: "Variables y tipos"   # no aparece si el título era solo "Semana 1"
unit: 1                      # opcional
available: true
source:
  content_id: "_123_1"
---
(descripción de la semana, opcional)
```

### `folder` — `carpeta.md` / `folder.md`

```yaml
type: "folder"
title: "Material complementario"
order: 3
source:
  content_id: "_456_1"       # id de Blackboard; no aparece si no existe
---
(descripción, opcional)
```

### `page` — `<slug>.md`

```yaml
type: "page"
title: "Sesión 1"
order: 1
source:
  content_id: "_789_1"       # id de Blackboard; no aparece si no existe
---
# Sesión 1

(contenido en Markdown)
```

- `order` es la posición de la página dentro de su carpeta en Blackboard.
- Los archivos incrustados se enlazan así: `📎 [nombre.pdf](nombre.pdf)`. Las imágenes, así: `![x.png](extras/x.png)`. Si un archivo no se pudo bajar, aparece `📎 *(archivo no disponible)*`.
- Las rutas son relativas a la carpeta de la página y van codificadas como URL (un espacio se escribe `%20`).
- En los documentos Ultra, `content_id` es el id del documento y no el del bloque interno que guarda el texto. Por eso un mismo documento puede generar dos páginas con el mismo `content_id`; la ruta del archivo las distingue.

### `links` — `enlaces.md` / `links.md`

```yaml
type: "links"
---
# Enlaces

- [Documentación de Python](https://…)
```

Guarda los enlaces web que no son archivos. Si un enlace llevaba a un archivo o a un visor de PDF (como el sílabo), el archivo se descarga en la misma carpeta, con el título del enlace, y no se lista aquí.

### `announcement` — `anuncio.md` / `announcement.md`

```yaml
type: "announcement"
id: "announcement-7h2pd9xa"
title: "ACTIVIDADES SEMANA 1"
date: "2026-10-24 09:15"
author: "Ana Torres"         # solo si el autor es docente del curso
week: 1                      # solo si el título menciona "semana N" o "week N"
---
# ACTIVIDADES SEMANA 1

(texto, con enlaces a sus archivos)
```

- Los borradores no se descargan.
- Cada anuncio guarda su propia copia de sus archivos, aunque también estén en el contenido del curso.

### `announcement_index` — `anuncios.md` / `announcements.md`

Tabla con la fecha, el título y la carpeta de cada anuncio. Sirve para leerla; cada anuncio ya tiene su propio archivo.

### `instructor` — `profesor.md` / `instructor.md`

```yaml
type: "instructor"
id: "instructor-ana-torres"
name: "Ana Torres"
role: "instructor"           # instructor · assistant · tutor
email: "…"                   # opcional
---
## Notas
```

Si hay foto, está en la misma carpeta (`foto.<ext>` o `photo.<ext>`).

### `recording` — `clase.md` / `recording.md`

```yaml
type: "recording"
kind: "lecture"              # lecture · support_session · tutoring · unclassified
zone: "Clase principal"
speaker: "Ana Torres"        # quien más habló; opcional
number: 1
week: 1
date: "2026-10-28 10:00"
duration_seconds: 5400
source:
  platform: "class"
  recording_id: "9c1e…"
```

---

## 5. Grabaciones

Cada clase grabada se guarda en `semana-NN/<carpeta>-N/`.

| Zona en Class | Carpeta | `kind` |
|---|---|---|
| Zona principal; habló más el profesor | `clase-principal` / `lecture` | `lecture` |
| Zona principal; habló más el asistente | `asesoria` / `support-session` | `support_session` |
| Zona principal; habló más el tutor | `tutoria` / `tutoring` | `tutoring` |
| Zona principal; no se pudo determinar | `sin-clasificar` / `unclassified` | `unclassified` |
| Zona con nombre propio (por ejemplo, "ASESORÍA VIRTUAL") | el nombre de la zona en slug (`asesoria-virtual`) | `lecture` |

- `N` empieza en 1 para cada carpeta dentro de cada semana.
- La semana se calcula por la fecha: la semana 1 es la semana (de lunes a domingo) de la grabación más antigua del curso. Si el curso empezó antes de la primera grabación, esta numeración puede no coincidir con la del contenido.
- Las grabaciones de menos de 5 minutos no se descargan.
- `video.mp4` no existe si Class no tiene video de pantalla compartida para esa grabación. La transcripción también puede faltar.

---

## 6. Descargas repetidas

Cada descarga vuelve a bajar todo y sobrescribe los archivos que tengan el mismo nombre. La extensión nunca borra archivos de tu equipo, así que el resultado depende de la carpeta de destino:

- **Si la carpeta del curso ya existe**, lo que se eliminó de Blackboard después de la descarga anterior sigue en ella.
- **Si la carpeta no existe** (por ejemplo, porque la borraste), se crea de nuevo solo con lo que hay hoy en Blackboard.

---

## 7. Limitaciones

- No se descargan evaluaciones, foros, encuestas ni herramientas externas (LTI).
- Las semanas y unidades se detectan por el título: "Semana N", "Week N", "Unidad N", "Unit N" o "Módulo N" (en español, inglés y portugués).
- Las grabaciones de zonas con nombre propio se guardan como `lecture`, aunque sean asesorías.
