# OkHttp / Okio optional platform classes
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Keep Android entry points & ViewBinding
-keep class com.opensave.video.MainActivity { *; }
-keep class com.opensave.video.databinding.** { *; }
