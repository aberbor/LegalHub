# LegalHub — CRM Jurídico Integral

Aplicación web de gestión integral para pequeños y medianos despachos de abogados en España. Centraliza en una única interfaz clara y responsive la gestión de clientes, expedientes, comunicaciones, archivo documental, buzón LexNET/DEHú, agenda procesal, facturación con cadena Veri\*factu, previsión fiscal AEAT, portal seguro del cliente y control de equipo por roles.

---

## Acceso de prueba (datos 100 % ficticios)

- **Usuario:** `prueba@legal.com`
- **Contraseña:** `legal1234` *(la pantalla de inicio de sesión muestra estas credenciales y permite rellenarlas automáticamente con un clic).*

En el primer arranque el servidor crea y precarga automáticamente una base de datos SQLite ficticia ambientada en un despacho de Sevilla, con:
- **Clientes ficticios** (particulares y empresas) y usuarios de equipo con distintos roles.
- **Expedientes** en jurisdicciones Civil, Laboral, Mercantil, Administrativo y Digital (con parte contraria, letrado contrario, órgano judicial, número de autos, honorarios y bitácora).
- **Documentos PDF reales descargables y previsualizables** (cédula LexNET simulada, carta de despido, informe de brecha RGPD, contrato de licencia, informe pericial y admisión de recurso).
- **Notificaciones precargadas** en el buzón LexNET y DEHú con sus PDFs asociados.
- **Comunicaciones registradas**, tareas/plazos procesales y señalamientos.
- **Facturas emitidas y gastos deducibles** con desglose fiscal y cadena criptográfica Veri\*factu verificada.

**Prueba rápida de conflicto de intereses:** accede a *Conflictos* y busca `Inmobiliaria Triana Norte` o `Constructora Alcosa` para comprobar la alerta instantánea con enlace directo al expediente afectado.

---

## Funcionalidades implementadas

1. **Autenticación y sesiones seguras**
   - Inicio de sesión y registro con contraseñas cifradas en servidor (`scrypt` + salt aleatorio).
   - Sesiones persistidas en SQLite mediante cookie `HttpOnly` y soporte de cabecera `Authorization: Bearer`.
   - Cierre de sesión, control de usuarios activos/desactivados y actualización de último acceso.

2. **Panel principal (Inicio)**
   - Resumen diario con expedientes activos, plazos próximos y vencidos, documentos archivados y facturación pendiente/cobrada.
   - Accesos rápidos para comprobar conflictos, crear cliente o abrir nuevo expediente.
   - Listados de próximos señalamientos, facturas pendientes, documentos recientes y actividad de bitácora.

3. **Asistente inteligente del despacho**
   - Chat conectado en tiempo real a los datos reales de clientes, expedientes, agenda, llamadas y facturación.
   - Historial privado de conversaciones por usuario.
   - Opción para citar fuentes oficiales externas (BOE / AEAT) y enlaces directos a los clientes o expedientes mencionados.
   - Propuesta estructurada para crear nuevos plazos en la agenda con confirmación en un clic.

4. **Clientes e importación masiva**
   - Alta, edición, búsqueda instantánea, filtros por tipo (particular/empresa) y eliminación protegida (no permite borrar clientes con facturas emitidas).
   - Detección automática de conflictos de intereses durante el alta.
   - **Importación desde CSV y Excel (`.xlsx`)** con mapeo y validación de columnas tanto para clientes como para expedientes.
   - Ficha integral con pestañas de *Resumen*, *Comunicaciones*, *Facturas* y *Portal del cliente*.

5. **Portal privado del cliente**
   - Generación de enlaces seguros con caducidad configurable (7, 30, 90 o 180 días) y revocación inmediata.
   - El token nunca se almacena en claro: solo se guarda su huella `SHA-256` en la base de datos.
   - Control granular de visibilidad para decidir qué documentos se comparten con el cliente.
   - Vista aislada y responsive donde el cliente consulta sus expedientes, previsualiza o descarga documentos compartidos, revisa facturas y envía mensajes al despacho.

