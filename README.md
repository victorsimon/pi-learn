# pi-learn

Memoria y skills aprendidas para Pi 1.5, con aprobación manual por defecto y autoaprobación opcional. Extensión local en TypeScript, sin dependencias adicionales en ejecución.

## Instalación

```sh
pi install /Users/vsimon/dev/pi-learn
```

Después, `/reload` en una sesión abierta. Para desinstalar: `pi remove /Users/vsimon/dev/pi-learn` y `/reload`. Desinstalar no borra tus recuerdos, skills ni propuestas.

## Uso

El agente puede llamar a **`learn`** para proponer un hecho duradero o un procedimiento reutilizable. Por defecto, la herramienta NO aplica cambios; con autoaprobación habilitada, guarda las propuestas válidas sin pedir confirmación. Exige una cita literal de la conversación como procedencia; una cita no garantiza que la conclusión sea correcta.

```text
/learn pending          Listar propuestas pendientes de este proyecto y las globales
/learn diff ID          Ver archivos completos antes/después, motivo y procedencia
/learn approve ID       Mostrar el mismo cambio, pedir confirmación y aplicar
/learn reject ID        Descartar una propuesta pendiente
/learn undo ID          Confirmar y deshacer una aplicación si no hay cambios posteriores
/learn review           Revisar lo nuevo de la rama activa de la conversación
/learn auto off         Desactivar revisión automática para esta sesión
/learn auto on          Reactivarla
/learn approval auto    Guardar nuevas memorias y skills sin confirmación
/learn approval manual  Volver a exigir aprobación manual (valor por defecto)
```

Después de `/learn approve ID` o `/learn undo ID`, se recargan los recursos de Pi. El comando `diff` muestra ambas versiones completas en lugar de un resumen que pueda ocultar una reescritura. Estos dos comandos requieren confirmación interactiva; en modo sin interfaz se rechazan.

### Autoaprobación de memorias y skills

Ejecuta `/learn approval auto` para aplicar automáticamente las nuevas propuestas de `learn` y del revisor, tanto memorias como skills (incluidas actualizaciones). No aplica propuestas pendientes anteriores por sí solo. `/learn approval manual` vuelve al comportamiento original; `/learn auto on|off` solo controla cuándo se lanza el revisor, no la aprobación.

La política se conserva en la rama activa al recargar/reanudar y se hereda al bifurcar esa rama; una sesión nueva empieza en modo manual. El inicio de sesión indica la política activa. La autoaprobación guarda los archivos y muestra sus IDs, pero no recarga Pi durante un turno: usa `/reload` para cargar la memoria y descubrir skills nuevas o actualizadas. No modifica una instantánea de memoria ya cargada. `/learn diff ID` permite inspeccionar una aplicación y `/learn undo ID` sigue exigiendo confirmación interactiva. El comando explícito `/learn approve ID` también mantiene su confirmación.

Se conservan la validación de contenido y procedencia, la confianza del proyecto, los límites, los bloqueos, las comprobaciones de versiones y las copias para deshacer. **Estas protecciones no garantizan que lo aprendido sea correcto ni detectan toda inyección de instrucciones.** La autoaprobación puede persistir información sensible o instrucciones maliciosas y reescribir skills aprendidas sin revisión humana; úsala solo si aceptas ese riesgo.

### Revisión automática

En la TUI, cada diez peticiones del usuario, al llegar a `agent_settled`, se lanza una llamada independiente al **mismo modelo/proveedor seleccionado en Pi**. No tiene herramientas y solo genera propuestas: cero a tres. La extensión las aplica únicamente si la autoaprobación está habilitada. Se solicita cancelación al empezar otro turno, navegar de rama o cerrar/cambiar sesión. Las respuestas tardías no se aceptan; detener físicamente la llamada depende de que el proveedor respete la señal de cancelación. Las aprobaciones abiertas o en espera de la cola tampoco pueden escribir después de un cambio de sesión.

El análisis incluye texto reciente del usuario, respuestas y resultados de herramientas; no incluye razonamiento interno, imágenes ni argumentos de herramientas. Se limita a aproximadamente 20.000 caracteres de conversación, 16.000 de skills y la pequeña memoria vigente; la salida tiene un máximo de 4.000 tokens y se solicita cancelación a los 60 segundos. El consumo se registra como entrada de sesión `learn-review-usage`; no se añade automáticamente al contador de uso nativo de Pi.

**Tiene coste y vuelve a enviar ese texto al proveedor seleccionado.** Un escáner básico excluye textos con patrones reconocibles de secretos, pero no detecta todos los secretos ni todos los datos personales. Usa `/learn auto off` en conversaciones sensibles; el análisis manual tiene la misma política de envío. La preferencia on/off se conserva en la rama de la sesión al recargar/reanudar.

Una revisión no garantiza que se haya aprendido algo correcto. Se prefieren propuestas vacías frente a inventar preferencias o guardar procedimientos sin verificar. En modo manual, revisa antes de aprobar; en modo automático, inspecciona lo guardado y deshaz lo incorrecto.

## Archivos y ámbitos

`AGENT_DIR` es el directorio de configuración de Pi (`~/.pi/agent` por defecto; respeta `PI_CODING_AGENT_DIR`).

