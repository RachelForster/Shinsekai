# Chaquopy JNI/reflection bridges required when R8 minification is enabled in release builds.
-keep class com.chaquo.python.** { *; }
-keepclassmembers class com.chaquo.python.** { *; }
-keep class studio.shinsekai.MainActivity { *; }
-keep class studio.shinsekai.MainActivity$ShinsekaiAndroidBridge { *; }
-keep class studio.shinsekai.P2pKeepaliveService { *; }
-keep class studio.shinsekai.FloatingCompanionService { *; }
-keepclassmembers class studio.shinsekai.** {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclasseswithmembernames class * {
    native <methods>;
}