6. **Comunicaciones y marcador flotante**
   - Registro unificado de llamadas, correos y notas vinculadas a cliente y expediente.
   - Marcador flotante para lanzar llamadas (`tel:`), registrar duración/notas y **transcripción y resumen de audio** en servidor.

7. **Control de conflicto de intereses**
   - Módulo dedicado para contrastar nombres, razones sociales, NIF/CIF, personas de contacto, partes contrarias y letrados contrarios frente a todo el histórico del despacho antes de aceptar un asunto.

8. **Expedientes**
   - Gestión completa con ficha procesal, filtros por jurisdicción y estado, e importación masiva CSV/Excel.
   - Cuatro pestañas integradas: *Resumen y bitácora*, *Documentos e IA*, *Plazos y tareas* y *Facturación*.

9. **Buzón LexNET y DEHú**
   - Subida y procesado de notificaciones en formato **PDF** y paquetes **ZIP** (extracción automática de adjuntos).
   - Diferenciación entre **cómputo procesal** (excluye sábados, domingos, festivos y agosto según art. 130.2 LEC) y **cómputo administrativo** (agosto hábil según Ley 39/2015).
   - Extracción asistida de datos (asunto, organismo emisor, referencia, plazo y vencimiento), vinculación a cliente/expediente, vista previa PDF y archivo con creación del plazo en agenda en un clic.

10. **Archivo documental y análisis automático**
    - Subida de archivos (`PDF`, `TXT`, `MD`, `CSV`, `PNG`, `JPG`, `WEBP`, `DOC`, `DOCX`, máx. 15 MB) asociados a cliente y expediente.
    - Visor PDF integrado (`pdfjs-dist` sobre `<canvas>`) y descarga directa.
    - Análisis automático de documentos: resumen ejecutivo, clasificación documental, partes y datos clave detectados, riesgos, próximos pasos y fechas/plazos límite añadibles a la agenda en un clic.

11. **Agenda, tablero Kanban y calculadora de plazos**
    - Vista de tablero (*Pendientes*, *En curso*, *Completadas*) y vista cronológica.
    - Calculadora determinista de días hábiles en España (fines de semana, festivos nacionales, festivos de Andalucía, festivo local de Sevilla y opción de agosto inhábil civil).

12. **Facturación (IVA / IRPF) e integridad Veri\*factu**
    - Líneas diferenciadas de *honorarios* (sujetos a IVA e IRPF) y *suplidos* (exentos), con descuento de provisiones previas y recálculo estricto en servidor.
    - Gestión de estados (*Borrador*, *Emitida*, *Cobrada*, *Vencida*) y vista preparada para impresión o exportación a PDF.
    - Encadenamiento criptográfico `SHA-256` entre facturas emitidas y generación de **código QR** verificable imprimible en cada minuta.

13. **Fiscal, AEAT y sedes oficiales**
    - Previsión interna trimestral y anual de los **Modelos 303** (IVA), **130** (IRPF), **111** (retenciones) y **347** (operaciones con terceros > 3.005,06 €).
    - Registro de **gastos deducibles** manualmente o mediante lectura OCR automática desde PDF/imagen de factura recibida.
    - Verificación de la cadena de integridad Veri\*factu.
    - Calendario fiscal anual con opción de agendar cada vencimiento en un clic y exportación de datos en **CSV** y **JSON**.
    - Directorio de acceso directo a **7 sedes y portales oficiales**: AEAT, LexNET, DEHú, TGSS, BOE, CENDOJ y Carpeta Ciudadana. *(LegalHub no almacena certificados digitales personales ni presenta declaraciones de forma autónoma.)*

14. **Equipo, roles (RBAC) y registro de auditoría**
    - Gestión de miembros del despacho con permisos por rol (`socio`, `abogado`, etc.) aplicados en backend.
    - Activación/desactivación de cuentas y registro inmutable de acciones sensibles (accesos, cambios de rol, portal del cliente, importaciones, fiscalidad, expedientes y buzón) con búsqueda y filtrado por módulo.

