package com.antigravity.termuxmobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

public class MainActivity extends AppCompatActivity {
    private static final String TERMUX_PKG = "com.termux";
    private static final String TERMUX_RUN_SERVICE = "com.termux.app.RunCommandService";
    private static final String TERMUX_RUN_ACTION = "com.termux.RUN_COMMAND";
    private static final String TERMUX_RUN_PERMISSION = "com.termux.permission.RUN_COMMAND";
    private static final String TERMUX_BASH = "/data/data/com.termux/files/usr/bin/bash";
    private static final String TERMUX_HOME = "/data/data/com.termux/files/home";
    private static final String DEFAULT_PROJECT_DIR =
            "/data/data/com.termux/files/home/projects/Antigravity-CLI-Termux-web-app-";
    private static final String ASSET_ORIGIN = "https://appassets.androidplatform.net";
    private static final String START_URL = ASSET_ORIGIN + "/index.html";

    private static final int REQ_TERMUX_PERMISSION = 1001;
    private static final int REQ_AUDIO_PERMISSION = 1002;

    private WebView webView;
    private ValueCallback<Uri[]> pendingFileCallback;
    private PermissionRequest pendingWebPermission;

    private final ActivityResultLauncher<Intent> filePickerLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (pendingFileCallback == null) return;
                Uri[] uris = null;
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                    Intent data = result.getData();
                    if (data.getClipData() != null) {
                        int count = data.getClipData().getItemCount();
                        uris = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            uris[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        uris = new Uri[]{data.getData()};
                    }
                }
                pendingFileCallback.onReceiveValue(uris);
                pendingFileCallback = null;
            });

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        setContentView(webView);

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this) {
                    @Nullable
                    @Override
                    public WebResourceResponse handle(@NonNull String path) {
                        String normalized = (path == null || path.isEmpty() || "/".equals(path))
                                ? "index.html"
                                : path;
                        return super.handle("www/" + normalized);
                    }
                })
                .build();

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        webView.addJavascriptInterface(new TermuxNativeBridge(), "AntigravityAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (url != null && "appassets.androidplatform.net".equals(url.getHost())) {
                    return assetLoader.shouldInterceptRequest(url);
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (url == null) return false;
                String host = url.getHost();
                if ("appassets.androidplatform.net".equals(host)
                        || "127.0.0.1".equals(host)
                        || "localhost".equals(host)) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException ignored) {
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (pendingFileCallback != null) {
                    pendingFileCallback.onReceiveValue(null);
                }
                pendingFileCallback = filePathCallback;
                Intent intent;
                try {
                    intent = fileChooserParams.createIntent();
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                } catch (Exception e) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    filePickerLauncher.launch(intent);
                    return true;
                } catch (ActivityNotFoundException e) {
                    pendingFileCallback = null;
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    String[] resources = request.getResources();
                    boolean needsAudio = false;
                    for (String res : resources) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                            needsAudio = true;
                            break;
                        }
                    }
                    if (needsAudio && ContextCompat.checkSelfPermission(
                            MainActivity.this, Manifest.permission.RECORD_AUDIO
                    ) != PackageManager.PERMISSION_GRANTED) {
                        pendingWebPermission = request;
                        ActivityCompat.requestPermissions(
                                MainActivity.this,
                                new String[]{Manifest.permission.RECORD_AUDIO},
                                REQ_AUDIO_PERMISSION
                        );
                    } else {
                        request.grant(resources);
                    }
                });
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack();
                } else {
                    moveTaskToBack(true);
                }
            }
        });

        // Auto-start Termux bridge in the background if permission is already granted
        if (hasTermuxRunPermission()) {
            launchTermuxCommand(
                    "cd \"" + DEFAULT_PROJECT_DIR + "\" && ./start-termux.sh --daemon",
                    true
            );
        }

        webView.loadUrl(START_URL);
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            @NonNull String[] permissions,
            @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_AUDIO_PERMISSION && pendingWebPermission != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingWebPermission.grant(pendingWebPermission.getResources());
            } else {
                pendingWebPermission.deny();
            }
            pendingWebPermission = null;
        } else if (requestCode == REQ_TERMUX_PERMISSION) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                launchTermuxCommand(
                        "cd \"" + DEFAULT_PROJECT_DIR + "\" && ./start-termux.sh --daemon",
                        true
                );
            }
        }
    }

    private boolean hasTermuxRunPermission() {
        return ContextCompat.checkSelfPermission(this, TERMUX_RUN_PERMISSION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private String launchTermuxCommand(String bashCommand, boolean background) {
        JSONObject result = new JSONObject();
        try {
            if (!hasTermuxRunPermission()) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{TERMUX_RUN_PERMISSION},
                        REQ_TERMUX_PERMISSION
                );
                result.put("ok", false);
                result.put("needsPermission", true);
                result.put("message", "Requested Termux RUN_COMMAND permission. Tap Allow and try again.");
                return result.toString();
            }

            Intent intent = new Intent();
            intent.setClassName(TERMUX_PKG, TERMUX_RUN_SERVICE);
            intent.setAction(TERMUX_RUN_ACTION);
            intent.putExtra("com.termux.RUN_COMMAND_PATH", TERMUX_BASH);
            intent.putExtra("com.termux.RUN_COMMAND_ARGUMENTS", new String[]{"-lc", bashCommand});
            intent.putExtra("com.termux.RUN_COMMAND_WORKDIR", TERMUX_HOME);
            intent.putExtra("com.termux.RUN_COMMAND_BACKGROUND", background);
            intent.putExtra("com.termux.RUN_COMMAND_SESSION_ACTION", "0");

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(intent);
            } else {
                startService(intent);
            }

            result.put("ok", true);
            result.put("message", "Sent start command to Termux.");
        } catch (SecurityException e) {
            try {
                result.put("ok", false);
                result.put("message",
                        "Permission denied. Enable 'allow-external-apps = true' in ~/.termux/termux.properties and grant Termux RUN_COMMAND permission.");
            } catch (Exception ignored) {
            }
        } catch (Exception e) {
            try {
                result.put("ok", false);
                result.put("message", "Could not reach Termux: " + e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return result.toString();
    }

    private final class TermuxNativeBridge {
        @JavascriptInterface
        public boolean isNativeApp() {
            return true;
        }

        @JavascriptInterface
        public boolean hasTermuxPermission() {
            return hasTermuxRunPermission();
        }

        @JavascriptInterface
        public void requestTermuxPermission() {
            runOnUiThread(() -> ActivityCompat.requestPermissions(
                    MainActivity.this,
                    new String[]{TERMUX_RUN_PERMISSION},
                    REQ_TERMUX_PERMISSION
            ));
        }

        @JavascriptInterface
        public String startTermuxBridge() {
            return launchTermuxCommand(
                    "cd \"" + DEFAULT_PROJECT_DIR + "\" && ./start-termux.sh --daemon",
                    true
            );
        }

        @JavascriptInterface
        public String startAgyRemote() {
            return launchTermuxCommand("agy remote-control start", true);
        }

        @JavascriptInterface
        public boolean openTermux() {
            Intent launch = getPackageManager().getLaunchIntentForPackage(TERMUX_PKG);
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(launch);
                return true;
            }
            return false;
        }
    }
}
