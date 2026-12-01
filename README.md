# FrameHunt

FrameHunt es una aplicación Android y PWA para recorrer videos y animaciones cuadro a cuadro y buscar imágenes por su contenido. Incluye visor, recorte, galería con colecciones y dos historiales independientes. Puedes editar y consultar archivos locales sin conexión. Las búsquedas externas requieren internet y envían una copia reducida a un máximo de 1600 px al motor elegido.

## Compilar e instalar el APK debug

Necesitas Node.js 22 o posterior, JDK 17 y Android SDK con la plataforma 35, las herramientas de compilación y Platform Tools. Configura `JAVA_HOME` y `ANDROID_HOME` según tu instalación.
El runtime de Capacitor 6 mantiene la compilación en JDK 17. El CLI 7 sincroniza los archivos web y Gradle fija el nivel de Java de los módulos generados.

```powershell
npm.cmd ci
npm.cmd run build
npx.cmd cap sync android
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
Push-Location android
.\gradlew.bat assembleDebug
Pop-Location
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r android/app/build/outputs/apk/debug/app-debug.apk
```

En Linux o macOS usa `npm`, `npx` y `./gradlew assembleDebug` dentro de `android/`. Conecta el teléfono con depuración USB activada o inicia un emulador antes de instalar. Android 6.0 es el mínimo de instalación. La disponibilidad de decodificadores depende de la versión del WebView.

## PWA

Publica el contenido de `dist/` en un servidor estático HTTPS. Para probarlo localmente, sirve esa carpeta en localhost, por ejemplo con `python -m http.server 8080 --directory dist`. Abre FrameHunt y deja que se instale el service worker antes de probar en modo avión. El menú «Compartir con FrameHunt» en la PWA depende del navegador y requiere instalarla desde un navegador compatible.

## Checklist para la fase debug

«Abrir video/GIF» filtra por video y GIF. Usa «Abrir APNG/WebP animado» para esos formatos, porque los PNG y WebP estáticos pueden compartir su tipo de archivo.

- [ ] Abrir MP4, WebM y MOV en el dispositivo. Probar también un video de tasa variable y confirmar el comportamiento al abrir AVI o un MKV incompatible.
- [ ] Abrir GIF, APNG y WebP animado. Comprobar los delays, capturar, exportar todos los frames en ZIP y exportar el tramo A–B.
- [ ] Comprobar ±1 y ±10 cuadros, inicio y fin, barra y miniatura, velocidad, bucle A–B, gestos y atajos de teclado.
- [ ] Capturar en PNG y WebP, abrir la captura desde el historial y guardar en la galería del dispositivo.
- [ ] Buscar con Google Lens desde el botón y manteniendo presionado el cuadro. Probar también Bing, Yandex, TinEye, Baidu, SauceNAO, IQDB, trace.moe y «Buscar en todos».
- [ ] Importar varias imágenes con el selector, portapapeles y menú Compartir. Probar zoom, arrastre, recorte libre y fijo, rotación, volteo, compartir y guardar.
- [ ] Buscar varias imágenes, continuar el lote y cancelarlo. Abrir cada historial, transferir entradas, cambiar etiquetas, probar el límite, eliminar, deshacer y vaciar un historial.
- [ ] Cerrar y volver a abrir sin conexión. Comprobar miniaturas, originales, ajustes y ambos historiales.

## Compatibilidad

