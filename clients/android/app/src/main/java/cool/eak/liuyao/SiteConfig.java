package cool.eak.liuyao;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import java.util.ArrayList;
import java.util.List;

final class SiteConfig {
    final String url;
    final String fallbackUrl;
    SiteConfig(String url, String fallbackUrl) { this.url=url; this.fallbackUrl=fallbackUrl; }

    static String safeUrl(String value) {
        if(value == null || value.length() > 2048) return null;
        try {
            URI uri=new URI(value.trim());
            if(!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null || uri.getRawQuery()!=null || uri.getRawFragment()!=null) return null;
            return uri.toASCIIString();
        } catch(Exception e) { return null; }
    }
    static boolean sameOrigin(String a,String b) {
        try {
            URI x = new URI(a), y = new URI(b);
            return "https".equalsIgnoreCase(x.getScheme()) && "https".equalsIgnoreCase(y.getScheme()) &&
                x.getHost()!=null && x.getHost().equalsIgnoreCase(y.getHost()) &&
                (x.getPort()<0?443:x.getPort())==(y.getPort()<0?443:y.getPort());
        } catch(Exception e) { return false; }
    }
    static SiteConfig parse(String json) {
        try {
            JSONObject value=new JSONObject(json);
            if(value.optInt("schema",-1)!=1 || !(value.opt("url") instanceof String)) return null;
            String main=safeUrl(value.getString("url"));
            if(main==null) return null;
            String fallback=null;
            if(value.has("fallbackUrl")&&!value.isNull("fallbackUrl")) {
                if(!(value.opt("fallbackUrl") instanceof String)) return null;
                fallback=safeUrl(value.getString("fallbackUrl"));
                if(fallback==null) return null;
            }
            return new SiteConfig(main,main.equals(fallback)?null:fallback);
        } catch(Exception e) { return null; }
    }
    String toJson() {
        try { return new JSONObject().put("schema",1).put("url",url).put("fallbackUrl",fallbackUrl==null?JSONObject.NULL:fallbackUrl).toString(); }
        catch(Exception e) { throw new IllegalStateException(e); }
    }
    List<String> candidates(String manual) {
        List<String> result=new ArrayList<>();
        if(safeUrl(manual)!=null) result.add(safeUrl(manual));
        else { result.add(url); if(fallbackUrl!=null) result.add(fallbackUrl); }
        return result;
    }
    static SiteConfig fetch() {
        HttpsURLConnection connection=null;
        try {
            connection=(HttpsURLConnection)new URL(BuildConfig.CONFIG_URL).openConnection();
            connection.setConnectTimeout(1800);
            connection.setReadTimeout(1800);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept","application/json");
            if(connection.getResponseCode()!=200) return null;
            if(connection.getContentLength()>16384) return null;
            try(InputStream in=connection.getInputStream(); ByteArrayOutputStream out=new ByteArrayOutputStream()) {
                byte[] buffer=new byte[2048]; int n;
                while((n=in.read(buffer))!=-1) {
                    if(out.size()+n>16384) return null;
                    out.write(buffer,0,n);
                }
                return parse(new String(out.toByteArray(), StandardCharsets.UTF_8));
            }
        } catch(Exception e) { return null; }
        finally { if(connection!=null) connection.disconnect(); }
    }
}