| Contenido | Ubicación |
|---|---|
| Preferencias generales explícitas | `AGENT_DIR/memory/USER.md` |
| Hechos generales | `AGENT_DIR/memory/MEMORY.md` |
| Hechos del proyecto | `<raíz-repo>/.pi/memory/MEMORY.md` |
| Skills generales aprendidas | `AGENT_DIR/skills/learned/learned-<nombre>/SKILL.md` |
| Skills aprendidas del proyecto | `<raíz-repo>/.pi/skills/learned/learned-<nombre>/SKILL.md` |
| Propuestas y copias originales para deshacer | `AGENT_DIR/learn/proposals/<id>.json` |
| Bloqueos entre procesos | `AGENT_DIR/learn/locks/<huella>.lock` |

La raíz es el repositorio Git más cercano; fuera de uno se usa el directorio de trabajo inicial. Los datos de proyecto exigen una decisión de confianza que cubra esa raíz: una decisión guardada para la raíz/ancestro, o la confianza de la sesión iniciada en la propia raíz cuando Pi detectó recursos protegidos. La confianza implícita de una subcarpeta sin recursos NO autoriza cargar archivos de sus ancestros. En caso de duda se bloquea: ejecuta `/trust` desde la raíz del repositorio y después `/reload`. Esto también protege repositorios que solo tengan `.pi/memory`, que Pi no reconoce por sí solo como recurso protegido. Las propuestas de otro proyecto no se aplican desde el actual. Los hechos específicos de un repositorio deben proponerse con ámbito `project`; el código no puede inferir infaliblemente ese ámbito.

La memoria se carga como instantánea al iniciar o recargar la sesión, no se reescribe el prompt en cada turno. `MEMORY.md` admite 2.200 caracteres por ámbito y `USER.md` 1.375. Las propuestas de memoria añaden un hecho, no reescriben ni eliminan los existentes; si se llena, hace falta mantenimiento manual consciente. Las skills usan el formato nativo de Pi y se cargan según relevancia o con `/skill:learned-<nombre>`.

**`skills/learned/` queda reservado para esta extensión.** No metas ahí skills instaladas o escritas a mano que no quieras que puedan recibir propuestas de reescritura. No se modifican skills de otros directorios. Para actualizar una skill existente, `learn` requiere `previous` con el `SKILL.md` completo y exacto; el revisor recibe una instantánea y no puede actualizar versiones que no ha visto.

## Protecciones tomadas de la auditoría de Hermes

1. **Sin borrado indirecto:** no hay `delete`, `remove_file`, rutas arbitrarias ni archivos de soporte. Solo `undo`, confirmado por una persona, puede retirar el archivo que esa aplicación creó.
2. **Sin lotes parcialmente aplicados:** una propuesta afecta a un único archivo. Escritura por archivo temporal y renombrado; se conserva antes un registro recuperable con las versiones completas.
3. **Sin alias de bloqueo:** identidad por ruta absoluta bajo raíces canónicas; no se aceptan symlinks en los descendientes gestionados. Cola nativa de Pi más bloqueo exclusivo entre procesos para aprobar/deshacer.
4. **Vista previa fiel:** la aprobación manual muestra exactamente los mismos bytes antes/después que se aplicarán; también se fija la versión de la propuesta. La autoaprobación conserva las mismas versiones completas para inspección posterior.
5. **Sin sobrescritura de versiones posteriores:** se verifica la huella original bajo el bloqueo. Deshacer también rechaza archivos modificados después.
6. **Sin excepción `[BLOCKED:]`:** todo el texto de memoria se escanea al guardar y cargar, sin prefijos que permitan saltárselo. Un archivo corrupto o sobredimensionado no se inyecta silenciosamente.

Esto protege las operaciones de la extensión, **no es una caja de aislamiento**: el agente principal sigue teniendo las herramientas `bash`, `write` y `edit`, y otros procesos de tu usuario pueden modificar archivos. Los escritores externos que no respeten los bloqueos no quedan coordinados entre procesos. La cola nativa sí coordina nuestras aprobaciones con las herramientas estándar dentro del proceso de Pi.

No se borran automáticamente bloqueos por antigüedad. Si Pi muere durante una aplicación, el error indica el archivo `.lock`: comprueba que el PID registrado ya no está ejecutando esa operación antes de retirarlo. Un registro `prepared` conserva el original: vuelve a inspeccionarlo y aprobar para completar/confirmar la aplicación, o usa `undo` para restaurar el original cuando corresponda.

Las propuestas pendientes idénticas se reutilizan. Se aceptan hasta 100 propuestas pendientes visibles por proyecto; el historial y las copias para deshacer se conservan, sin purga automática. Los archivos se crean con permisos privados `0600`; los directorios nuevos, `0700`.

## Desarrollo y pruebas

Requiere Node con ejecución nativa de TypeScript (22.19+), Pi 1.5 y TypeScript para comprobar tipos. Pi proporciona `typebox` y sus paquetes en ejecución.

```sh
npm install --ignore-scripts
npm run check
npm test
```

Las pruebas usan directorios temporales, el cargador/cola nativos de Pi y respuestas simuladas; no usan credenciales, modelos reales ni tu memoria. La review independiente del código sí usa un proceso separado de Pi con el proveedor configurado. Incluyen concurrencia entre procesos, conflictos de versiones, recuperación de interrupciones, symlinks, aislamiento de proyectos, cancelación del revisor, aprobación y comprobaciones de los seis fallos auditados.

No se portó código de Hermes. No hay base vectorial, Honcho, búsqueda global de sesiones ni consolidación autónoma.
