import java.io.FileInputStream
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

val extRootDir = rootProject.projectDir.parentFile

// Sync Chrome extension code & icons into Android assets before every build
val syncExtensionAssets by tasks.registering(Sync::class) {
    val targetDir = layout.projectDirectory.dir("src/main/assets/ext").asFile
    into(targetDir)
    from(File(extRootDir, "manifest.json"))
    from(File(extRootDir, "background")) { into("background") }
    from(File(extRootDir, "popup")) { into("popup") }
    from(File(extRootDir, "utils")) { into("utils") }
    from(File(extRootDir, "content")) { into("content") }
    from(File(extRootDir, "dashboard")) { into("dashboard") }
    from(File(extRootDir, "assets/icons")) {
        into("assets/icons")
        include("icon*.png")
    }

    doLast {
        val iconSrc = File(extRootDir, "assets/icons/icon128.png")
        val iconDst = layout.projectDirectory.file("src/main/res/drawable-nodpi/app_logo.png").asFile
        if (iconSrc.exists()) {
            iconDst.parentFile.mkdirs()
            iconSrc.copyTo(iconDst, overwrite = true)
        }

        // Patch manifest.json inside assets/ext for GeckoView WebExtension runtime
        val syncedManifest = File(targetDir, "manifest.json")
        if (syncedManifest.exists()) {
            @Suppress("UNCHECKED_CAST")
            val parsed = groovy.json.JsonSlurper().parse(syncedManifest) as MutableMap<String, Any?>
            parsed["browser_specific_settings"] = mapOf(
                "gecko" to mapOf("id" to "nirma-smart-attendance@shrey113")
            )
            @Suppress("UNCHECKED_CAST")
            val perms = (parsed["permissions"] as? Collection<String>)?.toMutableList() ?: mutableListOf()
            if (!perms.contains("tabs")) perms.add("tabs")
            if (!perms.contains("geckoViewAddons")) perms.add("geckoViewAddons")
            if (!perms.contains("nativeMessaging")) perms.add("nativeMessaging")
            parsed["permissions"] = perms

            @Suppress("UNCHECKED_CAST")
            val hosts = (parsed["host_permissions"] as? Collection<String>)?.toMutableList() ?: mutableListOf()
            if (!hosts.contains("https://*.nirmauni.ac.in/*")) hosts.add("https://*.nirmauni.ac.in/*")
            parsed["host_permissions"] = hosts

            @Suppress("UNCHECKED_CAST")
            val contentScripts = parsed["content_scripts"] as? List<MutableMap<String, Any?>>
            contentScripts?.firstOrNull()?.let { cs ->
                @Suppress("UNCHECKED_CAST")
                val matches = (cs["matches"] as? Collection<String>)?.toMutableList() ?: mutableListOf()
                if (!matches.contains("https://*.nirmauni.ac.in/*")) matches.add("https://*.nirmauni.ac.in/*")
                cs["matches"] = matches
            }

            parsed["background"] = mapOf(
                "scripts" to listOf("background/service-worker.js")
            )
            syncedManifest.writeText(groovy.json.JsonOutput.prettyPrint(groovy.json.JsonOutput.toJson(parsed)))
        }
    }
}

tasks.named("preBuild").configure {
    dependsOn(syncExtensionAssets)
}

// Read extension version from manifest.json so app stays in sync
val manifestFile = File(extRootDir, "manifest.json")
val extVersionName: String = if (manifestFile.exists()) {
    Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
        .find(manifestFile.readText())
        ?.groupValues?.get(1) ?: "1.1.0"
} else {
    "1.1.0"
}

val keystorePropertiesFile = rootProject.file("key.properties")
val keystoreProperties = Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
}
val releaseStoreFile = keystoreProperties.getProperty("storeFile")?.let { file(it) }
val hasReleaseKeystore = keystorePropertiesFile.exists() && releaseStoreFile?.exists() == true

android {
    namespace = "com.shrey.nirmasmartattendance"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.shrey.nirmasmartattendance"
        minSdk = 26
        targetSdk = 35
        versionCode = 110
        versionName = extVersionName

        ndk {
            // Keep APK single-ABI (arm64-v8a) to minimize GeckoView size
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = releaseStoreFile
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }

    buildTypes {
        debug {
            isDebuggable = true
            versionNameSuffix = "-debug"
        }

        release {
            isMinifyEnabled = true
            isShrinkResources = true
            isDebuggable = false
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/*.kotlin_module",
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "kotlin/**/*.kotlin_builtins"
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(libs.geckoview)
}
