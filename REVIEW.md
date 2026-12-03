# Revisión previa a la instalación

Tres revisiones independientes en procesos separados de Pi, sin cargar esta extensión. Mismo proveedor/modelo configurado en la sesión coordinadora, con contexto de revisión independiente. Ningún revisor modificó el código ni instaló el paquete.

## Ronda 1: BLOCKED

Cinco hallazgos reproducidos y corregidos:

1. Aprobaciones que podían escribir después de cerrar/cambiar sesión: cancelación de diálogos y comprobación de generación tras confirmar y dentro de la cola nativa de archivos.
2. Texto generado de una skill que podía contaminar la cola de propuestas: validación del archivo completo antes de persistir.
3. Surrogates UTF-16 aislados que impedían deshacer: rechazo de cadenas Unicode mal formadas.
4. BOM eliminado al decodificar, rompiendo la exactitud de la copia original: decodificación que conserva el BOM y validación que lo rechaza sin modificar el archivo.
5. Skills de la raíz invisibles al iniciar Pi en un subdirectorio: contribución mediante `resources_discover`.

## Ronda 2: BLOCKED

Los cinco casos anteriores quedaron resueltos. Se encontró un sexto: la confianza implícita de un subdirectorio sin recursos podía autorizar indebidamente skills de la raíz.

Corrección: memoria y skills comparten una política que exige confianza guardada que cubra la raíz, o la confianza nativa de una sesión iniciada en la propia raíz cuando hay recursos protegidos. La confianza implícita de subdirectorios y de raíces con solo `.pi/memory` no basta. Se verifica también al proponer escrituras de proyecto.

## Ronda 3: SHIP

Resultado del revisor:

> All six earlier blockers are resolved. Native Pi API reproductions confirm the shared memory/skill trust policy fails closed for nested implicit trust and memory-only root implicit trust.
>
> npm run check: passed. npm test: all 33 passed. Native trust-policy and lifecycle reproductions: passed. No new concrete blocking bugs found.

También se comprobó la carga real con el CLI de Pi en modo JSON, sin conexión, sin credenciales ni llamadas al modelo: `/learn pending` terminó con código 0 y sin stderr.

Los informes completos de esta ejecución están en `/tmp/pi-learn-independent-review.txt`, `/tmp/pi-learn-independent-review-2.txt` y `/tmp/pi-learn-independent-review-3.txt`. Los seis fallos de la auditoría original de Hermes se evitan mediante las restricciones y pruebas documentadas en README.md; no se ha modificado Hermes.

Límites aceptados: no es un sandbox del sistema operativo; detección heurística de secretos; revisión semántica humana obligatoria; una propuesta/un archivo; mantenimiento manual de memoria llena; historial sin purga automática; cancelación física dependiente del proveedor. No se hicieron pruebas end-to-end con modelos reales para el revisor automático ni pruebas en Windows.
