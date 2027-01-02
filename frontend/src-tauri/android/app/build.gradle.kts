// Managed overlay source: frontend/src-tauri/android/app/build.gradle.kts
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
    id("com.chaquo.python")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

val keystoreProperties = Properties().apply {
    val propFile = rootProject.file("keystore.properties")
    if (propFile.exists()) {
        propFile.reader(Charsets.UTF_8).use { load(it) }
    }
}

fun resolveSigningProp(envKey: String, vararg propKeys: String): String? {
    val envValue = System.getenv(envKey)?.trim()
    if (!envValue.isNullOrEmpty()) {
        return envValue
    }
    for (propKey in propKeys) {
        val propValue = keystoreProperties.getProperty(propKey)?.trim()
        if (!propValue.isNullOrEmpty()) {
            return propValue
        }
    }
    return null
}

val releaseStoreFilePath = resolveSigningProp("ANDROID_KEYSTORE_FILE", "storeFile")
val releaseStorePassword = resolveSigningProp("ANDROID_KEYSTORE_PASSWORD", "storePassword", "password")
val releaseKeyAlias = resolveSigningProp("ANDROID_KEY_ALIAS", "keyAlias")
val releaseKeyPassword = resolveSigningProp("ANDROID_KEY_PASSWORD", "keyPassword", "password")
val hasReleaseSigning =
    !releaseStoreFilePath.isNullOrEmpty() &&
        !releaseStorePassword.isNullOrEmpty() &&
        !releaseKeyAlias.isNullOrEmpty() &&
        !releaseKeyPassword.isNullOrEmpty()

android {
    compileSdk = 36
    namespace = "studio.shinsekai"
    defaultConfig {
        // Release builds also communicate with the embedded loopback bridge (http://127.0.0.1:<port>)
        // and optional LAN Remote PC endpoints.
        manifestPlaceholders["usesCleartextTraffic"] = "true"
        applicationId = "studio.shinsekai"
        minSdk = 24
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    if (hasReleaseSigning) {
        signingConfigs {
            create("release") {
                storeFile = rootProject.file(releaseStoreFilePath!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            isMinifyEnabled = true
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                *fileTree(".") { include("**/*.pro") }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }
    buildFeatures {
        buildConfig = true
    }
}

val enabledArches = ((findProperty("archList") as? String) ?: "arm64")
    .split(",")
    .map { it.trim() }
    .filter { it.isNotEmpty() }
    .toSet()

androidComponents {
    beforeVariants { variantBuilder ->
        val abiFlavor = variantBuilder.productFlavors.firstOrNull { it.first == "abi" }?.second
        if (abiFlavor != null && abiFlavor != "universal" && abiFlavor !in enabledArches) {
            variantBuilder.enable = false
        }
    }
}

rust {
    rootDirRel = "../../../"
}

val mobilePythonStageDir = layout.buildDirectory.dir("generated/mobilePython")
val repoRootDir = file("../../../../..")

val stageMobilePythonSources by tasks.registering(Sync::class) {
    into(mobilePythonStageDir)
    val excludedPatterns = listOf(
        "**/__pycache__/**",
        "**/*.pyc",
        "**/*.pyo",
        "**/*.onnx",
        "**/*.pt",
        "**/*.pth",
        "**/*.ckpt",
        "**/*.log",
    )
    listOf(
        "sdk",
        "core",
        "ai",
        "application",
        "config",
        "i18n",
        "frontend_bridge_core",
    ).forEach { pkg ->
        from(repoRootDir.resolve(pkg)) {
            into(pkg)
            exclude(excludedPatterns)
        }
    }
    from(repoRootDir) {
        include("mobile_bridge.py", "VERSION")
    }
    from(repoRootDir.resolve("assets/system/workflow")) {
        into("assets/system/workflow")
    }
    from(repoRootDir.resolve("assets/system/sound")) {
        into("assets/system/sound")
    }
    from(repoRootDir.resolve("assets/system/picture")) {
        include("dialog_frame.png", "Icon.png", "shinsekai.png")
        into("assets/system/picture")
    }
    from(repoRootDir.resolve("assets/chat_ui_themes")) {
        into("assets/chat_ui_themes")
    }
    from(repoRootDir.resolve("assets/starter")) {
        into("assets/starter")
    }
    from(repoRootDir.resolve("assets/agent")) {
        into("assets/agent")
    }
    from(repoRootDir.resolve("tools")) {
        include("file_util.py")
        into("tools")
    }
    doLast {
        val toolsInit = mobilePythonStageDir.get().asFile.resolve("tools/__init__.py")
        if (!toolsInit.exists()) {
            toolsInit.parentFile.mkdirs()
            toolsInit.writeText("\"\"\"Mobile staged subset of tools.\"\"\"\n")
        }
    }
}

val configuredBuildPython = (findProperty("chaquopyBuildPython") as? String)
    ?.takeIf { it.isNotBlank() }
    ?: System.getenv("CHAQUOPY_BUILD_PYTHON")?.takeIf { it.isNotBlank() }
    ?: "C:/ProgramData/anaconda3/python.exe".takeIf { file(it).exists() }

val configuredIndexUrl = (findProperty("chaquopyIndexUrl") as? String)
    ?.takeIf { it.isNotBlank() }
    ?: System.getenv("CHAQUOPY_INDEX_URL")?.takeIf { it.isNotBlank() }

chaquopy {
    defaultConfig {
        version = "3.13"
        if (configuredBuildPython != null) {
            buildPython(configuredBuildPython)
        }
        pip {
            if (configuredIndexUrl != null) {
                options("--index-url", configuredIndexUrl)
            }
            options("--extra-index-url", "https://chaquo.com/pypi-13.1")
            options("--find-links", file("../../../../../wheels/android/arm64-v8a").absolutePath)
            install("pydantic-core==2.27.1")
            install("pydantic==2.10.3")
            install("jiter==0.15.0")
            install("openai==2.38.0")
            install("anthropic==0.116.0")
            install("google-genai==2.6.0")
            install("-r", "../../../../../requirements-runtime-mobile-ai.txt")
        }
    }
    sourceSets {
        getByName("main") {
            srcDir(mobilePythonStageDir.get().asFile)
        }
    }
}

tasks.matching {
    it.name.contains("Python", ignoreCase = true) || it.name == "preBuild"
}.configureEach {
    if (name != "stageMobilePythonSources") {
        dependsOn(stageMobilePythonSources)
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = "tauri.build.gradle.kts")
