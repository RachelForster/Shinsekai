# Chaquopy JNI/reflection bridges required when R8 minification is enabled in release builds.
-keep class com.chaquo.python.** { *; }
-keepclassmembers class com.chaquo.python.** { *; }
-keep class studio.shinsekai.MainActivity { *; }
-keepclasseswithmembernames class * {
    native <methods>;
}