15. **Búsqueda global y diseño responsive**
    - Buscador instantáneo accesible con `⌘K` / `Ctrl+K` desde cualquier pantalla.
    - **Modo claro principal por defecto** (paleta marfil cálido, tipografía azul marino y acentos en latón/ámbar) con **modo oscuro opcional** y tipografías `Fraunces`, `Plus Jakarta Sans` e `IBM Plex Mono` (`tabular-nums`).
    - Interfaz adaptada a escritorio, tablet y teléfono móvil (cajón lateral responsive, rejillas adaptables y tablas con desplazamiento interno).

---

## Arquitectura y organización

```text
├── server.ts                    # Servidor Express + Vite (dev) / estáticos (prod) y API REST
├── server/
│   ├── db.ts                    # Esquema SQLite (WAL), migraciones idempotentes, scrypt y seed ficticio
│   ├── fiscal.ts                # Cálculos AEAT, calendario fiscal, validación NIF/CIF, Veri*factu y sedes
│   ├── gemini.ts                # Integración servidor @google/genai (asistente, documentos, buzón, OCR y audio)
│   └── routes_despachator.ts    # Rutas RBAC de asistente, LexNET/DEHú, fiscal, equipo, importación y portal
├── src/
│   ├── App.tsx                  # Shell principal, navegación lateral/móvil, tema dual y enrutado del portal
│   ├── index.css                # Tokens de tema claro/oscuro, tipografía y animaciones
│   ├── types.ts                 # Tipos TypeScript compartidos
│   ├── lib/
│   │   ├── api.ts               # Cliente HTTP con cookie/Bearer
│   │   ├── deadlines.ts         # Calculadora determinista de plazos procesales
│   │   └── format.ts            # Formateo de divisas, fechas y etiquetas
│   └── components/              # Vistas y componentes modulares (23 archivos)
├── data/                        # Base de datos SQLite local (excluida de Git)
└── uploads/                     # Archivos subidos y PDFs generados (excluida de Git)
```

### Stack tecnológico principal
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `pdfjs-dist`.
- **Backend:** Node.js, Express, TypeScript, `better-sqlite3` (modo WAL y claves foráneas activas), `multer`, `adm-zip`, `xlsx`, `pdf-lib`, `qrcode`.
- **Inteligencia artificial (`@google/genai`):** integrada exclusivamente en el servidor mediante `GEMINI_API_KEY` (detalle en la siguiente sección).

---

## Uso de inteligencia artificial (en la aplicación y en el desarrollo)

### 1. IA interna de la aplicación (en tiempo de ejecución)
Todas las llamadas a modelos se realizan únicamente desde el backend (`server/gemini.ts`) usando el SDK oficial **`@google/genai`** con salida JSON estructurada (`response_format`), sin almacenar claves ni exponerlas al cliente:

- **Asistente del despacho (`gemini-helium`):** responde preguntas en lenguaje natural sobre clientes, expedientes, agenda, llamadas y facturación reales guardados en SQLite, con citas navegables y opción de contrastar fuentes oficiales (BOE / AEAT). Puede proponer altas de plazos en la agenda que requieren confirmación explícita en un clic.
- **Análisis documental (`gemini-helium`):** procesa archivos subidos (`PDF`, imágenes y texto) para generar resumen ejecutivo, clasificación documental, partes implicadas, riesgos, próximos pasos y fechas límite accionables.
- **Extracción en buzón LexNET y DEHú (`gemini-helium`):** extrae asunto, organismo emisor, referencia, plazo y datos relevantes de notificaciones judiciales o administrativas importadas en PDF o ZIP.
- **Lectura OCR de gastos deducibles (`gemini-helium`):** identifica emisor, NIF/CIF, número de factura, fecha, categoría, base imponible, IVA e IRPF a partir de facturas recibidas en PDF o imagen.
- **Transcripción de llamadas (`gemini-3.5-transcribe`):** convierte audio de llamadas en texto y genera un resumen para la ficha de comunicaciones.
- **Límite deliberado entre IA y lógica exacta:** el cómputo de días hábiles (art. 130.2 LEC y Ley 39/2015), la validación de NIF/CIF, el cálculo de impuestos y modelos AEAT (303, 130, 111, 347) y el encadenamiento criptográfico `SHA-256` de Veri\*factu se ejecutan mediante código TypeScript determinista y auditable, nunca delegados al modelo. Si falta `GEMINI_API_KEY` o la API falla, la interfaz avisa con claridad sin inventar resultados.