- El reproductor usa los timestamps del contenedor para indexar MP4, MOV, WebM y MKV, y usa `requestVideoFrameCallback` para seguir el frame presentado cuando está disponible. Si el contenedor se reproduce pero no se puede indexar, la barra y el tiempo siguen disponibles y el control por cuadros queda deshabilitado.
- FrameHunt puede abrir WebM y MKV mediante WebCodecs si el reproductor del dispositivo falla y el códec es compatible. «Recuperar video» también puede activar esta ruta para un WebM que se atasque. Esta ruta reproduce únicamente la imagen. Convierte los AVI o los videos con códecs incompatibles a MP4 con H.264. HEIC depende del decodificador del dispositivo.
- El GIF y APNG utilizan ImageDecoder o las bibliotecas incluidas. WebP animado requiere ImageDecoder. Las animaciones de gran resolución pueden consumir memoria porque cada cuadro se guarda en el arreglo de reproducción. La exportación A–B permite descargar un APNG o un ZIP con los PNG y sus delays.
- En Android se intenta abrir las aplicaciones de Google, Bing o Yandex según el motor. El intent depende de que la app externa acepte imágenes mediante ACTION_SEND. Lens usa la hoja de compartir cuando falta ese destino. En Android 10 o posterior, «Guardar» usa `Pictures/FrameHunt`. En versiones anteriores, Android abre el selector de destino.
- FrameHunt muestra opciones para copiar y descargar la imagen cuando el motor requiere una subida manual. La página externa decide si admite pegar. Los formularios pueden quedar sujetos a cookies, región o controles antiautomatización. La app web no puede leer el resultado de un POST en otra pestaña por la política del mismo origen. En Android, los formularios se presentan en una vista aislada y «Buscar en todos» permite abrir los destinos individuales.
- TinEye y Baidu ofrecen «Guardar y abrir» en Android. Yandex sube la imagen y abre los resultados con el identificador devuelto por el servicio. Si el envío falla, queda disponible la carga manual. [TinEye](https://help.tineye.com/article/265-tineye-tutorial) · [Yandex](https://yandex.ru/images/search?rpt=imageview) · [Baidu](https://graph.baidu.com/pcpage/index?tpl_from=pc)
- trace.moe recibe un formulario multipart y devuelve las coincidencias para mostrarlas dentro de FrameHunt. [Documentación de la API](https://soruly.github.io/trace.moe-api/)
- La PWA conserva archivos mientras el navegador conserve los datos del sitio. Borrar los datos del sitio o de la app elimina los historiales.

## Añadir un motor

Agrega un objeto al arreglo `engines` en `src/search.js` con `id`, `name` y `url`. Para un formulario multipart confirmado, agrega `action` y `field`. En Android, `package` habilita el intento de compartir con otra app. Si el motor ofrece una API con CORS, agrega su método en `Search`. Minimiza los datos enviados y ofrece la subida manual desde su página si falla.

## Publicar un APK firmado

### 1. Genera la clave de firma una sola vez

Desde una carpeta privada, fuera del repositorio, ejecuta este comando con JDK 17:

```sh
keytool -genkeypair -v -keystore framehunt-release.jks -storetype JKS -alias framehunt -keyalg RSA -keysize 2048 -validity 10000
```

El comando pide la contraseña del almacén, los datos del certificado (nombre, organización, ciudad, región y código de país) y la contraseña de la clave. El alias del ejemplo es `framehunt`. Si usas la misma contraseña para almacén y clave, crea igual los dos secretos con ese valor. Respalda el archivo, el alias y las contraseñas fuera del repositorio en un lugar seguro. Conserva esa misma clave para poder actualizar instalaciones de release.

### 2. Configura los secretos de GitHub

Convierte el archivo a Base64 en un solo renglón. Base64 conserva el contenido de la clave y debe tratarse como secreto. Ejecuta la variante de tu sistema desde la carpeta donde guardaste el keystore:

```powershell
# Windows. Copia el valor directamente al portapapeles.
[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path .\framehunt-release.jks).Path)) | Set-Clipboard
```

```sh
# Linux. Copia toda la salida.
base64 -w 0 framehunt-release.jks

# macOS. Copia el valor directamente al portapapeles.
base64 -i framehunt-release.jks | tr -d '\r\n' | pbcopy
```

En GitHub abre **Settings → Secrets and variables → Actions → New repository secret** y crea estas cuatro entradas:

| Secreto | Valor |
| --- | --- |
| `KEYSTORE_BASE64` | El contenido Base64 completo del archivo JKS |
| `KEYSTORE_PASSWORD` | La contraseña del almacén |
| `KEY_ALIAS` | `framehunt`, o el alias que usaste |
| `KEY_PASSWORD` | La contraseña de la clave |

GitHub Actions reconstruye el archivo temporal y pasa su ruta a Gradle mediante `KEYSTORE_PATH`.

### 3. Sube el código y publica el tag

El tag debe apuntar a un commit que incluya el código, el Gradle Wrapper y el flujo de release. Si el repositorio está vacío, sube el proyecto desde su raíz:

```sh
git add .
git commit -m "Preparar FrameHunt v1.0.0"
git push -u origin main
```

Con los secretos guardados y el código subido al remoto, crea y sube el tag:

```sh
git tag v1.0.0
git push origin v1.0.0
```

El workflow **Android release** se ejecuta automáticamente. También puedes abrir **Actions → Android release → Run workflow** e indicar un tag existente. GitHub muestra el disparo manual cuando el flujo está en la rama predeterminada. Para versiones posteriores, incrementa `versionCode` y actualiza `versionName` en `android/app/build.gradle` antes de crear el tag.

Si corregiste el workflow después de un intento fallido, sube el cambio a la rama predeterminada y usa **Run workflow** desde esa rama con el tag existente. Así GitHub ejecuta el flujo corregido y compila el código del tag.

### 4. Descarga y verifica

Descarga `app-release.apk` desde **Releases → FrameHunt v1.0.0 → Assets**. El mismo archivo queda en **Actions → ejecución correspondiente → Artifacts**. Verifica el certificado con `apksigner` de Android SDK Build Tools:

```sh
apksigner verify --print-certs app-release.apk
```

Android exige que una actualización tenga el mismo certificado que la app instalada. Si tienes el APK debug, respalda las capturas y las imágenes que quieras conservar antes de desinstalarlo e instalar el release. Desinstalar borra los datos locales.

## Archivos principales

- `index.html` y `style.css` definen las pantallas, controles y temas.
- `src/ui.js` conecta los dos modos, los historiales, la importación y los ajustes.
- `src/player.js` indexa y reproduce cuadros, captura imágenes y exporta ZIP.
- `src/decoder.js` reconstruye cuadros y delays de animaciones.
- `src/viewer.js` dibuja imágenes y aplica recorte, rotación y volteo.
- `src/gestures.js` implementa pulsación larga, doble toque, zoom y arrastre.
- `src/media.js` prepara imágenes y archivos para captura, descarga y búsqueda.
- `src/history.js` guarda miniaturas y metadatos en IndexedDB y originales en Cache Storage.
- `src/search.js` define los motores, el envío de imágenes y el progreso de búsquedas.
- `src/settings.js` persiste preferencias y nombres de archivos recientes.
- `src/sw.js` y `manifest.webmanifest` habilitan instalación, caché y recepción PWA.
- `assets/` contiene los íconos web.
- `build.mjs` empaqueta JavaScript y copia los recursos al directorio `dist/`.
- `package.json` y `package-lock.json` fijan las dependencias y el comando de compilación.
- `capacitor.config.json` conecta el paquete Android con `dist/`.
- `android/app/src/main/AndroidManifest.xml` declara la app, los tipos compartidos y el proveedor de archivos.
- `MainActivity.java` registra `FrameSharePlugin.java`, el puente nativo de importación, búsqueda y guardado.
- `android/app/src/main/res/` contiene el ícono adaptativo, la pantalla de arranque y el alcance del proveedor.
- `android/app/build.gradle` configura la firma de release con las variables de entorno.
- `.github/workflows/release.yml` compila, verifica, almacena y publica el APK firmado al subir un tag.

