package com.framehunt.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "FrameShare")
public class FrameSharePlugin extends Plugin {
    private final List<JSObject> pending = new ArrayList<>();
    private final java.util.concurrent.ExecutorService imports = Executors.newSingleThreadExecutor();

    @Override protected void handleOnNewIntent(Intent intent) { receive(intent); }
    @Override protected void handleOnDestroy() { imports.shutdownNow(); }

    private File directory(String name) throws IOException {
        File folder = new File(getContext().getCacheDir(), name);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("No se pudo preparar la caché.");
        return folder;
    }

    private void receive(Intent intent) {
        if (intent == null) return;
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> shared = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (shared != null) uris.addAll(shared);
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) uris.add(uri);
        }
        ClipData clip = intent.getClipData();
        if (uris.isEmpty() && clip != null && (Intent.ACTION_SEND.equals(intent.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction()))) {
            for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
        }
        if (uris.isEmpty()) return;
        imports.execute(() -> {
            JSArray errors = new JSArray();
            for (Uri uri : uris) {
                if (uri == null || !"content".equals(uri.getScheme())) continue;
                File file = null;
                try {
                    var resolver = getContext().getContentResolver();
                    String type = resolver.getType(uri);
                    if (type == null) type = intent.getType();
                    String name = "Archivo compartido";
                    try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                        if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) name = cursor.getString(0);
                    }
                    file = new File(directory("inbox"), UUID.randomUUID().toString());
                    try (InputStream source = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(file)) {
                        if (source == null) throw new IOException("Archivo compartido inaccesible.");
                        copyStream(source, out);
                    }
                    JSObject item = new JSObject();
                    item.put("path", file.getAbsolutePath());
                    item.put("name", name);
                    item.put("type", type == null ? "application/octet-stream" : type);
                    synchronized (pending) { pending.add(item); }
                } catch (IOException | RuntimeException exception) {
                    if (file != null) file.delete();
                    errors.put("No se pudo abrir un archivo compartido.");
                }
            }
            JSObject event = new JSObject();
            event.put("errors", errors);
            notifyListeners("incoming", event, true);
        });
    }
    private static void copyStream(InputStream source, OutputStream out) throws IOException {
        byte[] buffer = new byte[65536];
        int count;
        while ((count = source.read(buffer)) != -1) out.write(buffer, 0, count);
    }

    @PluginMethod public void inbox(PluginCall call) {
        JSArray files = new JSArray();
        synchronized (pending) {
            for (JSObject file : pending) files.put(file);
            pending.clear();
        }
        JSObject result = new JSObject();
        result.put("files", files);
        call.resolve(result);
    }

    @PluginMethod public void release(PluginCall call) {
        try {
            File file = new File(call.getString("path", "")).getCanonicalFile();
            if (!directory("inbox").getCanonicalFile().equals(file.getParentFile())) throw new IOException("Ruta no válida.");
            file.delete();
            call.resolve();
        } catch (Exception error) { call.reject("No se pudo liberar el archivo temporal."); }
    }

    private String type(PluginCall call) throws IOException {
        String data = call.getString("data", "");
        int separator = data.indexOf(';');
        if (!data.startsWith("data:image/") || separator < 0 || !data.startsWith(";base64,", separator)) throw new IOException("Imagen inválida.");
        return data.substring(5, separator);
    }

    private byte[] bytes(PluginCall call) throws IOException {
        type(call);
        String data = call.getString("data", "");
        return Base64.decode(data.substring(data.indexOf(',') + 1), Base64.DEFAULT);
    }

    private String name(PluginCall call) {
        return call.getString("name", "framehunt.png").replaceAll("[^\\p{L}\\p{N} ._-]", "_").replaceFirst("^\\.+", "imagen");
    }

    private Uri temporary(PluginCall call) throws IOException {
        File shared = directory("shared");
        File[] oldFiles = shared.listFiles();
        if (oldFiles != null) for (File old : oldFiles) {
            if (old.lastModified() < System.currentTimeMillis() - 86400000L) old.delete();
        }
        File file = new File(shared, UUID.randomUUID() + "-" + name(call));
        try (OutputStream out = new FileOutputStream(file)) { out.write(bytes(call)); }
        return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
    }

    @PluginMethod public void send(PluginCall call) {
        try {
            Uri uri = temporary(call);
            Intent send = new Intent(Intent.ACTION_SEND).setType(type(call));
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri("FrameHunt", uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            String target = call.getString("target");
            if (target != null) {
                String[] targets = "com.google.android.googlequicksearchbox".equals(target)
                    ? new String[]{"com.google.ar.lens", target} : new String[]{target};
                for (String app : targets) {
                    send.setPackage(app);
                    try {
                        getActivity().startActivity(send);
                        resolveSent(call, true);
                        return;
                    } catch (ActivityNotFoundException ignored) { send.setPackage(null); }
                }
            }
            if (Boolean.TRUE.equals(call.getBoolean("chooser"))) {
                getActivity().startActivity(Intent.createChooser(send, "Compartir imagen"));
                resolveSent(call, true);
            } else resolveSent(call, false);
        } catch (Exception error) { call.reject("No se pudo compartir la imagen."); }
    }
    private void resolveSent(PluginCall call, boolean sent) {
        JSObject response = new JSObject();
        response.put("sent", sent);
        call.resolve(response);
    }

    @PluginMethod public void copy(PluginCall call) {
        try {
            Uri uri = temporary(call);
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            clipboard.setPrimaryClip(new ClipData("FrameHunt", new String[]{type(call)}, new ClipData.Item(uri)));
            call.resolve();
        } catch (Exception error) { call.reject("El portapapeles no aceptó la imagen."); }
    }

    @PluginMethod public void paste(PluginCall call) {
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = clipboard.getPrimaryClip();
            if (clip == null || !clip.getDescription().hasMimeType("image/*")) throw new IOException();
            Uri uri = clip.getItemAt(0).getUri();
            if (uri == null || !"content".equals(uri.getScheme())) throw new IOException();
            String mime = getContext().getContentResolver().getType(uri);
            if (mime == null || !mime.startsWith("image/")) throw new IOException();
            File file = new File(directory("inbox"), UUID.randomUUID().toString());
            try (InputStream source = getContext().getContentResolver().openInputStream(uri);
                 OutputStream out = new FileOutputStream(file)) {
                if (source == null) throw new IOException();
                copyStream(source, out);
            } catch (Exception error) { file.delete(); throw error; }
            JSObject item = new JSObject();
            item.put("path", file.getAbsolutePath());
            item.put("name", "Portapapeles." + mime.substring(6));
            item.put("type", mime);
            call.resolve(item);
        } catch (Exception error) { call.reject("El portapapeles no contiene una imagen accesible."); }
    }

    @PluginMethod public void fullscreen(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled"));
        getActivity().runOnUiThread(() -> {
            var window = getActivity().getWindow();
            var controller = androidx.core.view.WindowCompat.getInsetsController(window, window.getDecorView());
            int bars = androidx.core.view.WindowInsetsCompat.Type.systemBars();
            if (enabled) {
                controller.setSystemBarsBehavior(androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(bars);
            } else controller.show(bars);
            call.resolve();
        });
    }

    @PluginMethod public void open(PluginCall call) {
        Uri uri = Uri.parse(call.getString("url", ""));
        if (!"https".equals(uri.getScheme())) { call.reject("Enlace inválido."); return; }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
            call.resolve();
        } catch (ActivityNotFoundException error) { call.reject("No hay navegador instalado."); }
    }

    @PluginMethod public void post(PluginCall call) {
        String action = call.getString("action", "");
        if (!"https".equals(Uri.parse(action).getScheme())) { call.reject("Enlace inválido."); return; }
        JSObject payload = new JSObject();
        payload.put("action", action);
        payload.put("field", call.getString("field", ""));
        payload.put("data", call.getString("data", ""));
        payload.put("extra", call.getObject("extra", new JSObject()));
        // Esta ventana no registra el puente Capacitor y no puede leer archivos locales.
        String script = "<meta name='viewport' content='width=device-width,initial-scale=1'><p>Enviando imagen…</p><script>"
            + "const p=" + payload.toString().replace("<", "\\u003c") + ";"
            + "const f=Object.assign(document.createElement('form'),{method:'POST',enctype:'multipart/form-data',action:p.action});"
            + "for(const [name,value] of Object.entries(p.extra)){"
            + "f.append(Object.assign(document.createElement('input'),{type:'hidden',name,value}));}"
            + "if(p.field){const t=new DataTransfer();const b=Uint8Array.from(atob(p.data.split(',')[1]),c=>c.charCodeAt(0));"
            + "t.items.add(new File([b],'framehunt.jpg',{type:'image/jpeg'}));"
            + "const i=Object.assign(document.createElement('input'),{type:'file',name:p.field,hidden:true});i.files=t.files;f.append(i);}"
            + "document.body.append(f);f.submit();</script>";
        getActivity().runOnUiThread(() -> {
            android.webkit.WebView result = new android.webkit.WebView(getActivity());
            var preferences = result.getSettings();
            preferences.setJavaScriptEnabled(true);
            preferences.setDomStorageEnabled(true);
            preferences.setAllowFileAccess(false);
            preferences.setAllowContentAccess(false);
            result.setWebViewClient(new android.webkit.WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(android.webkit.WebView view, android.webkit.WebResourceRequest request) {
                    return !"https".equals(request.getUrl().getScheme());
                }
            });
            var dialog = new androidx.appcompat.app.AlertDialog.Builder(getActivity())
                .setTitle("Resultados de búsqueda")
                .setView(result)
                .setNegativeButton("Cerrar", null)
                .create();
            dialog.setOnDismissListener(ignored -> result.destroy());
            dialog.show();
            dialog.getWindow().setLayout(-1, -1);
            result.loadDataWithBaseURL(null, script, "text/html", "UTF-8", null);
            call.resolve();
        });
    }

    @PluginMethod public void save(PluginCall call) {
        Uri uri = null;
        var resolver = getContext().getContentResolver();
        try {
            if (Build.VERSION.SDK_INT < 29) {
                Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type(call));
                create.putExtra(Intent.EXTRA_TITLE, name(call));
                startActivityForResult(call, create, "documentCreated");
                return;
            }
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, name(call));
            values.put(MediaStore.Images.Media.MIME_TYPE, type(call));
            values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/FrameHunt");
            values.put(MediaStore.Images.Media.IS_PENDING, 1);
            uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException();
            writeImage(call, uri);
            values.clear();
            values.put(MediaStore.Images.Media.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
            call.resolve();
        } catch (Exception error) {
            if (uri != null) resolver.delete(uri, null, null);
            call.reject("No se pudo guardar la imagen.");
        }
    }

    private void writeImage(PluginCall call, Uri uri) throws IOException {
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
            if (out == null) throw new IOException();
            out.write(bytes(call));
        }
    }
    @com.getcapacitor.annotation.ActivityCallback
    private void documentCreated(PluginCall call, androidx.activity.result.ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(); return; }
        try { writeImage(call, result.getData().getData()); call.resolve(); }
        catch (Exception error) { call.reject("No se pudo guardar la imagen."); }
    }

    private File exportFile(PluginCall call) throws IOException {
        UUID id = UUID.fromString(call.getString("id", ""));
        return new File(directory("exports"), id.toString() + ".zip");
    }

    @PluginMethod public void appendExport(PluginCall call) {
        try {
            String data = call.getString("data", "");
            String prefix = "data:application/zip;base64,";
            if (!data.startsWith(prefix) || data.length() > 360000) throw new IOException();
            try (OutputStream out = new FileOutputStream(exportFile(call), true)) {
                out.write(Base64.decode(data.substring(prefix.length()), Base64.DEFAULT));
            }
            call.resolve();
        } catch (Exception error) { call.reject("No se pudo preparar el ZIP."); }
    }

    @PluginMethod public void releaseExport(PluginCall call) {
        try { exportFile(call).delete(); call.resolve(); }
        catch (Exception error) { call.reject("No se pudo liberar el ZIP temporal."); }
    }

    @PluginMethod public void saveExport(PluginCall call) {
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/zip");
        create.putExtra(Intent.EXTRA_TITLE, name(call));
        try { startActivityForResult(call, create, "exportCreated"); }
        catch (Exception error) { call.reject("No se pudo abrir el selector de archivos."); }
    }

    @com.getcapacitor.annotation.ActivityCallback
    private void exportCreated(PluginCall call, androidx.activity.result.ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(); return; }
        imports.execute(() -> {
            Uri uri = result.getData().getData();
            try (InputStream source = new FileInputStream(exportFile(call));
                 OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException();
                copyStream(source, out);
            } catch (Exception error) { call.reject("No se pudo guardar el ZIP."); return; }
            call.resolve();
        });
    }
}
