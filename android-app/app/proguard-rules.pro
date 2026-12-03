# Keep JavaScript interface methods callable from WebView
-keepattributes *Annotation*
-keep class com.shrey.nirmasmartattendance.ExtensionBridge {
    *;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
