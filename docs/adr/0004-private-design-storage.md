# ADR 0004 · Coordinación de diseños privados

## Problema

Un borrador debe asociar archivos privados con un máximo de cinco diseños. PostgreSQL y Storage tienen límites transaccionales distintos y la pérdida de una respuesta no permite determinar por sí sola si una subida terminó.

## Alternativas

- Permitir subida directa del cliente a una ruta reservada y luego solicitar su confirmación.
- Coordinar todas las mutaciones de archivos desde una Edge Function y usar RPC restringidas para los estados persistentes.
- Incorporar procesamiento asíncrono con una cola y un trabajador independiente.

## Decisión

La Edge Function verifica la identidad de Auth, limita el tamaño, decodifica los bytes y coordina las operaciones de Storage. Las RPC de servidor bloquean el proyecto, asignan posiciones y rutas, y utilizan leases con vencimiento para impedir confirmaciones obsoletas. La lectura autorizada se realiza mediante Storage RLS y el JWT del usuario. El descarte queda señalizado hasta retirar los objetos físicos, con tombstones y reconciliación manual. Las RPC requieren `SECURITY DEFINER` porque las escrituras directas de clientes y del propio rol de servicio están revocadas en las tablas de diseños.

## Consecuencias

- Se reutilizan Supabase y las restricciones relacionales, con una dependencia de decodificación WASM fijada dentro de la Edge Function.
- Un fallo intermedio puede dejar una reserva o una eliminación recuperable. Se conserva el espacio ocupado hasta comprobar el estado físico.
- Las descargas requieren sesión y el estado confirmado. La política de operación de Storage impide emitir URLs firmadas desde el cliente.
- La expiración se evalúa al reconciliar. Los fallos que superen la cuarentena y la pérdida definitiva de una sesión requieren intervención administrativa futura. La limpieza automática podrá añadirse después de revisar esta fase.
- El análisis anterior mantiene su bucket. La integración del asistente consume el protocolo mediante `designService` y el coordinador de borradores, conservando los estados de recuperación.
