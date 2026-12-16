# Corvus Extractor 1.0.1 — Funcionamiento interno

Cómo está construida la extensión: qué hace, qué no hace, en qué se apoya y cuáles son sus límites. El resultado de la descarga se describe en [FORMATO.md](FORMATO.md).

---

## 1. Qué es

Corvus Extractor es una extensión de Chrome (Manifest V3) que copia un curso de **Blackboard Learn** y sus clases grabadas en **Class** a una carpeta local con archivos Markdown y los archivos originales.

```
Blackboard ─┐                          ┌─ Descargas/<curso>/  (Markdown + archivos)
            ├─► Corvus Extractor ─────►┤
Class ──────┘                          └─ nada más: no hay servidor ni base de datos
```

- Usa la **sesión que el usuario ya tiene abierta** en el navegador. Si el usuario puede ver algo, la extensión puede leerlo. No pide ni guarda contraseñas.
- **No envía datos a ningún servidor**, ni propio ni de terceros. Todo se queda en el equipo.
- Su único resultado son los archivos que guarda en disco.

---

## 2. Qué hace y qué no hace

| Hace | No hace |
|---|---|
| Descarga páginas, archivos, enlaces, sílabo, profesores con foto y anuncios | Descargar evaluaciones, foros, encuestas, blogs, wikis ni herramientas externas (LTI) |
| Descarga las grabaciones de Class: video de pantalla compartida y transcripción | Descargar audio suelto ni el video de la cámara |
| Detecta semanas y unidades por su título ("Semana 3", "Unit 2"…) | Crear semanas si el curso no las nombra así |
| Separa las grabaciones mezcladas según quién habló más | Separar las grabaciones de zonas con nombre propio |
| Descarga todo en cada ejecución y sobrescribe lo existente | Saltar lo que ya se descargó, porque no puede leer el disco |
| Solo lee: nunca modifica Blackboard ni Class | Borrar archivos en Blackboard, en Class o en el equipo |
| Muestra su interfaz en español o inglés, según Chrome | Traducir el contenido del curso |

---

## 3. Componentes

```
extension/
├─ manifest.json              permisos, scripts y textos traducibles
├─ _locales/es|en/messages.json   textos de la interfaz y nombres de carpetas y archivos
├─ popup/                     ventana que se abre al pulsar el ícono
│  ├─ popup.html · popup.css
│  └─ popup.js                decide qué mostrar según la pestaña activa
└─ src/
   ├─ lib.js                  utilidades compartidas: traducción, slug, hash, YAML, HTML a Markdown, panel
   ├─ background.js           service worker; es la única parte que escribe en disco (chrome.downloads)
   ├─ blackboard-course.js    descarga el contenido; se inyecta en la pestaña del curso al pulsar Descargar
   ├─ class-hook.js           se ejecuta en Class (contexto de la página) y captura sus cabeceras de identidad
   └─ class-recordings.js     se ejecuta en Class (content script); lista, clasifica y descarga las grabaciones
```

### Comunicación entre partes

```
popup.js ──inyecta──► blackboard-course.js ──mensajes──► background.js ──► chrome.downloads ──► disco
popup.js ──mensajes─► class-recordings.js ───mensajes──► background.js
class-hook.js ──window.postMessage──► class-recordings.js
```

| Mensaje | Origen y destino | Uso |
|---|---|---|
| `CORVUS_JOB` | página → worker | Guardar un archivo, una foto, un enlace o un texto |
| `CORVUS_PROGRESS` | worker → página | Bytes recibidos del video que se está descargando |
| `CORVUS_TIMELINE` | Class → worker | Leer la línea de tiempo de una grabación (quién habló) |
| `CORVUS_CANCEL` | página → worker | Detener la descarga en curso |
| `CORVUS_RUN` | página → worker | Marcar o desmarcar que hay una descarga en marcha |
| `CORVUS_HISTORY` | página → worker | Registrar la carpeta del curso descargado |
| `CORVUS_SHOW` | página → worker | Abrir la carpeta del curso |
| `CORVUS_CLASS_INFO`, `_PLAN`, `_DOWNLOAD` | popup → Class | Estado de Class, vista previa y orden de descarga |
| `CORVUS_PLAN_PROGRESS` | Class → popup | Avance de "Clasificando grabaciones… N de M" |

---

## 4. Permisos

