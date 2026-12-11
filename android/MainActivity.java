package io.github.mepurik.mangareader;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import android.webkit.ValueCallback;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private WebView web;
    private ValueCallback<Uri[]> chooser;
    private byte[] backup;
    private final ExecutorService io = Executors.newFixedThreadPool(4);

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(18, 16, 22));
        if (Build.VERSION.SDK_INT >= 30) root.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            return insets;
        });
        else root.setFitsSystemWindows(true);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(18, 16, 22));
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.getSettings().setSupportMultipleWindows(false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                String[] types = params.getAcceptTypes();
                intent.setType(types.length == 1 && types[0].contains("/") ? types[0] : "*/*");
                try { startActivityForResult(intent, 1); }
                catch (android.content.ActivityNotFoundException error) { chooser = null; callback.onReceiveValue(null); }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "MangaAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (request.isForMainFrame() && !isLocal(url) && "https".equals(url.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url)); } catch (android.content.ActivityNotFoundException ignored) {}
                }
                return !isLocal(url);
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!isLocal(url)) return empty();
                String path = url.getPath();
                if ("/image".equals(path) && !request.isForMainFrame()) {
                    try {
                        byte[] image = MobileFiles.image(url.getQueryParameter("url"), url.getQueryParameter("referer"));
                        return new WebResourceResponse(MobileFiles.mime(image), null, new ByteArrayInputStream(image));
                    } catch (Exception ignored) { return empty(); }
                }
                if ("/offline".equals(path) && !request.isForMainFrame()) {
                    try {
                        byte[] image = MobileFiles.local(getFilesDir(), url.getQueryParameter("id"), url.getQueryParameter("page"));
                        return new WebResourceResponse(MobileFiles.mime(image), null, new ByteArrayInputStream(image));
                    } catch (Exception ignored) { return empty(); }
                }
                if (path == null || !path.matches("/(?:index\\.html|assets/[A-Za-z0-9._-]+)")) return empty();
                try {
                    String mime = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html";
                    return new WebResourceResponse(mime, "UTF-8", getAssets().open(path.substring(1)));
                } catch (Exception ignored) { return empty(); }
            }
        });
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 1 && chooser != null) {
            chooser.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[]{data.getData()} : null);
            chooser = null;
        }
        if (request == 2) {
            byte[] contents = backup;
            backup = null;
            if (contents == null || result != RESULT_OK || data == null || data.getData() == null) return;
            Uri destination = data.getData();
            io.execute(() -> {
                try (java.io.OutputStream out = getContentResolver().openOutputStream(destination)) {
                    if (out == null) throw new java.io.IOException();
                    out.write(contents);
                } catch (java.io.IOException error) {
                    runOnUiThread(() -> android.widget.Toast.makeText(this, "Could not save MangaReader backup", android.widget.Toast.LENGTH_LONG).show());
                }
            });
        }
    }

    private static boolean isLocal(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getHost()) && url.getPort() == -1;
    }

    private static WebResourceResponse empty() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.mangaBack?.() === true", result -> {
            if (!"true".equals(result)) super.onBackPressed();
        });
    }

    @Override protected void onDestroy() {
        io.shutdownNow();
        web.destroy();
        super.onDestroy();
    }

    private final class Bridge {
        @JavascriptInterface public void request(int id, String action, String payload) {
            io.execute(() -> {
                JSONObject result = new JSONObject();
                try {
                    JSONObject args = new JSONObject(payload);
                    switch (action) {
                        case "http": result = MobileFiles.text(args); break;
                        case "allhen-open":
                        case "allhen-reader":
                            boolean russian = args.optBoolean("ru", true);
                            String address = AllhenAccount.readerAddress(args.optString("url", "https://20.allhen.online/"));
                            runOnUiThread(() -> {
                                if (!isDestroyed()) AllhenAccount.open(MainActivity.this, address, russian, () -> {
                                    if (!isDestroyed()) web.evaluateJavascript("window.mangaAllhenSession?.(" + AllhenAccount.hasSession() + ")", null);
                                });
                            });
                            break;
                        case "allhen-session": result.put("available", AllhenAccount.hasSession()); break;
                        case "download": result = MobileFiles.download(getFilesDir(), args); break;
                        case "offline": result.put("pages", MobileFiles.pages(getFilesDir(), args.getString("id"))); break;
                        case "backup":
                            byte[] bytes = args.getString("contents").getBytes(StandardCharsets.UTF_8);
                            if (bytes.length > 10 * 1024 * 1024) throw new IllegalArgumentException("Backup is too large");
                            runOnUiThread(() -> {
                                backup = bytes;
                                try {
                                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                        .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                                        .putExtra(Intent.EXTRA_TITLE, "MangaReader-backup.json"), 2);
                                } catch (android.content.ActivityNotFoundException error) { backup = null; }
                            });
                            break;
                        default: throw new IllegalArgumentException("Unknown Android action");
                    }
                } catch (Exception error) {
                    try { result.put("error", String.valueOf(error.getMessage())); } catch (Exception ignored) {}
                }
                final String data = JSONObject.quote(result.toString());
                runOnUiThread(() -> {
                    if (!isDestroyed()) web.evaluateJavascript("window.mangaAndroidResult?.(" + id + "," + data + ")", null);
                });
            });
        }
    }
}