### 2. Herramientas de IA utilizadas en el desarrollo
Durante la construcción del proyecto se ha empleado asistencia de **modelos de lenguaje de Gemini** como apoyo de ingeniería de software en todo el ciclo de desarrollo:

- **Diseño de arquitectura y modelo de datos:** estructuración de la separación entre frontend (`React/Vite`), backend (`Express/TypeScript`), esquema relacional `SQLite`, control de permisos por rol (RBAC) y diseño de la API REST.
- **Implementación y refactorización de código:** aceleración en la creación de componentes modulares en React y Tailwind CSS v4, endpoints protegidos en servidor, importador CSV/Excel, generación de datos y PDFs ficticios de prueba (`pdf-lib`) y ajustes de diseño responsive para móvil.
- **Revisión técnica y depuración:** comprobación de tipos TypeScript, detección y corrección de errores de compilación, auditoría de validaciones de seguridad básica (consultas parametrizadas, confinamiento de subidas en `uploads/`, hashes `scrypt`/`SHA-256`) y verificación de coherencia entre frontend y backend.
- **Documentación:** redacción y actualización de este `README.md` y organización de la guía de arranque local.

---

## Medidas de seguridad aplicadas

- `GEMINI_API_KEY` se lee exclusivamente en el servidor (`process.env`) y nunca se expone al navegador.
- Contraseñas cifradas con `scrypt` y salt aleatorio; tokens de portal de clientes almacenados solo como hash `SHA-256`.
- Consultas SQLite parametrizadas en todo el backend.
- Validación de extensión, tipo MIME y tamaño en subidas de archivos, renombrado con UUID y comprobación de ruta dentro de `uploads/` antes de servir cualquier binario.
- Recálculo obligatorio de totales fiscales y de facturación en el servidor.
- Control de acceso por rol (RBAC), sesiones verificadas y trazabilidad en el registro de auditoría.
- Exclusión de `.env*`, `data/` y `uploads/` en `.gitignore` para evitar filtrar claves o datos locales.

---

## Variables de entorno y arranque local

Copia `.env.example` a `.env` y define las variables necesarias:

```env
GEMINI_API_KEY="tu_clave_de_gemini"
APP_URL="http://localhost:3000"
DEMO_USER_EMAIL="prueba@legal.com"
DEMO_USER_PASSWORD="legal1234"
```

```bash
npm install
npm run dev      # Inicia Express + Vite en http://localhost:3000
npm run lint     # Comprobación de tipos TypeScript (tsc --noEmit)
npm run build    # Compila el frontend en dist/
npm start        # Arranca el servidor en producción
```

*(Sin `GEMINI_API_KEY`, el resto del CRM funciona con normalidad y las acciones que requieren IA muestran un aviso claro sin inventar datos.)*

---

## Mejoras previstas con más tiempo

- **Correo bidireccional real (IMAP/SMTP o OAuth):** sincronización de bandejas Gmail/Outlook para vincular hilos directamente a cada expediente.
- **Presentación telemática oficial:** integración opcional con pasarelas homologadas que gestionen certificados digitales externos para remitir modelos AEAT y registros Veri\*factu.
- **Redacción guiada y plantillas `.docx`:** generación de hojas de encargo, burofax y escritos pre-rellenados con datos del asunto.
- **Arquitectura multi-despacho y PostgreSQL:** migración de SQLite a base de datos relacional escalable, almacenamiento de objetos cifrado y aislamiento por organización.
- **Pruebas automatizadas E2E y firma electrónica avanzada:** cobertura automatizada de flujos críticos y solicitud de firma de presupuestos desde el portal del cliente.
- **Integración con Claude, ChatGPT o cualquier IA externa mediante MCP (Model Context Protocol):** exposición controlada de un servidor MCP con permisos RBAC y auditoría para consultar clientes, expedientes, plazos y documentos (o proponer tareas confirmables) directamente desde asistentes externos compatibles.
