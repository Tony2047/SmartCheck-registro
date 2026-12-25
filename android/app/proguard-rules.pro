# Keep JS bridge methods
-keepclassmembers class it.smartcheck.app.MainActivity$SmartCheckJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
