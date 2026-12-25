-keepattributes JavascriptInterface
-keepclassmembers class it.smartcheck.app.MainActivity$NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class it.smartcheck.app.** { *; }
