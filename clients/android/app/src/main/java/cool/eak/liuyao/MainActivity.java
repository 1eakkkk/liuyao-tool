package cool.eak.liuyao;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;
import org.json.JSONTokener;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String RELEASES="https://github.com/1eakkkk/liuyao-tool/releases";
    private static final int SAVE_REQUEST=44, FILE_REQUEST=45;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newCachedThreadPool();
    private SharedPreferences prefs;
    private SiteConfig config;
    private String manual, activeUrl;
    private WebView web;
    private TextView status;
    private LinearLayout root, recovery;
    private List<String> urls=new ArrayList<>();
    private int generation=0, attempt=0;
    private boolean loading=false;
    private byte[] pendingExport;
    private String pendingMime="application/json";
    private ValueCallback<Uri[]> fileCallback;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs=getSharedPreferences("client-site",MODE_PRIVATE);
        config=SiteConfig.parse(prefs.getString("config",""));
        if(config==null) config=SiteConfig.parse(BuildConfig.SITE_JSON);
        manual=SiteConfig.safeUrl(prefs.getString("manual",null));
        root=new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(Color.rgb(245,240,229));
        LinearLayout bar=new LinearLayout(this); bar.setGravity(Gravity.CENTER_VERTICAL); bar.setPadding(dp(12),0,dp(8),0); bar.setBackgroundColor(Color.rgb(35,56,50));
        TextView name=new TextView(this); name.setText("一念六爻"); name.setTextSize(16);name.setTextColor(Color.WHITE);
        bar.addView(name,new LinearLayout.LayoutParams(0,dp(44),1)); name.setGravity(Gravity.CENTER_VERTICAL);
        Button menu=new Button(this); menu.setText("菜单"); menu.setTextColor(Color.WHITE); menu.setBackgroundColor(Color.TRANSPARENT); menu.setContentDescription("客户端菜单");
        bar.addView(menu,new LinearLayout.LayoutParams(dp(78),dp(44))); menu.setOnClickListener(v -> showMenu(menu));
        root.addView(bar);
        web=new WebView(this); root.addView(web,new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,0,1));
        recovery=new LinearLayout(this); recovery.setOrientation(LinearLayout.VERTICAL); recovery.setGravity(Gravity.CENTER); recovery.setPadding(dp(24),dp(20),dp(24),dp(20));
        status=new TextView(this); status.setTextColor(Color.rgb(35,56,50)); status.setTextSize(17); status.setGravity(Gravity.CENTER); recovery.addView(status);
        Button retry=new Button(this); retry.setText("重新连接"); retry.setOnClickListener(v -> connect()); recovery.addView(retry);
        Button settings=new Button(this); settings.setText("网站地址设置"); settings.setOnClickListener(v -> showSettings()); recovery.addView(settings);
        root.addView(recovery,new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,0,1));
        setContentView(root);
        configureWeb();
        connect();
    }
    private int dp(float value) { return Math.round(value*getResources().getDisplayMetrics().density); }
    private void showStatus(String message) {
        web.setVisibility(View.GONE); recovery.setVisibility(View.VISIBLE); status.setText(message);
    }
    private void connect() {
        final int token=++generation;
        activeUrl=null; loading=false; web.stopLoading(); showStatus("正在连接六爻网站…");
        if(manual!=null) { begin(token); return; }
        // A bounded background lookup leaves the baked-in/cached address available offline.
        handler.postDelayed(()->{ if(token==generation && activeUrl==null && attempt==-1) begin(token); },4000);
        attempt=-1;
        worker.execute(()->{
            SiteConfig fetched=SiteConfig.fetch();
            handler.post(()->{
                if(token!=generation || isFinishing() || isDestroyed() || attempt!=-1) return;
                if(fetched!=null) { config=fetched; prefs.edit().putString("config",config.toJson()).apply(); }
                begin(token);
            });
        });
    }
    private void begin(int token) {
        if(token!=generation || isDestroyed() || isFinishing()) return;
        urls=config.candidates(manual); attempt=0; next(token);
    }
    private void next(int token) {
        if(token!=generation || isDestroyed() || isFinishing()) return;
        activeUrl=null; loading=false; web.stopLoading();
        if(attempt>=urls.size()) { showStatus("暂时无法连接网站。请检查网络，或在菜单中修改可信 HTTPS 网站地址。"); return; }
        final String url=urls.get(attempt++);
        activeUrl=url; loading=true;
        status.setText("正在连接 "+Uri.parse(url).getHost()+"…");
        web.loadUrl(url);
        handler.postDelayed(()->{ if(token==generation&&loading&&url.equals(activeUrl)) next(token); },15000);
    }
    private void failed(String url) {
        if(activeUrl==null || !SiteConfig.sameOrigin(activeUrl,url)) return;
        if(loading) next(generation);
        else { activeUrl=null; web.stopLoading(); showStatus("网站连接中断，请重试。"); }
    }
    private void configureWeb() {
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false); s.setAllowUniversalAccessFromFileURLs(false); s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString()+" LiuyaoAndroid/1");
        s.setSupportMultipleWindows(true); s.setJavaScriptCanOpenWindowsAutomatically(false);
        if(Build.VERSION.SDK_INT>=26) s.setSafeBrowsingEnabled(true);
        if(Build.VERSION.SDK_INT>=21) CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req) {
                if(!req.isForMainFrame()) return false;
                String url=req.getUrl().toString();
                if(activeUrl!=null&&SiteConfig.sameOrigin(activeUrl,url)) return false;
                if(req.hasGesture()) {
                    if(!req.isRedirect() && SiteConfig.sameOrigin(activeUrl,view.getUrl()) && openChatApp(url)) return true;
                    external(url);
                }
                return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,String url) {
                if(activeUrl!=null&&SiteConfig.sameOrigin(activeUrl,url)) return false;
                if(Build.VERSION.SDK_INT<24) external(url);
                return true;
            }
            @Override public void onPageFinished(WebView view,String url) {
                if(activeUrl!=null&&SiteConfig.sameOrigin(activeUrl,url)) { loading=false; recovery.setVisibility(View.GONE); web.setVisibility(View.VISIBLE); }
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest req,WebResourceError error) {
                if(req.isForMainFrame()) failed(req.getUrl().toString());
            }
            @Override public void onReceivedError(WebView view,int code,String desc,String failingUrl) {
                if(Build.VERSION.SDK_INT<23) failed(failingUrl);
            }
            @Override public void onReceivedHttpError(WebView view,WebResourceRequest req,WebResourceResponse error) {
                if(req.isForMainFrame()&&error.getStatusCode()>=400) failed(req.getUrl().toString());
            }
            @Override public void onReceivedSslError(WebView view,SslErrorHandler ssl,SslError error) { ssl.cancel(); failed(error.getUrl()); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onCreateWindow(WebView view,boolean dialog,boolean gesture,Message result) {
                if(!gesture) return false;
                WebView child=new WebView(MainActivity.this);
                child.setWebViewClient(new WebViewClient(){
                    @Override public boolean shouldOverrideUrlLoading(WebView v,String url) { external(url); child.destroy(); return true; }
                    @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req) { external(req.getUrl().toString()); child.destroy(); return true; }
                });
                ((WebView.WebViewTransport)result.obj).setWebView(child); result.sendToTarget(); return true;
            }
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params) {
                if(fileCallback!=null) fileCallback.onReceiveValue(null);
                fileCallback=callback;
                try { startActivityForResult(params.createIntent(),FILE_REQUEST); return true; }
                catch(Exception e){ fileCallback.onReceiveValue(null);fileCallback=null; return false; }
            }
        });
        web.setDownloadListener((url,ua,disposition,mime,length)->{
            if(url.startsWith("blob:")&&activeUrl!=null&&SiteConfig.sameOrigin(activeUrl,url.substring(5))) {
                // JSON/PNG exports are produced locally by the current site. Use a scoped web call
                // and OS file picker, not a global JavaScript-to-native interface.
                if(pendingExport!=null) return;
                String js="(function(){try{var x=new XMLHttpRequest();x.open('GET',"+JSONObject.quote(url)
                    +",false);x.overrideMimeType('text/plain; charset=x-user-defined');x.send();"
                    +"if(x.status!==200&&x.status!==0)return null;var r=x.responseText;"
                    +"if(!r||r.length>8388608)return null;var c=[],s=32768;"
                    +"for(var i=0;i<r.length;i+=s){var p=r.slice(i,i+s),b='';"
                    +"for(var j=0;j<p.length;j++)b+=String.fromCharCode(p.charCodeAt(j)&255);c.push(b);}"
                    +"return JSON.stringify({t:x.getResponseHeader('Content-Type')||'',b:btoa(c.join(''))});"
                    +"}catch(e){return null}})()";
                web.evaluateJavascript(js,result->{
                    try {
                        Object value=new JSONTokener(result).nextValue();
                        if(!(value instanceof String)) throw new IllegalStateException();
                        JSONObject payload=new JSONObject((String)value);
                        byte[] bytes=Base64.decode(payload.getString("b"),Base64.DEFAULT);
                        if(bytes.length==0||bytes.length>8388608) throw new IllegalStateException();
                        String headerMime=payload.optString("t","").split(";")[0].trim().toLowerCase();
                        String fallbackMime=mime!=null?mime.split(";")[0].trim().toLowerCase():"";
                        boolean hasPngMagic=bytes.length>=8&&(bytes[0]&0xff)==0x89&&bytes[1]==0x50&&bytes[2]==0x4E&&bytes[3]==0x47
                            &&bytes[4]==0x0D&&bytes[5]==0x0A&&bytes[6]==0x1A&&bytes[7]==0x0A;
                        boolean isPng="image/png".equals(headerMime)||"image/png".equals(fallbackMime)||hasPngMagic;
                        String resolvedMime=isPng?"image/png":"application/json";
                        String guessed=disposition!=null&&!disposition.isEmpty()?URLUtil.guessFileName(url,disposition,resolvedMime):"";
                        String lowerGuessed=guessed.toLowerCase();
                        boolean genericName=guessed.isEmpty()||"downloadfile.bin".equals(lowerGuessed)
                            ||"download.png".equals(lowerGuessed)||"download.json".equals(lowerGuessed);
                        String title=genericName?(isPng?"一念六爻-排盘.png":"一念六爻-卦簿备份.json"):guessed;
                        pendingExport=bytes;
                        pendingMime=resolvedMime;
                        Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(resolvedMime).putExtra(Intent.EXTRA_TITLE,title);
                        startActivityForResult(save,SAVE_REQUEST);
                    } catch(Exception e){pendingExport=null; Toast.makeText(this,"无法导出文件，请使用浏览器。",Toast.LENGTH_LONG).show();}
                });
            } else if(url.startsWith("data:image/png;base64,")) {
                if(pendingExport!=null) return;
                try {
                    byte[] bytes=Base64.decode(url.substring("data:image/png;base64,".length()),Base64.DEFAULT);
                    boolean hasPngMagic=bytes.length>=8&&(bytes[0]&0xff)==0x89&&bytes[1]==0x50&&bytes[2]==0x4E&&bytes[3]==0x47
                        &&bytes[4]==0x0D&&bytes[5]==0x0A&&bytes[6]==0x1A&&bytes[7]==0x0A;
                    if(bytes.length>8388608||!hasPngMagic) {
                        throw new IllegalStateException();
                    }
                    pendingExport=bytes;
                    pendingMime="image/png";
                    Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/png").putExtra(Intent.EXTRA_TITLE,"一念六爻-排盘.png");
                    startActivityForResult(save,SAVE_REQUEST);
                } catch(Exception e){pendingExport=null; Toast.makeText(this,"无法导出文件，请使用浏览器。",Toast.LENGTH_LONG).show();}
            } else external(url);
        });
    }
    // Only a direct tap on the active site can request one of these launchers.
    private boolean openChatApp(String url) {
        String app;
        switch(url) {
            case "dpsk://chat/new": app="com.deepseek.chat"; break;
            case "doubao://doubao-chat": app="com.larus.nova"; break;
            case "tongyi://page/root": app="com.aliyun.tongyi"; break;
            case "chatgpt://": app="com.openai.chatgpt"; break;
            default: return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(app));
        } catch(android.content.ActivityNotFoundException | SecurityException e) {
            Toast.makeText(this,"未能打开应用，请手动切换或选择网页版。",Toast.LENGTH_LONG).show();
        }
        return true;
    }

    private void external(String value) {
        try { Uri uri=Uri.parse(value); if("https".equalsIgnoreCase(uri.getScheme()) && uri.getHost()!=null && uri.getUserInfo()==null) startActivity(new Intent(Intent.ACTION_VIEW,uri)); }
        catch(Exception e){Toast.makeText(this,"无法打开外部链接",Toast.LENGTH_SHORT).show();}
    }
    private void showMenu(View anchor) {
        PopupMenu menu=new PopupMenu(this,anchor);
        String[] labels={"重新连接","网站地址设置","在浏览器中打开","检查客户端更新"};
        for(int i=0;i<labels.length;i++) menu.getMenu().add(0,i,0,labels[i]);
        menu.setOnMenuItemClickListener(item->{
            switch(item.getItemId()) {
                case 0: connect(); break;
                case 1: showSettings(); break;
                case 2: external(activeUrl!=null?activeUrl:(manual!=null?manual:config.url)); break;
                case 3: external(RELEASES); break;
            } return true;
        }); menu.show();
    }
    private void showSettings() {
        LinearLayout content=new LinearLayout(this); content.setOrientation(LinearLayout.VERTICAL);content.setPadding(dp(24),dp(8),dp(24),dp(8));
        TextView instructions=new TextView(this); instructions.setText("自动地址："+config.url+"\n只填写你信任的 HTTPS 网站。不同网站地址的历史记录和 API Key 不会自动迁移。");
        content.addView(instructions);
        EditText input=new EditText(this); input.setSingleLine(); input.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);input.setHint("留空使用自动地址");input.setText(manual==null?"":manual);content.addView(input);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("网站地址").setView(content).setNegativeButton("取消",null)
            .setNeutralButton("恢复自动",(d,w)->{manual=null;prefs.edit().remove("manual").apply();connect();})
            .setPositiveButton("保存并连接",null).create();
        dialog.setOnShowListener(d->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String value=input.getText().toString().trim(); String valid=SiteConfig.safeUrl(value);
            if(!value.isEmpty()&&valid==null){input.setError("请输入有效 HTTPS 网址，不含查询参数或登录信息");return;}
            manual=valid; prefs.edit().putString("manual",manual).apply();dialog.dismiss();connect();
        }));dialog.show();
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if(request==FILE_REQUEST&&fileCallback!=null){fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));fileCallback=null;}
        if(request==SAVE_REQUEST){
            byte[] bytes=pendingExport;pendingExport=null;
            if(result==RESULT_OK&&data!=null&&data.getData()!=null&&bytes!=null) {
                try(OutputStream out=getContentResolver().openOutputStream(data.getData())) {
                    if(out==null) throw new IllegalStateException(); out.write(bytes);
                    Toast.makeText(this,"导出成功",Toast.LENGTH_SHORT).show();
                } catch(Exception e){Toast.makeText(this,"导出失败",Toast.LENGTH_LONG).show();}
            }
        }
    }
    @Override public void onBackPressed() { if(activeUrl!=null&&web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onDestroy() { generation++;handler.removeCallbacksAndMessages(null);worker.shutdownNow();if(fileCallback!=null)fileCallback.onReceiveValue(null);web.destroy();super.onDestroy(); }
}
