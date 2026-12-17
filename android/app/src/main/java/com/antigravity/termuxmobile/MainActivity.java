package com.antigravity.termuxmobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends AppCompatActivity {
    private static final String TERMUX_PKG = "com.termux";
    private static final String TERMUX_RUN_SERVICE = "com.termux.app.RunCommandService";
    private static final String TERMUX_RUN_ACTION = "com.termux.RUN_COMMAND";
    private static final String TERMUX_RUN_PERMISSION = "com.termux.permission.RUN_COMMAND";
    private static final String TERMUX_BASH = "/data/data/com.termux/files/usr/bin/bash";
    private static final String TERMUX_HOME = "/data/data/com.termux/files/home";
    private static final String DEFAULT_PROJECT_DIR =
            "/data/data/com.termux/files/home/projects/Antigravity-CLI-Termux-web-app-";

    private static final String LIVE_ORIGIN = "http://127.0.0.1:8787";
    private static final String LIVE_HEALTH_URL = LIVE_ORIGIN + "/health";
    private static final String ASSET_ORIGIN = "https://appassets.androidplatform.net";
    private static final String BUNDLED_URL = ASSET_ORIGIN + "/index.html";

    private static final int REQ_TERMUX_PERMISSION = 1001;
    private static final int REQ_AUDIO_PERMISSION = 1002;

    private static final int SURFACE_BG_COLOR = Color.parseColor("#0A0A0A");
    private FrameLayout rootContainer;
    private WebView webView;
    private LinearLayout splashOverlay;
    private ProgressBar splashSpinner;
    private TextView splashStatus;
    private LinearLayout splashActions;
    private Button grantPermButton;

    private WebViewAssetLoader assetLoader;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean connecting = new AtomicBoolean(false);
    private volatile boolean hasLoadedPage = false;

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

    private void applyFullscreenMode() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            getWindow().setAttributes(lp);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setNavigationBarContrastEnforced(false);
            getWindow().setStatusBarContrastEnforced(false);
        }
        WindowInsetsControllerCompat insetsController =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
            insetsController.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            insetsController.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyFullscreenMode();
        }
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        applyFullscreenMode();

        WebViewAssetLoader.AssetsPathHandler assetsHandler =
                new WebViewAssetLoader.AssetsPathHandler(this);
        assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", path -> {
                    String normalized = (path == null || path.isEmpty() || "/".equals(path))
                            ? "index.html"
                            : path;
                    return assetsHandler.handle("www/" + normalized);
                })
                .build();

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(SURFACE_BG_COLOR);

        // True 100% edge-to-edge fullscreen: zero top/bottom system-bar letterbox padding;
        // only lift the bottom edge when the soft keyboard (IME) is open.
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer, (v, windowInsets) -> {
            Insets imeInsets = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(0, 0, 0, imeInsets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        webView = createConfiguredWebView();
        webView.setVisibility(View.INVISIBLE);
        rootContainer.addView(
                webView,
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                )
        );

        splashOverlay = buildSplashOverlay();
        rootContainer.addView(
                splashOverlay,
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                )
        );

        setContentView(rootContainer);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    moveTaskToBack(true);
                }
            }
        });

        bootAndConnect(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyFullscreenMode();
        if (webView != null) {
            webView.onResume();
        }
        // Never reload an already-loaded page on resume (prevents Chrome-style refresh on minimize).
        // Only check if the server came up while the user is still waiting on the boot splash.
        if (!hasLoadedPage && !connecting.get()) {
            checkServerQuietlyOnResume();
        }
    }

    @Override
    protected void onDestroy() {
        executor.shutdownNow();
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView createConfiguredWebView() {
        WebView view = new WebView(this);
        view.setBackgroundColor(SURFACE_BG_COLOR);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setVerticalScrollBarEnabled(false);
        view.setHorizontalScrollBarEnabled(false);

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        // Lock mobile layout: never switch to Desktop Site or zoom chrome
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);

        view.addJavascriptInterface(new TermuxNativeBridge(), "AntigravityAndroid");

        view.setWebViewClient(new WebViewClient() {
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

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && (url.startsWith(LIVE_ORIGIN) || url.startsWith(ASSET_ORIGIN))) {
                    hasLoadedPage = true;
                    revealWebView();
                }
            }

            @Override
            public void onReceivedError(
                    WebView view,
                    WebResourceRequest request,
                    WebResourceError error
            ) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame() && !hasLoadedPage) {
                    showSplashFallback("Could not reach local Termux server on port 8787.");
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (rootContainer != null && webView == view) {
                    rootContainer.removeView(view);
                    view.destroy();
                    hasLoadedPage = false;
                    webView = createConfiguredWebView();
                    webView.setVisibility(View.INVISIBLE);
                    rootContainer.addView(
                            webView,
                            0,
                            new FrameLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT
                            )
                    );
                    showSplashLoading("Restoring session…");
                    bootAndConnect(true);
                    return true;
                }
                return false;
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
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

        return view;
    }

    private LinearLayout buildSplashOverlay() {
        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(SURFACE_BG_COLOR);
        int padH = dp(28);
        overlay.setPadding(padH, dp(32), padH, dp(32));

        TextView title = new TextView(this);
        title.setText("Antigravity");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        title.setGravity(Gravity.CENTER);
        overlay.addView(title);

        splashSpinner = new ProgressBar(this);
        splashSpinner.setIndeterminate(true);
        LinearLayout.LayoutParams spinnerLp = new LinearLayout.LayoutParams(dp(28), dp(28));
        spinnerLp.topMargin = dp(20);
        overlay.addView(splashSpinner, spinnerLp);

        splashStatus = new TextView(this);
        splashStatus.setText("Connecting to Termux bridge…");
        splashStatus.setTextColor(Color.parseColor("#9CA3AF"));
        splashStatus.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        splashStatus.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        statusLp.topMargin = dp(14);
        overlay.addView(splashStatus, statusLp);

        splashActions = new LinearLayout(this);
        splashActions.setOrientation(LinearLayout.VERTICAL);
        splashActions.setGravity(Gravity.CENTER_HORIZONTAL);
        splashActions.setVisibility(View.GONE);
        LinearLayout.LayoutParams actionsLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        actionsLp.topMargin = dp(24);
        overlay.addView(splashActions, actionsLp);

        grantPermButton = createPillButton("Allow Termux Auto-Start", true);
        grantPermButton.setOnClickListener(v -> ActivityCompat.requestPermissions(
                MainActivity.this,
                new String[]{TERMUX_RUN_PERMISSION},
                REQ_TERMUX_PERMISSION
        ));
        splashActions.addView(grantPermButton, createButtonLayoutParams(0));

        Button retryBtn = createPillButton("Start & Connect Bridge", true);
        retryBtn.setOnClickListener(v -> bootAndConnect(true));
        splashActions.addView(retryBtn, createButtonLayoutParams(10));

        Button openTermuxBtn = createPillButton("Open Termux", false);
        openTermuxBtn.setOnClickListener(v -> launchTermuxApp());
        splashActions.addView(openTermuxBtn, createButtonLayoutParams(10));

        Button offlineBtn = createPillButton("Open Offline UI", false);
        offlineBtn.setOnClickListener(v -> loadUrlIntoWebView(BUNDLED_URL));
        splashActions.addView(offlineBtn, createButtonLayoutParams(10));

        return overlay;
    }

    private Button createPillButton(String label, boolean primary) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        btn.setTextColor(primary ? Color.BLACK : Color.WHITE);
        btn.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        btn.setPadding(dp(20), dp(12), dp(20), dp(12));

        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(999));
        if (primary) {
            bg.setColor(Color.WHITE);
        } else {
            bg.setColor(Color.parseColor("#18181B"));
            bg.setStroke(dp(1), Color.parseColor("#2E2E34"));
        }
        btn.setBackground(bg);
        return btn;
    }

    private LinearLayout.LayoutParams createButtonLayoutParams(int topMarginDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                dp(250),
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.topMargin = dp(topMarginDp);
        return lp;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }

    private void showSplashLoading(String statusMessage) {
        runOnUiThread(() -> {
            if (splashOverlay != null) {
                splashOverlay.setVisibility(View.VISIBLE);
            }
            if (splashSpinner != null) {
                splashSpinner.setVisibility(View.VISIBLE);
            }
            if (splashStatus != null) {
                splashStatus.setText(statusMessage);
            }
            if (splashActions != null) {
                splashActions.setVisibility(View.GONE);
            }
        });
    }

    private void showSplashFallback(String statusMessage) {
        runOnUiThread(() -> {
            if (splashOverlay != null) {
                splashOverlay.setVisibility(View.VISIBLE);
            }
            if (splashSpinner != null) {
                splashSpinner.setVisibility(View.GONE);
            }
            if (splashStatus != null) {
                splashStatus.setText(statusMessage);
            }
            if (grantPermButton != null) {
                grantPermButton.setVisibility(hasTermuxRunPermission() ? View.GONE : View.VISIBLE);
            }
            if (splashActions != null) {
                splashActions.setVisibility(View.VISIBLE);
            }
        });
    }

    private void revealWebView() {
        runOnUiThread(() -> {
            if (webView != null) {
                webView.setVisibility(View.VISIBLE);
            }
            if (splashOverlay != null) {
                splashOverlay.setVisibility(View.GONE);
            }
        });
    }

    private void loadUrlIntoWebView(String url) {
        runOnUiThread(() -> {
            if (webView != null) {
                webView.loadUrl(url);
            }
        });
    }

    private boolean isBridgeHealthy() {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(LIVE_HEALTH_URL);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(600);
            conn.setReadTimeout(600);
            int code = conn.getResponseCode();
            return code >= 200 && code < 400;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void checkServerQuietlyOnResume() {
        executor.execute(() -> {
            if (!hasLoadedPage && isBridgeHealthy()) {
                loadUrlIntoWebView(LIVE_ORIGIN);
            }
        });
    }

    private void bootAndConnect(boolean allowAutoStart) {
        if (!connecting.compareAndSet(false, true)) {
            return;
        }
        showSplashLoading("Connecting to Termux bridge…");
        executor.execute(() -> {
            try {
                if (isBridgeHealthy()) {
                    loadUrlIntoWebView(LIVE_ORIGIN);
                    return;
                }

                if (allowAutoStart && hasTermuxRunPermission()) {
                    showSplashLoading("Starting Termux server…");
                    launchTermuxCommand(
                            "cd \"" + DEFAULT_PROJECT_DIR + "\" && ./start-termux.sh --daemon",
                            true
                    );

                    for (int attempt = 0; attempt < 12; attempt++) {
                        try {
                            Thread.sleep(400);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            return;
                        }
                        if (isBridgeHealthy()) {
                            loadUrlIntoWebView(LIVE_ORIGIN);
                            return;
                        }
                    }
                    showSplashFallback("Termux bridge didn't respond yet. Retry, open Termux, or use the offline UI.");
                } else if (!hasTermuxRunPermission()) {
                    showSplashFallback("Server is stopped. Grant Termux permission for 1-tap auto-start, or start it in Termux.");
                } else {
                    showSplashFallback("Termux bridge is not running on port 8787.");
                }
            } finally {
                connecting.set(false);
            }
        });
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
                if (!hasLoadedPage) {
                    bootAndConnect(true);
                } else {
                    launchTermuxCommand(
                            "cd \"" + DEFAULT_PROJECT_DIR + "\" && ./start-termux.sh --daemon",
                            true
                    );
                }
            }
        }
    }

    private boolean hasTermuxRunPermission() {
        return ContextCompat.checkSelfPermission(this, TERMUX_RUN_PERMISSION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean launchTermuxApp() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(TERMUX_PKG);
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(launch);
            return true;
        }
        return false;
    }

    private String launchTermuxCommand(String bashCommand, boolean background) {
        JSONObject result = new JSONObject();
        try {
            if (!hasTermuxRunPermission()) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{TERMUX_RUN_PERMISSION},
                        REQ_TERMUX_PERMISSION
                ));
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
            return launchTermuxApp();
        }

        @JavascriptInterface
        public void reloadLive() {
            runOnUiThread(() -> {
                hasLoadedPage = false;
                bootAndConnect(true);
            });
        }

        @JavascriptInterface
        public void loadBundled() {
            loadUrlIntoWebView(BUNDLED_URL);
        }
    }
}
