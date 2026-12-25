plugins {
    alias(libs.plugins.android.application) apply false
    // AGP compiles Kotlin itself; this only chooses the compiler version.
    alias(libs.plugins.kotlin.android) apply false
}
