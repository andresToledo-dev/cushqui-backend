# MEMORY.md - Cushqui Backend

## Estado actual
- **Tests**: unitarios 300/300 ✅ · e2e 121/121 ✅ (2026-12-17). En dev conviven `test@roto.com` y el seed `test@cushqui.local` (ADMIN) + usuarios de e2e
- Repo en GitHub (`main` producción en Vercel región `dub1`, `dev` por defecto). Producción: `https://cushqui-backend.vercel.app`
- Importación Excel en dev completada (`test@roto.com`, luego con datos de prueba). **Carga en producción** (`--prod`, fusionado en `main`): pendiente de que el usuario se registre en la app y lance `npm run import:prod:execute` (~40 min estimados). Tras fusionar la rama de invitaciones, antes: `npm run invite:admin:prod <email>` y registrarse con ese código
- Fusionados en `dev`/`main`: invitaciones, `NOTIFICATION`, token de integración SHA256, e2e con cuentas propias, `expenseWords`/`incomeWords` por integración NOTIFICATION (obligatorias; ambas listas → N/A). Frontend: pedir y editar las dos listas
- `feature/interface-chages` fusionada en `dev` y `main` (PR #23, #24): visibilidad de cuentas, `CLOSING`, convertir en transferencia. Frontend: leer y editar `visibleInList`/`balanceVisible`; mostrar `CLOSING`; botón "Es una transferencia"
- `fix/import-events-numbers` (PR #25, #26) y `feat/changes-stadistics` (PR #27, #28; `GET /statistics/overview`) fusionadas en `dev` y `main`. **Rama actual `feat/chages-stadistics`**: desglose `accounts`, scripts de respaldo/copia y meses que empiezan el día de cobro (`monthStartDay`). Seguimiento en `docs/feat/chages-stadistics/Following.md`. En discusión: préstamos (propuesta: cuenta de tipo `LOAN` + transferencias). Ideas aplazadas en `docs/pending.md` (local)
- Pendiente: decidir la estrategia de e2e (propuesta: BD de test aparte + usuario propio por suite)

## Decisiones y porque

| Decisión | Razón |
|----------|-------|
| Un único `balance` + tabla `account_movements` (OPENING/ADJUSTMENT/TRANSFER) | `transactions` = solo INCOME/EXPENSE; cada cambio de saldo deja rastro para encontrar discrepancias con el banco. |
| Solo TRANSFER editable, sin registro de la edición | Pedido explícito del usuario. |
| Deploy prod por GitHub Action al merge a `main` (migrar → desplegar), solo desde `main` | Migraciones antes que el código; Vercel con `git.deploymentEnabled: false`. |
| Vercel: `api/index.js` → `dist/serverless.js`; `.vercelignore` NO excluye `dist`/`node_modules` | El deploy `--prebuilt` subía la función sin `dist/`. |
| `openingDate` (POST /accounts) y `date` (POST /accounts/:id/adjustments) opcionales | Importar historial sin perder fechas; elegido por el usuario frente a usar la fecha de hoy. |
| Import: fechas sin hora → 12:00 UTC + 1 s por operación del día | Evita cambiar de día por zona horaria, conserva el orden y hace única cada operación (verificación de fallos ambiguos). |
| Import: orden en el día OPENING → INCOME → TRANSFER → EXPENSE → ADJUSTMENT; mismo tipo por fila descendente | Las hojas listan lo más nuevo primero; maximiza saldo para transferencias (la API las rechaza sin fondos). |
| Import: subcategoría de Prestamos solo si el comentario empieza por `Nombre:` | Regla del usuario; el resto queda en Prestamos sin subcategoría. Cuenta `Bitcoin Uphold` (nombre del Excel). |
| `Category.type` reutiliza `TransactionType`; subcategorías heredan el tipo | Comparación directa con el tipo de la transacción; una subcategoría nunca puede diferir del padre. |
| Migración divide categorías usadas por gastos e ingresos (Cortes, Otros, Inversion) en dos | Elegido por el usuario: no deja transacciones con categoría de otro tipo. Aborta si queda alguna incoherencia. |
| Import manual: tipo explícito (`type`), nuevo `IntegrationType.MANUAL`, cuenta por `accountId` o `accountName` | Elegido por el usuario. Cada token solo vale para su endpoint (403). Sin `externalId` no se deduplica. |
| `NOTIFICATION` en lugar de `SHORTCUT` | Pedido del usuario: los dos tipos los usa el atajo; el nombre describe lo que envía (texto de la notificación). |
| Sin categorías globales; categorías base por usuario al registrarse | Pedido del usuario: cada uno edita/borra las suyas. Los nombres coinciden con el mapeo del Excel: la importación las reutiliza. |
| Palabras de gasto/ingreso por integración, obligatorias (máx. 5 frases, 4 palabras, 15 caracteres); mensaje con palabras de ambas listas → N/A | Elegido por el usuario: cada banco escribe distinto. Importe y comercio sin cambios para no romper la fingerprint. |
| Token de integración en SHA256 (no bcrypt) | Es aleatorio de 256 bits: no necesita hash lento y permite buscarlo por índice. Tokens antiguos de prod sin uso (confirmado por el usuario). |
| Registro por invitación: códigos en BD (hash SHA256, un uso, 7 días, email opcional), admin por `User.role` | Elegido por el usuario. Código validado antes que el email (no revela emails); ADMIN solo vía script (bootstrap). |
| Editar transacción: se valida el resultado final (tipo + categoría) y el saldo se revierte y reaplica | Pedido del usuario: gasto 20 → ingreso 20 lleva el saldo de 60 a 100. |
| Cerrar cuenta solo con saldo 0 y `CLOSING`; sin historial, borrado real; cierre definitivo (`isActive` fuera de `PATCH`) | Elegido por el usuario. Una cuenta cerrada no admite cambios de saldo, para que siga en 0. Las inactivas antiguas no tienen `CLOSING`; las que conservan saldo se dejan a 0 con `accounts:settle:*` (2026-12-13: 26 ajustadas en dev, 0 en prod). |
| Convertir transacción en `TRANSFER` por acción explícita (`convert-to-transfer`), con una o las dos notificaciones | Elegido por el usuario. Automático daría falsos positivos; una categoría seguiría contando como gasto. Sin deshacer: los movimientos no se borran. |
| Importe de notificación: el último separador decide (1–2 cifras decimales, 3+ miles); `€`/`EUR` antes o después | Revolut envió `1.190 €` y se guardó 1.19. Las palabras del usuario clasifican; el importe debe salir de cualquier formato. `DECIMAL(19,4)` se mantiene (redondeo solo al mostrar). |
| Historial por rama en `docs/<rama>/Following.md` (sin versionar) y commits `TXX` al aprobar cada tarea | Pedido del usuario: `MEMORY.md` es global; `Following.md` guía los cambios de una rama hasta cerrarla. Regla en `AGENTS.md`. |
| `GET /statistics/overview`: saldos hacia atrás desde el actual, agregado en SQL, con cuentas cerradas | Contrato del usuario: el frontend calculaba mal el saldo inicial sin transferencias, ajustes ni aperturas. Sin índice nuevo: un año con comparación tarda ~0,4 s en dev. |

## Errores a evitar
- Al cambiar de rama o tras un merge con cambios en `schema.prisma`: parar `start:dev` y `npx prisma generate` (un generate con EPERM deja tipos viejos → errores de compilación). El seed de una rama vieja falla contra la BD migrada (categorías `userId` null).
- **Nunca `vercel build` en el proyecto local**: corre `npm ci` y borró `node_modules`. Si hace falta, en una copia (`git archive` a `%TEMP%`).
- Reglas de saldo/movimientos, ambientes, importación, defaults en DTOs y migraciones → en `AGENTS.md`.
- Antes de cada commit: buscar secretos (`git grep`). `scripts/imports/` y `scripts/import.env` nunca se versionan.
- e2e que comprueban saldos: cada suite crea su propia cuenta (`createTestAccount`) y la desactiva al final; nunca usar las cuentas del seed (en paralelo se pisaban los saldos). Las integraciones creadas se borran en `afterAll` (`deleteIntegrations`).
- Variables de Vercel: revisar nombre ≠ valor (`API_PREFIX` tenía el valor `API_PREFIX` → todas las rutas 404).
- `POST /auth/refresh`: el DTO exigía UUID y el token es JWT (toda renovación daba 400 y la app cerraba sesión a los 15 min). Corregido con `@IsJWT()` en rama `fix/refresh-token-jwt`

## Proximos pasos
- [ ] Importación real tras corregir el Excel (simulación sin errores primero)
- [ ] e2e independientes del seed
- [ ] `GET /accounts/:id/reconciliation`