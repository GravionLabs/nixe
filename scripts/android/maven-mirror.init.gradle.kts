// Puts Google's mirror of Maven Central before every other repository (#1933, docs/android.md "Gradle cache
// in CI"): Maven Central answers the GitHub runners with `429`, and Gradle asks the next repository only for
// what the one before does not have (`404`). The repositories of the build files stay as the fallback.
// Only the workflows install it (into ~/.gradle/init.d), so a local build uses the same repositories as before.

val mirror = "https://maven-central.storage-download.googleapis.com/maven2/"

fun RepositoryHandler.mirrorFirst() {
    maven {
        name = "MavenCentralMirror"
        url = uri(mirror)
    }
}

// Both hooks also run for buildSrc, a build of its own.
gradle.beforeSettings {
    pluginManagement.repositories {
        mirrorFirst()
        // The default when no repository is declared, which the line above ends.
        gradlePluginPortal()
    }
    buildscript.repositories.mirrorFirst()
}

// `allprojects` runs when the projects are created, before any build script. `beforeProject` would be too late:
// the root build.gradle.kts declares the repositories of the subprojects while it is evaluated.
gradle.allprojects {
    buildscript.repositories.mirrorFirst()
    repositories.mirrorFirst()
}
