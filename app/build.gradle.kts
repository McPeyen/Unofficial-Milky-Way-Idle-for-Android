plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "com.mcpeyen.unofficialmilkywayidle"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.mcpeyen.unofficialmilkywayidle"
        minSdk = 28
        targetSdk = 35
        versionCode = 100
        versionName = "1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        debug {
            // Installs next to the released app instead of clashing with its signature and data
            // -PdevName=trial makes a second one, for tests on a phone where the .dev app is in use
            applicationIdSuffix = "." + (findProperty("devName") ?: "dev")
            versionNameSuffix = "-dev"
        }
        release {
            // 1.0 has a new signing key. Under the old id Android would refuse to install it over 0.60; as an app of its own it goes beside it
            applicationIdSuffix = ".app"
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    kotlinOptions {
        jvmTarget = "11"
    }
    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.core.splashscreen)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.recyclerview)
    implementation(libs.androidx.webkit)
    implementation(libs.material)

    testImplementation(libs.junit)
    testImplementation(libs.org.json)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
}
