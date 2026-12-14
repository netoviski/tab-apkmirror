import zlib from 'node:zlib';

export interface ProjectFile {
  path: string;
  language: string;
  description: string;
  content: string;
}

export function getAndroidProjectFiles(): ProjectFile[] {
  return [
    {
      path: 'app/src/main/AndroidManifest.xml',
      language: 'xml',
      description: 'Declara permissões QUERY_ALL_PACKAGES, POST_NOTIFICATIONS e INTERNET para ler os apps do tablet.',
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">

    <!-- Acesso à internet para consultar feeds e páginas do APKMirror -->
    <uses-permission android:name="android.permission.INTERNET" />

    <!-- Permissão obrigatória no Android 11+ para listar todos os apps instalados no tablet -->
    <uses-permission
        android:name="android.permission.QUERY_ALL_PACKAGES"
        tools:ignore="QueryAllPackagesPermission" />

    <!-- Permissão em tempo de execução no Android 13+ para notificar atualizações -->
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />

    <application
        android:allowBackup="true"
        android:icon="@android:drawable/sym_def_app_icon"
        android:label="TabMirror"
        android:supportsRtl="true"
        android:theme="@android:style/Theme.Material.Light.NoActionBar">

        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
    },
    {
      path: 'app/src/main/java/com/tabmirror/app/ApkMirrorScanner.kt',
      language: 'kotlin',
      description: 'Lê pacotes instalados via PackageManager e verifica atualizações app por app no APKMirror.',
      content: `package com.tabmirror.app

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserFactory
import java.io.StringReader
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class TabletAppInfo(
    val name: String,
    val packageName: String,
    val installedVersion: String,
    val latestVersion: String? = null,
    val releaseUrl: String? = null,
    val hasUpdate: Boolean = false,
    val checkStatus: String = "Aguardando"
)

object ApkMirrorScanner {
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .build()

    fun getDeviceSpecs(): String {
        val abi = Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64-v8a"
        return "\${Build.MANUFACTURER} \${Build.MODEL} · Android \${Build.VERSION.RELEASE} · \$abi"
    }

    fun readInstalledApps(context: Context, includeSystemApps: Boolean = false): List<TabletAppInfo> {
        val pm = context.packageManager
        val packages = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getInstalledPackages(PackageManager.PackageInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            pm.getInstalledPackages(0)
        }

        return packages.mapNotNull { pkgInfo ->
            val appInfo = pkgInfo.applicationInfo ?: return@mapNotNull null
            val isSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
            if (!includeSystemApps && isSystem) return@mapNotNull null
            if (pkgInfo.packageName == context.packageName) return@mapNotNull null

            val label = pm.getApplicationLabel(appInfo).toString()
            val version = pkgInfo.versionName ?: "1.0"
            TabletAppInfo(
                name = label,
                packageName = pkgInfo.packageName,
                installedVersion = version
            )
        }.sortedBy { it.name.lowercase() }
    }

    suspend fun checkSingleApp(app: TabletAppInfo): TabletAppInfo = withContext(Dispatchers.IO) {
        try {
            val encodedQuery = URLEncoder.encode(app.name, "UTF-8")
            val searchUrl = "https://www.apkmirror.com/?post_type=app_release&s=\$encodedQuery&feed=rss2"
            val request = Request.Builder()
                .url(searchUrl)
                .header("User-Agent", "Mozilla/5.0 (Linux; Android \${Build.VERSION.RELEASE}; \${Build.MODEL}) AppleWebKit/537.36")
                .header("Accept", "application/rss+xml, application/xml, text/xml")
                .build()

            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful || !body.contains("<rss")) {
                    // Fallback para página de busca direta no navegador se houver proteção Cloudflare
                    val fallbackUrl = "https://www.apkmirror.com/?post_type=app_release&searchtype=apk&s=\$encodedQuery"
                    return@withContext app.copy(
                        releaseUrl = fallbackUrl,
                        checkStatus = "Verificar manual no APKMirror"
                    )
                }

                val match = parseFirstMatchingRelease(body, app.name, app.packageName)
                if (match != null) {
                    val (latestVer, link) = match
                    val newer = isNewerVersion(app.installedVersion, latestVer)
                    return@withContext app.copy(
                        latestVersion = latestVer,
                        releaseUrl = link,
                        hasUpdate = newer,
                        checkStatus = if (newer) "Atualização disponível" else "Atualizado"
                    )
                }
            }

            app.copy(checkStatus = "Sem release recente")
        } catch (e: Exception) {
            app.copy(checkStatus = "Erro de rede")
        }
    }

    private fun parseFirstMatchingRelease(
        xml: String,
        appName: String,
        packageName: String
    ): Pair<String, String>? {
        val factory = XmlPullParserFactory.newInstance()
        val parser = factory.newPullParser()
        parser.setInput(StringReader(xml))

        var insideItem = false
        var currentTag = ""
        var title = ""
        var link = ""
        var content = ""

        while (parser.eventType != XmlPullParser.END_DOCUMENT) {
            when (parser.eventType) {
                XmlPullParser.START_TAG -> {
                    currentTag = parser.name
                    if (currentTag == "item") {
                        insideItem = true
                        title = ""
                        link = ""
                        content = ""
                    }
                }
                XmlPullParser.TEXT -> {
                    if (insideItem) {
                        when (currentTag) {
                            "title" -> title += parser.text
                            "link" -> link += parser.text
                            "encoded", "description" -> content += parser.text
                        }
                    }
                }
                XmlPullParser.END_TAG -> {
                    if (parser.name == "item" && insideItem) {
                        insideItem = false
                        val matchesPkg = content.contains(packageName, ignoreCase = true)
                        val matchesName = title.contains(appName, ignoreCase = true)
                        if (matchesPkg || matchesName) {
                            val versionRegex = Regex("""\\s(v?\\d+[\\w.\\-]+)(?:\\s+by\\s|$)""", RegexOption.IGNORE_CASE)
                            val ver = versionRegex.find(title)?.groupValues?.getOrNull(1)?.removePrefix("v")
                            if (!ver.isNullOrBlank() && link.isNotBlank()) {
                                return ver to link.trim()
                            }
                        }
                    }
                    currentTag = ""
                }
            }
            parser.next()
        }
        return null
    }

    fun isNewerVersion(installed: String, candidate: String): Boolean {
        val cleanA = installed.replace(Regex("[^0-9.]"), "").split(".").mapNotNull { it.toIntOrNull() }
        val cleanB = candidate.replace(Regex("[^0-9.]"), "").split(".").mapNotNull { it.toIntOrNull() }
        val len = maxOf(cleanA.size, cleanB.size)
        for (i in 0 until len) {
            val a = cleanA.getOrElse(i) { 0 }
            val b = cleanB.getOrElse(i) { 0 }
            if (b > a) return true
            if (b < a) return false
        }
        return false
    }
}
`,
    },
    {
      path: 'app/src/main/java/com/tabmirror/app/UpdateCheckWorker.kt',
      language: 'kotlin',
      description: 'Worker em segundo plano (WorkManager) que verifica atualizações periodicamente e envia notificação nativa.',
      content: `package com.tabmirror.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.delay

class UpdateCheckWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        createChannel()
        val apps = ApkMirrorScanner.readInstalledApps(applicationContext, includeSystemApps = false)
        var updatesFound = 0

        for ((index, app) in apps.take(40).withIndex()) {
            val checked = ApkMirrorScanner.checkSingleApp(app)
            if (checked.hasUpdate && checked.releaseUrl != null) {
                updatesFound++
                sendUpdateNotification(
                    id = 2000 + index,
                    appName = checked.name,
                    installed = checked.installedVersion,
                    latest = checked.latestVersion ?: "",
                    url = checked.releaseUrl
                )
            }
            delay(1200)
        }

        return Result.success()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Atualizações APKMirror",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Notifica quando um aplicativo do tablet tem nova versão no APKMirror"
            }
            val manager = applicationContext.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(channel)
        }
    }

    private fun sendUpdateNotification(
        id: Int,
        appName: String,
        installed: String,
        latest: String,
        url: String
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ActivityCompat.checkSelfPermission(applicationContext, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        val pendingIntent = PendingIntent.getActivity(
            applicationContext,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Atualização para \$appName")
            .setContentText("Versão \$latest disponível no APKMirror (instalada: \$installed)")
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .build()

        NotificationManagerCompat.from(applicationContext).notify(id, notification)
    }

    companion object {
        const val CHANNEL_ID = "apkmirror_updates"
    }
}
`,
    },
    {
      path: 'app/src/main/java/com/tabmirror/app/MainActivity.kt',
      language: 'kotlin',
      description: 'Tela principal em Jetpack Compose otimizada para tablet: solicita permissões, lê os apps e dispara varredura.',
      content: `package com.tabmirror.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        schedulePeriodicCheck()
        setContent {
            MaterialTheme {
                TabMirrorScreen()
            }
        }
    }

    private fun schedulePeriodicCheck() {
        val work = PeriodicWorkRequestBuilder<UpdateCheckWorker>(6, TimeUnit.HOURS).build()
        WorkManager.getInstance(applicationContext).enqueueUniquePeriodicWork(
            "apkmirror_tablet_sync",
            ExistingPeriodicWorkPolicy.KEEP,
            work
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TabMirrorScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var hasNotifPermission by remember {
        mutableStateOf(
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
            } else true
        )
    }

    var appsGranted by remember { mutableStateOf(false) }
    var apps by remember { mutableStateOf<List<TabletAppInfo>>(emptyList()) }
    var scanning by remember { mutableStateOf(false) }
    var scanProgress by remember { mutableStateOf(0) }

    val notifLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> hasNotifPermission = granted }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("TabMirror · Atualizações APKMirror", fontWeight = FontWeight.Bold) },
                actions = {
                    if (!hasNotifPermission && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        TextButton(onClick = {
                            notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }) {
                            Text("Permitir Notificações")
                        }
                    }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Surface(tonalElevation = 2.dp, shape = MaterialTheme.shapes.medium) {
                Column(modifier = Modifier.fillMaxWidth().padding(16.dp)) {
                    Text(ApkMirrorScanner.getDeviceSpecs(), style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        if (appsGranted) "\${apps.size} aplicativos lidos do dispositivo"
                        else "Autorize a leitura dos pacotes instalados para buscar atualizações app por app no APKMirror.",
                        style = MaterialTheme.typography.bodyMedium
                    )
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = {
                            appsGranted = true
                            apps = ApkMirrorScanner.readInstalledApps(context)
                            if (!hasNotifPermission && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            }
                        }) {
                            Text(if (appsGranted) "Recarregar Apps" else "Ler Apps do Tablet")
                        }

                        if (appsGranted && apps.isNotEmpty()) {
                            FilledTonalButton(
                                enabled = !scanning,
                                onClick = {
                                    scope.launch {
                                        scanning = true
                                        scanProgress = 0
                                        val updated = apps.toMutableList()
                                        for (i in updated.indices) {
                                            updated[i] = ApkMirrorScanner.checkSingleApp(updated[i])
                                            apps = updated.toList()
                                            scanProgress = i + 1
                                            delay(900)
                                        }
                                        scanning = false
                                    }
                                }
                            ) {
                                Text(if (scanning) "Verificando (\$scanProgress/\${apps.size})" else "Procurar no APKMirror")
                            }
                        }
                    }
                }
            }

            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(apps, key = { it.packageName }) { app ->
                    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(app.name, fontWeight = FontWeight.SemiBold)
                                Text(
                                    "\${app.packageName} · Instalada: \${app.installedVersion}",
                                    style = MaterialTheme.typography.bodySmall
                                )
                                Text(
                                    if (app.latestVersion != null) "\${app.checkStatus}: \${app.latestVersion}"
                                    else app.checkStatus,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = if (app.hasUpdate) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            TextButton(onClick = {
                                val target = app.releaseUrl
                                    ?: "https://www.apkmirror.com/?post_type=app_release&searchtype=apk&s=\${Uri.encode(app.name)}"
                                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target)))
                            }) {
                                Text(if (app.hasUpdate) "Baixar APK" else "Abrir no APKMirror")
                            }
                        }
                    }
                }
            }
        }
    }
}
`,
    },
    {
      path: 'app/build.gradle.kts',
      language: 'kotlin',
      description: 'Dependências Gradle do app Android (Compose Material3, WorkManager e OkHttp).',
      content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.tabmirror.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.tabmirror.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation(platform("androidx.compose:compose-bom:2024.11.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
`,
    },
    {
      path: 'build.gradle.kts',
      language: 'kotlin',
      description: 'Configuração raiz do projeto Gradle.',
      content: `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}
`,
    },
    {
      path: 'settings.gradle.kts',
      language: 'kotlin',
      description: 'Definição de repositórios Maven e módulo :app.',
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "TabMirrorAndroid"
include(":app")
`,
    },
    {
      path: 'gradle.properties',
      language: 'properties',
      description: 'Habilita AndroidX e memória para compilação do projeto Compose.',
      content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`,
    },
    {
      path: '.github/workflows/build-apk.yml',
      language: 'yaml',
      description: 'Compila automaticamente o arquivo app-debug.apk na nuvem via GitHub Actions.',
      content: `name: Compilar TabMirror APK
on:
  push:
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Configurar Java 17
        uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: 17
      - name: Configurar Android SDK e Gradle
        run: |
          SDK_DIR="\${ANDROID_HOME:-/usr/local/lib/android/sdk}"
          mkdir -p "$SDK_DIR/licenses"
          printf "\\n24333f8a63b6825ea9c5514f83c2829b004d1fee\\n8933bad161af4178b1185d1a37fbf41ea5269c55\\n" > "$SDK_DIR/licenses/android-sdk-license"
          printf "\\n84831b9409646a918e30573bab4c9c91346d8abd\\n" > "$SDK_DIR/licenses/android-sdk-preview-license"
          echo "sdk.dir=$SDK_DIR" > local.properties
          curl -fSL https://services.gradle.org/distributions/gradle-8.9-bin.zip -o /tmp/gradle.zip
          unzip -oq /tmp/gradle.zip -d /tmp
      - name: Gerar APK de Debug
        run: /tmp/gradle-8.9/bin/gradle assembleDebug --no-daemon
      - name: Publicar APK para Download
        uses: actions/upload-artifact@v4
        with:
          name: TabMirror-APK
          path: app/build/outputs/apk/debug/app-debug.apk
`,
    },
    {
      path: 'README_PT-BR.md',
      language: 'markdown',
      description: 'Instruções passo a passo para gerar o arquivo .apk e instalar no seu tablet Android.',
      content: `# TabMirror Android (Projeto Nativo para Tablet)

Este projeto Kotlin lê todos os aplicativos instalados no seu tablet Android usando a permissão \`QUERY_ALL_PACKAGES\`, consulta o site APKMirror app por app e envia notificações nativas quando há nova versão.

## Como gerar o arquivo .apk

### Opção 1: Direto na nuvem pelo GitHub (sem instalar Android Studio)
1. Crie um repositório no GitHub e envie os arquivos deste ZIP.
2. Abra a aba **Actions** no repositório e execute **Compilar TabMirror APK**.
3. Em ~2 minutos, baixe o artefato **TabMirror-APK** (\`app-debug.apk\`) direto no seu tablet e instale.

### Opção 2: Pelo Android Studio
1. Extraia este ZIP e abra a pasta no **Android Studio**.
2. Aguarde a sincronização do Gradle.
3. No menu superior, clique em **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
4. Transfira o arquivo \`app/build/outputs/apk/debug/app-debug.apk\` para o seu tablet.
`,
    },
  ];
}

// Pure TypeScript PKZIP builder (no external binaries or packages needed)
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildAndroidProjectZip(): Buffer {
  const files = getAndroidProjectFiles();
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.path, 'utf8');
    const rawData = Buffer.from(file.content, 'utf8');
    const compressedData = zlib.deflateRawSync(rawData);
    const crc = crc32(rawData);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, compressedData);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralDirSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralDirSize, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, endRecord]);
}

