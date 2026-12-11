package io.github.mepurik.mangareader;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Iterator;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

final class MobileFiles {
    private static final int IMAGE_LIMIT = 35 * 1024 * 1024;
    private static HttpURLConnection connect(String address) throws Exception {
        URL url = new URL(address);
        if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getPort() != -1) {
            throw new IllegalArgumentException("Expected public HTTPS URL");
        }
        String host = url.getHost();
        if (!host.matches("(?i)[a-z0-9.-]+\\.[a-z]{2,}") || host.endsWith(".localhost") || host.endsWith(".local")) {
            throw new IllegalArgumentException("Expected a public hostname");
        }
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(18000);
        conn.setInstanceFollowRedirects(false);
        String hostName = url.getHost().toLowerCase(java.util.Locale.ROOT);
        boolean mangaDex = hostName.equals("mangadex.org") || hostName.endsWith(".mangadex.org") ||
            hostName.equals("mangadex.network") || hostName.endsWith(".mangadex.network");
        conn.setRequestProperty("User-Agent", mangaDex
            ? "MangaReader/1.1 (https://github.com/mepurik/manga-reader)"
            : "Mozilla/5.0 (Android) MangaReader/1.1");
        String cookie = AllhenAccount.cookie(url);
        if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
        return conn;
    }

    private static byte[] read(InputStream input, int limit) throws Exception {
        if (input == null) return new byte[0];
        try (InputStream source = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            for (int n; (n = source.read(buffer)) != -1;) {
                if (out.size() + n > limit) throw new IllegalStateException("Response is too large");
                out.write(buffer, 0, n);
            }
            return out.toByteArray();
        }
    }

    static JSONObject text(JSONObject args) throws Exception {
        String address = args.getString("url");
        JSONObject opts = args.optJSONObject("opts");
        String method = opts == null ? "GET" : opts.optString("method", "GET");
        if (!method.equals("GET") && !method.equals("POST")) throw new IllegalArgumentException("Unsupported HTTP method");
        String originalHost = new URL(address).getHost();
        for (int redirects = 0; redirects < 5; redirects++) {
            HttpURLConnection conn = connect(address);
            try {
                conn.setRequestMethod(method);
                boolean sameHost = originalHost.equalsIgnoreCase(conn.getURL().getHost());
                JSONObject headers = opts == null ? null : opts.optJSONObject("headers");
                if (headers != null && sameHost) {
                    for (Iterator<String> keys = headers.keys(); keys.hasNext();) {
                        String key = keys.next();
                        if (!key.matches("(?i)host|connection|content-length|cookie|proxy-.*")) conn.setRequestProperty(key, headers.getString(key));
                    }
                }
                if (method.equals("POST")) {
                    if (!sameHost) throw new IllegalStateException("Cross-host POST redirect");
                    conn.setDoOutput(true);
                    byte[] body = opts.optString("body").getBytes(StandardCharsets.UTF_8);
                    try (java.io.OutputStream out = conn.getOutputStream()) { out.write(body); }
                }
                int status = conn.getResponseCode();
                String next = conn.getHeaderField("Location");
                if (status >= 300 && status < 400 && next != null) {
                    address = new URL(conn.getURL(), next).toString();
                    if (status == 301 || status == 302 || status == 303) method = "GET";
                    continue;
                }
                byte[] body = read(status >= 400 ? conn.getErrorStream() : conn.getInputStream(), 16 * 1024 * 1024);
                return new JSONObject().put("status", status).put("text", new String(body, StandardCharsets.UTF_8));
            } finally { conn.disconnect(); }
        }
        throw new IllegalStateException("Too many redirects");
    }

    static byte[] image(String address, String referer) throws Exception {
        for (int redirects = 0; redirects < 5; redirects++) {
            HttpURLConnection conn = connect(address);
            try {
                conn.setRequestProperty("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8");
                if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
                int status = conn.getResponseCode();
                String next = conn.getHeaderField("Location");
                if (status >= 300 && status < 400 && next != null) {
                    address = new URL(conn.getURL(), next).toString();
                    continue;
                }
                if (status != 200) throw new IllegalStateException("Image HTTP " + status);
                byte[] bytes = read(conn.getInputStream(), IMAGE_LIMIT);
                mime(bytes);
                return bytes;
            } finally { conn.disconnect(); }
        }
        throw new IllegalStateException("Too many image redirects");
    }

    static String mime(byte[] bytes) {
        if (bytes.length >= 12) {
            if ((bytes[0] & 255) == 255 && (bytes[1] & 255) == 216) return "image/jpeg";
            if ((bytes[0] & 255) == 137 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G') return "image/png";
            if (new String(bytes, 8, 4, StandardCharsets.US_ASCII).equals("WEBP")) return "image/webp";
            if (new String(bytes, 0, 3, StandardCharsets.US_ASCII).equals("GIF")) return "image/gif";
            if (new String(bytes, 4, 8, StandardCharsets.US_ASCII).equals("ftypavif")) return "image/avif";
            if (new String(bytes, 4, 8, StandardCharsets.US_ASCII).equals("ftypavis")) return "image/avif";
            if (bytes[0] == 'B' && bytes[1] == 'M') return "image/bmp";
            if (bytes[0] == 0 && bytes[1] == 0 && bytes[2] == 1 && bytes[3] == 0) return "image/x-icon";
        }
        throw new IllegalArgumentException("Unsupported image format");
    }

    private static File chapter(File root, String id) {
        if (!id.matches("[0-9a-f-]{36}")) throw new IllegalArgumentException("Invalid offline chapter ID");
        return new File(root, "chapters/" + id);
    }

    static byte[] local(File root, String id, String page) throws Exception {
        if (!page.matches("[0-9]{6}\\.(?:jpeg|png|gif|webp|avif|bmp|ico)")) throw new IllegalArgumentException("Invalid page");
        return Files.readAllBytes(new File(chapter(root, id), page).toPath());
    }

    static JSONArray pages(File root, String id) {
        String[] files = chapter(root, id).list((dir, name) -> name.matches("[0-9]{6}\\.(?:jpeg|png|gif|webp|avif|bmp|ico)"));
        JSONArray result = new JSONArray();
        if (files == null) return result;
        Arrays.sort(files);
        for (String file : files) result.put(file);
        return result;
    }

    static JSONObject download(File root, JSONObject args) throws Exception {
        JSONArray pages = args.getJSONArray("pages");
        if (pages.length() == 0 || pages.length() > 2000) throw new IllegalArgumentException("Invalid page count");
        String id = UUID.randomUUID().toString();
        File directory = chapter(root, id);
        File stage = new File(directory.getParentFile(), ".partial-" + id);
        if (!stage.mkdirs()) throw new IllegalStateException("Cannot create download directory");
        try {
            for (int i = 0; i < pages.length(); i++) {
                JSONObject page = pages.getJSONObject(i);
                byte[] bytes = image(page.getString("url"), page.optString("referer", null));
                String type = mime(bytes);
                String extension = type.equals("image/x-icon") ? "ico" : type.substring(6);
                String name = String.format(java.util.Locale.ROOT, "%06d.%s", i + 1, extension);
                Files.write(new File(stage, name).toPath(), bytes);
            }
            Files.move(stage.toPath(), directory.toPath());
            return new JSONObject().put("ok", true).put("dir", id).put("cbz", "").put("count", pages.length());
        } finally {
            File[] files = stage.listFiles();
            if (files != null) for (File file : files) Files.deleteIfExists(file.toPath());
            Files.deleteIfExists(stage.toPath());
        }
    }
}