| Permiso | Para qué se usa |
|---|---|
| `activeTab`, `scripting` | Inyectar el script de descarga en la pestaña del curso cuando el usuario pulsa el botón |
| `downloads` | Guardar los archivos, seguir el avance y abrir la carpeta con "Mostrar en carpeta" |
| `storage` | Guardar unos pocos datos internos (ver la sección Datos internos) |
| `webRequest` | Detectar el PDF que carga un visor de sílabo |
| `host_permissions: https://*/*` | Funcionar con cualquier dominio de Blackboard y con los servidores de archivos y videos. Restringirlo rompería la compatibilidad con otras instituciones |
| Content scripts en `*.class.com` | Leer las grabaciones de Class |

---

## 5. Descarga del contenido

```
El usuario pulsa el ícono dentro de un curso
→ popup: "Curso detectado" → Descargar
→ se inyecta blackboard-course.js en la pestaña
   1. Datos del curso, periodo y modalidad   (API pública de Blackboard, con la sesión del usuario)
   2. Profesores y roles                     (roles del curso → instructor, assistant o tutor)
   3. Árbol de contenidos                    (semana, unidad, carpeta, página, archivo, enlace u omitido)
   4. Anuncios                               (sin borradores)
   5. HTML a Markdown                        (los archivos incrustados se separan para descargarlos)
   6. Archivos, enlaces y fotos              (uno por uno, a través del worker)
   7. Archivos .md                           (con los nombres reales de los archivos ya guardados)
   8. Informe final en un panel, abajo a la derecha
```

**Endpoints usados** (API REST pública de Blackboard Learn, `/learn/api/public/v1`): `courses/{id}`, `terms/{id}`, `courseRoles`, `courses/{id}/users?expand=user`, `courses/{id}/contents` con `/children`, `/attachments` y `/attachments/{id}/download`, y `courses/{id}/announcements`.

**Reglas de clasificación:**
- **Semana o unidad:** el título empieza con "semana", "week" o "wk" seguido de un número, o con "unidad", "unidade", "unit", "módulo" o "module" seguido de un número. Una semana dentro de otra semana no se reconoce como semana.
- **Omitidos:** evaluaciones, tareas, foros, encuestas, tests, LTI, blogs, diarios y wikis. Se cuentan en el informe.
- **Documentos Ultra:** su texto viene en un adjunto llamado "ultraDocumentBody"; el título real es el del documento padre.
- **Enlaces web:** se intenta descargar el destino. Si es un archivo, se guarda. Si es un visor que carga un PDF (como el sílabo), se abre en una pestaña oculta durante un máximo de 15 segundos para capturar el PDF. Si no es ninguna de las dos cosas, se anota en `enlaces.md`.
- **Imágenes incrustadas:** se guardan en `extras/`. Con "Descarga ligera" se omiten.

---

## 6. Descarga de grabaciones

```
El usuario abre la lista de grabaciones de una zona en Class y pulsa el ícono
→ class-hook.js ya capturó la dirección de la API de Class y las cabeceras de identidad
→ el popup pide la vista previa (CORVUS_CLASS_PLAN)
   1. Lista de grabaciones disponibles   (se omiten las de menos de 5 minutos)
   2. Semana según la fecha              (semana 1 = semana de la grabación más antigua; se guarda por curso)
   3. En la zona principal, si hay asistentes o tutores: ¿quién habló más?
      · lee la línea de tiempo de cada grabación (máximo 30 s; si no responde, queda sin clasificar)
      · compara los nombres de Class con los de Blackboard (al menos 2 palabras en común)
→ popup: "Se detectaron N grabaciones · X clases · Y asesorías" → Descargar
→ por cada grabación: video.mp4, transcripción y clase.md
→ informe final con los pasos para descargar otra zona
```

- **Zona principal y zonas con nombre propio:** en las zonas con nombre, Class muestra "Volver / <zona>". Esas grabaciones ya vienen separadas por Class, así que no se clasifican por quién habló y quedan con `kind: lecture`.
- **Cabeceras de Class:** la API de Class exige las mismas cabeceras de identidad que envía su propia web. `class-hook.js` las toma de las peticiones de Class; no modifica nada ni las envía a otro lugar.
- **Línea de tiempo:** la descarga el worker, porque el servidor donde está no permite leerla desde la página. El resultado se guarda por grabación para no calcularlo de nuevo.

---

## 7. Descargas repetidas

Cada descarga, de contenido o de grabaciones, vuelve a bajar todo y sobrescribe los archivos que tengan el mismo nombre.

**Por qué:** una extensión no puede leer el disco. La única pista sería el historial de descargas de Chrome, pero Chrome no se entera de inmediato si el usuario borra o mueve archivos. Saltar archivos con esa información podía dejar un curso incompleto sin avisar.

