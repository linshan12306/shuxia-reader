package com.self.reader;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 热更新的纯工具方法：不依赖任何 android.* 接口，方便在电脑上用 javac/java 直接单测。
 * 版本比较、sha256 校验、解压（带 zip slip 防护）、目录删除、文本读写。
 */
public final class HotUtil {

    private HotUtil() {}

    /* 版本号比较：只比数字段，3.23.10 > 3.23.9；缺段按 0 补。返回 -1/0/1 */
    public static int verCmp(String a, String b) {
        List<Integer> x = nums(a), y = nums(b);
        int n = Math.max(x.size(), y.size());
        for (int i = 0; i < n; i++) {
            int vx = i < x.size() ? x.get(i) : 0;
            int vy = i < y.size() ? y.get(i) : 0;
            if (vx != vy) return vx > vy ? 1 : -1;
        }
        return 0;
    }

    private static List<Integer> nums(String s) {
        List<Integer> out = new ArrayList<>();
        if (s == null) return out;
        StringBuilder cur = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= '0' && c <= '9') cur.append(c);
            else if (cur.length() > 0) { out.add(parse(cur.toString())); cur.setLength(0); }
        }
        if (cur.length() > 0) out.add(parse(cur.toString()));
        return out;
    }

    private static int parse(String s) {
        try { return Integer.parseInt(s); } catch (Exception e) { return 0; }
    }

    /* 文件 sha256，小写十六进制 */
    public static String sha256(File f) {
        InputStream in = null;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            in = new FileInputStream(f);
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            StringBuilder sb = new StringBuilder();
            for (byte b : md.digest()) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        } finally {
            close(in);
        }
    }

    /* 解压到 dst（必须已存在）。返回 true 表示全部条目成功落地，且没有任何不安全的路径 */
    public static boolean unzip(File zip, File dst) {
        String base = dst.getAbsolutePath() + File.separator;
        ZipInputStream zin = null;
        try {
            zin = new ZipInputStream(new FileInputStream(zip), Charset.forName("UTF-8"));
            ZipEntry e;
            byte[] buf = new byte[8192];
            while ((e = zin.getNextEntry()) != null) {
                String name = e.getName();
                if (name == null || name.isEmpty()) continue;
                // 防 zip slip：不允许绝对路径 / ../ / 反斜杠穿越
                if (name.startsWith("/") || name.startsWith("\\") || name.contains("..")) return false;
                File out = new File(dst, name);
                String path = out.getAbsolutePath();
                if (!path.startsWith(base) && !path.equals(dst.getAbsolutePath())) return false;
                if (e.isDirectory()) {
                    if (!out.exists() && !out.mkdirs()) return false;
                    continue;
                }
                File parent = out.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) return false;
                OutputStream os = null;
                try {
                    os = new FileOutputStream(out);
                    int n;
                    while ((n = zin.read(buf)) > 0) os.write(buf, 0, n);
                } finally {
                    close(os);
                }
                zin.closeEntry();
            }
            return true;
        } catch (Exception ex) {
            return false;
        } finally {
            close(zin);
        }
    }

    public static boolean deleteTree(File f) {
        if (f == null || !f.exists()) return true;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        try { return f.delete(); } catch (Exception e) { return false; }
    }

    public static String readText(File f) {
        if (f == null || !f.exists()) return "";
        InputStream in = null;
        try {
            in = new FileInputStream(f);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return new String(bo.toByteArray(), Charset.forName("UTF-8"));
        } catch (Exception e) {
            return "";
        } finally {
            close(in);
        }
    }

    public static boolean writeText(File f, String s) {
        File parent = f.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) return false;
        OutputStream os = null;
        try {
            os = new FileOutputStream(f);
            os.write(s.getBytes(Charset.forName("UTF-8")));
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            close(os);
        }
    }

    private static void close(java.io.Closeable c) {
        if (c != null) try { c.close(); } catch (IOException ignored) {}
    }
}
