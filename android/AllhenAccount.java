package io.github.mepurik.mangareader;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.net.Uri;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import java.net.URL;

final class AllhenAccount {
    private static final String HOME = "https://20.allhen.online/";

    static String cookie(URL url) {
        return "https".equals(url.getProtocol()) && "20.allhen.online".equalsIgnoreCase(url.getHost())
            && url.getPort() == -1 ? CookieManager.getInstance().getCookie(url.toString()) : null;
    }

    static boolean hasSession() {
        String header = CookieManager.getInstance().getCookie(HOME);
        return header != null && !header.trim().isEmpty();
    }

    static void open(Activity activity, String address, boolean russian, Runnable closed) {
        Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_NoActionBar);
        LinearLayout layout = new LinearLayout(activity);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(Color.rgb(18, 16, 22));
        Button done = new Button(activity);
        done.setText(russian ? "Вернуться в MangaReader" : "Back to MangaReader");
        done.setOnClickListener(v -> dialog.dismiss());
        layout.addView(done);
        WebView account = new WebView(activity);
        account.getSettings().setJavaScriptEnabled(true);
        account.getSettings().setDomStorageEnabled(true);
        account.getSettings().setAllowFileAccess(false);
        account.getSettings().setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        account.setWebChromeClient(new WebChromeClient());
        account.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                return !"https".equals(url.getScheme()) || "appassets.androidplatform.net".equalsIgnoreCase(url.getHost());
            }
        });
        layout.addView(account, new LinearLayout.LayoutParams(-1, 0, 1));
        dialog.setContentView(layout);
        dialog.setOnDismissListener(ignored -> {
            account.stopLoading();
            layout.removeView(account);
            account.destroy();
            CookieManager.getInstance().flush();
            closed.run();
        });
        dialog.show();
        dialog.getWindow().setLayout(-1, -1);
        account.loadUrl(address);
    }

    static String readerAddress(String value) {
        Uri url = Uri.parse(value);
        if (!"https".equals(url.getScheme()) || !"20.allhen.online".equals(url.getHost())
            || url.getPort() != -1 || url.getUserInfo() != null || url.getEncodedPath() == null) {
            throw new IllegalArgumentException("Invalid AllHentai reader address");
        }
        return url.toString();
    }
}