La extensión nunca borra archivos del equipo, por eso el resultado depende de la carpeta de destino:

- **Si la carpeta del curso ya existe**, los archivos que se eliminaron de Blackboard después de la descarga anterior siguen en ella.
- **Si la carpeta no existe**, se crea de nuevo solo con lo que hay en Blackboard en ese momento.

El costo es que cada descarga tarda lo mismo que la primera; con grabaciones largas puede tardar bastante. Al terminar, "Mostrar en carpeta" abre la carpeta donde quedó todo.

---

## 8. Datos internos

La extensión guarda unos pocos datos en `chrome.storage.local`:

| Clave | Contenido | Uso |
|---|---|---|
| `history` | Los últimos 100 cursos: carpeta, nombre, código e id | Saber en qué carpeta guardar las grabaciones cuando Class se abre fuera de la página del curso |
| `running` | Pestaña y descripción de la descarga en marcha | Evitar dos descargas al mismo tiempo. Se libera al terminar, al cerrar la pestaña o a las 12 horas |
| `weekStart:<curso>` | Lunes de la semana 1 de las grabaciones | Mantener la misma numeración de semanas en descargas futuras |
| `spk:<grabación>` | Conteo de quién habló | No volver a leer la línea de tiempo |

No guarda contraseñas, cookies, tokens ni contenido del curso.

---

## 9. Manejo de errores

| Situación | Comportamiento |
|---|---|
| Blackboard o Class responden 429 (demasiadas peticiones) | Espera el tiempo indicado (o 10 s), reintenta hasta 3 veces y activa la descarga pausada |
| Error del servidor al descargar un archivo | Reintenta 2 veces, con 10 s de espera |
| Descarga pausada | 1,5 s entre archivos y 0,5 s entre llamadas a la API |
| El servidor devuelve una página en lugar del archivo | Se descarta y se anota en los avisos |
| Un mensaje interno no responde | Se corta por tiempo: 10 minutos por archivo del curso y 1 hora por video |
| El usuario cancela | Se detiene la descarga en curso; lo ya descargado se conserva |
| Se cierra el popup durante la descarga | La descarga continúa, porque se ejecuta en la página y no en el popup |
| Cualquier otro error | No detiene la descarga: se anota en los avisos del informe final |

---

## 10. Idiomas

- Los textos de la interfaz y los nombres de carpetas y archivos están en `_locales/<idioma>/messages.json`.
- Se usa el idioma de Chrome: con `es`, español; con cualquier otro, inglés.
- No se traducen el campo `type`, los nombres de los campos del YAML (siempre en inglés) ni el contenido del curso.
- Para agregar un idioma, se copia `_locales/en/` a `_locales/<código>/` y se traducen los valores `message`.

---

## 11. Seguridad

| Riesgo | Medida |
|---|---|
| Código malicioso en títulos o textos del curso | Todo texto se escapa antes de mostrarse, y el HTML del curso se procesa como un documento inerte que nunca se ejecuta |
| Enlaces `javascript:` u otros esquemas | Solo se conservan enlaces `http` y `https` |
| Nombres de archivo con rutas engañosas (`../`) | Se limpian, y el worker rechaza cualquier ruta no válida |
| Una página que se hace pasar por la extensión | El worker solo acepta mensajes de la propia extensión, con formato y direcciones válidos. En Class, solo se aceptan capturas del mismo origen y de dominios `*.class.com` |
| Permisos amplios | Son necesarios para funcionar con cualquier institución (ver la sección Permisos) |

El texto de los archivos generados viene del curso. Cualquier aplicación que los muestre debe tratarlo como texto no confiable y no ejecutar el HTML que pueda contener.

---

## 12. Limitaciones

- Solo funciona con Blackboard Learn y Class. Está probada en cursos Ultra; usa la API pública, que es común a Ultra y Original. Otras plataformas de video (Collaborate, Zoom, Teams, Panopto) no están soportadas.
- Las semanas y unidades solo se detectan si el título las nombra en español, inglés o portugués.
- La numeración de semanas de las grabaciones, calculada por fecha, puede no coincidir con la del contenido.
- Las grabaciones de zonas con nombre propio quedan como `lecture`, aunque sean asesorías.
- El campo `weeks` del curso tiene un mínimo de 8.
- Blackboard no ofrece la institución, la carrera ni el ciclo del estudiante. La extensión solo guarda el dominio (`source.url`) y el periodo (`term` y `module`).
- No hay opción de descargar solo lo nuevo: cada descarga baja todo (ver la sección Descargas repetidas).
- Por ahora no está en la Chrome Web Store; se instala en modo desarrollador.
