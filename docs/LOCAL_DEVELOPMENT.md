# Entorno local de InWU 2.0

El entorno de pruebas utiliza Ubuntu en WSL 2, Docker Engine 29.9.3 y Supabase CLI 3.7.0. Los contenedores y sus datos son locales al proyecto `inwu`. La CLI se instaló en `~/.local/bin/supabase` sin sudo, desde la [versión oficial estable](https://github.com/supabase/cli/releases/tag/v3.7.0), con el SHA-256 publicado para Linux AMD64 verificado:

```text
d2e87eaf79f96dce47c3fbfb116e0e83afdd8d4bc8c5ef83261d4eb074e6b3c1
```

## Iniciar

Desde PowerShell, abre Ubuntu en el directorio del repositorio:

```powershell
wsl.exe -d Ubuntu --cd /mnt/c/Users/LENOVO/Downloads/SupabaseProject
```

El repositorio compartido entre Windows y WSL utiliza `git config --local core.autocrlf true`, tal como se configuró al preparar el entorno. Los archivos SQL se leen directamente con PostgreSQL. Para ejecutar scripts de Bash versionados desde este checkout, se normaliza su salto de línea al leerlos.

En Ubuntu:

```bash
export PATH="$HOME/.local/bin:$PATH"
docker version
supabase --version
supabase start -x studio,logflare,vector,mailpit,imgproxy,supavisor
```

Se excluyen servicios opcionales para reducir consumo de memoria. El entorno incluye PostgreSQL, Auth, Storage, PostgREST, Realtime y Edge Functions. La primera ejecución descarga las imágenes y aplica las migraciones versionadas.

La API local usa el puerto 54321 y PostgreSQL el 54322. El entorno se ejecuta en WSL; las conexiones de desarrollo deben apuntar a esos servicios locales.

## Detener o reiniciar

```bash
supabase stop
supabase start -x studio,logflare,vector,mailpit,imgproxy,supavisor
```

Este ciclo conserva los datos locales.

Para recrear exclusivamente la base de datos de pruebas y volver a aplicar sus migraciones:

```bash
supabase db reset --local
```

El último comando descarta las modificaciones y datos de la base local. Ejecútalo únicamente cuando quieras reiniciar los datos de pruebas. El repositorio de desarrollo debe mantenerse sin vinculación a un proyecto remoto.

## Frontend

Para utilizar la API real durante el desarrollo, genera un archivo `.env.local` a partir de los valores públicos de la instancia local. En Ubuntu, puedes consultar solamente los valores necesarios:

```bash
supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY|ANON_KEY)='
```

En `.env.local`:

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=<clave pública de la instancia local>
```

El frontend utiliza solo la clave pública. Las credenciales privilegiadas corresponden al servidor local y quedan fuera del repositorio. Reinicia Vite después de modificar el archivo de entorno.

## Validar las migraciones vigentes

Con el stack iniciado y el repositorio sin vincular a un proyecto remoto, aplica las migraciones pendientes exclusivamente a la base local:

```bash
supabase migration up --local
```

Consulta el historial y ejecuta las pruebas SQL dentro del contenedor local:

```bash
docker exec supabase_db_inwu psql -U postgres -d postgres \
  -Atc 'select version from supabase_migrations.schema_migrations order by version'
docker exec -i supabase_db_inwu psql -U postgres -d postgres \
  -v ON_ERROR_STOP=1 < supabase/tests/board.sql
docker exec -i supabase_db_inwu psql -U postgres -d postgres \
  -v ON_ERROR_STOP=1 < supabase/tests/project_persistence.sql
docker exec -i supabase_db_inwu psql -U postgres -d postgres \
  -v ON_ERROR_STOP=1 < supabase/tests/project_draft_rpcs.sql
sed 's/\r$//' supabase/tests/project_persistence_concurrency.sh | bash
```

Las pruebas SQL usan transacciones y revierten sus fixtures. La prueba concurrente usa dos sesiones independientes y elimina exclusivamente sus registros de prueba al terminar. No sube objetos a Storage. Los resultados están registrados en [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).

Desde PowerShell, ejecuta la prueba de integración con dos sesiones reales de Auth y PostgREST:

```powershell
& .\supabase\tests\run_project_draft_api.ps1
```

El ejecutor extrae las claves de la instancia exclusivamente local en memoria, las entrega al proceso de prueba y elimina las variables temporales al finalizar. La clave de servidor sirve para borrar los usuarios de prueba creados por esa ejecución. El script rechaza URLs externas. Las claves y los tokens de sesión permanecen fuera de la salida y de Git.

Referencias: [Inicio local de Supabase](https://supabase.com/docs/guides/local-development/cli/getting-started) y [reinicio local](https://supabase.com/docs/reference/cli/supabase-db-reset).