export function buildSingleFileGithubWorkflow(): string {
  const files = getAndroidProjectFiles().filter(
    (f) => f.path !== '.github/workflows/build-apk.yml' && f.path !== 'README_PT-BR.md',
  );
  const fileMap: Record<string, string> = {};
  for (const file of files) {
    fileMap[file.path] = file.content;
  }
  const b64 = Buffer.from(JSON.stringify(fileMap), 'utf8').toString('base64');

  return `name: Compilar TabMirror APK
on:
  workflow_dispatch:
  push:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Criar arquivos do projeto Android
        run: |
          mkdir -p android-build
          python3 -c "import base64,json,os; data=json.loads(base64.b64decode('${b64}')); [ (os.makedirs(os.path.join('android-build', os.path.dirname(k)), exist_ok=True), open(os.path.join('android-build', k),'w',encoding='utf-8').write(v)) for k,v in data.items() ]"
      - name: Configurar Java 17
        uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: 17
      - name: Configurar Android SDK e Gradle
        run: |
          SDK_DIR="\${ANDROID_HOME:-/usr/local/lib/android/sdk}"
          mkdir -p "$SDK_DIR/licenses"
          printf "\\n24333f8a63b6825ea9c5514f83c2829b004d1fee\\n8933bad161af4178b1185d1a37fbf41ea5269c55\\n" > "$SDK_DIR/licenses/android-sdk-license"
          printf "\\n84831b9409646a918e30573bab4c9c91346d8abd\\n" > "$SDK_DIR/licenses/android-sdk-preview-license"
          echo "sdk.dir=$SDK_DIR" > android-build/local.properties
          curl -fSL https://services.gradle.org/distributions/gradle-8.9-bin.zip -o /tmp/gradle.zip
          unzip -oq /tmp/gradle.zip -d /tmp
      - name: Gerar APK de Debug
        working-directory: android-build
        run: /tmp/gradle-8.9/bin/gradle assembleDebug --no-daemon
      - name: Publicar APK para Download
        uses: actions/upload-artifact@v4
        with:
          name: TabMirror-APK
          path: android-build/app/build/outputs/apk/debug/app-debug.apk
`;
}

